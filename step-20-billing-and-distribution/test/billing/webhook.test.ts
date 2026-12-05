import { env, exports } from "cloudflare:workers";
import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../../src/db/client";
import { openCheckoutLink, sealCheckoutLink } from "../../src/billing/stripe";
import { removeCompany } from "../helpers/seed";
import { signIn, type SignedIn } from "../helpers/sign-in";

// Step 20, prompt 3: Stripe's webhook, the only way a plan changes. The tests
// sign their own events with the test webhook secret (vitest.config.ts), the
// same way Stripe does, and never call Stripe's API.
const ownerUrl = env.TEST_OWNER_DATABASE_URL;

export async function postWebhook(event: object, secret = env.STRIPE_WEBHOOK_SECRET): Promise<Response> {
  const payload = JSON.stringify(event);
  const header = await Stripe.webhooks.generateTestHeaderStringAsync({ payload, secret, cryptoProvider: Stripe.createSubtleCryptoProvider() });
  return exports.default.fetch(new Request("http://localhost:8787/stripe/webhook", { method: "POST", body: payload, headers: { "stripe-signature": header, "content-type": "application/json" } }));
}

let n = 0;
/** A unique Stripe-looking id, so runs on the shared dev branch never collide. */
export const stripeId = (prefix: string) => `${prefix}_t${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function checkoutCompleted(o: { sessionId: string; subscriptionId: string; customerId: string; created?: number; metadataOrg?: string; eventId?: string }) {
  return {
    id: o.eventId ?? stripeId("evt"),
    object: "event",
    type: "checkout.session.completed",
    created: o.created ?? Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: o.sessionId,
        object: "checkout.session",
        mode: "subscription",
        status: "complete",
        payment_status: "paid",
        subscription: o.subscriptionId,
        customer: o.customerId,
        client_reference_id: o.metadataOrg ?? null,
        metadata: o.metadataOrg ? { org_id: o.metadataOrg, plan: "team" } : {},
      },
    },
  };
}

export function subscriptionEvent(o: { type: "created" | "updated" | "deleted"; subscriptionId: string; customerId: string; lookupKey: string; status: string; created?: number; eventId?: string }) {
  return {
    id: o.eventId ?? stripeId("evt"),
    object: "event",
    type: `customer.subscription.${o.type}`,
    created: o.created ?? Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: o.subscriptionId,
        object: "subscription",
        status: o.status,
        customer: o.customerId,
        items: { data: [{ price: { lookup_key: o.lookupKey }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
      },
    },
  };
}

/** What the server would have recorded when it created a Checkout session for `orgId` (the tests skip Stripe's API). */
export async function recordSession(orgId: string, userId: string, plan: "pro" | "team"): Promise<string> {
  const sessionId = stripeId("cs_test");
  await withDb(ownerUrl, (db) => db.query("insert into billing_checkout_sessions (org_id, session_id, plan, created_by) values ($1, $2, $3, $4)", [orgId, sessionId, plan, userId]));
  return sessionId;
}

export const planOf = (orgId: string) =>
  withDb(ownerUrl, async (db) => (await db.query<{ plan: string; status: string; stripe_subscription_id: string }>("select plan, status, stripe_subscription_id from company_plans where org_id = $1", [orgId])).rows[0] ?? null);

describe.skipIf(!ownerUrl)("Stripe webhook", () => {
  let admin: SignedIn;

  beforeAll(async () => {
    // A company that never paid: no plan row until Stripe's webhook makes one.
    admin = await signIn("Billing Webhook Admin", { plan: "free" });
  });
  afterAll(async () => {
    if (admin) await removeCompany(ownerUrl, admin.orgId);
  });

  it("refuses a request without a valid Stripe signature, and changes nothing", async () => {
    const sessionId = await recordSession(admin.orgId, admin.userId, "pro");
    const event = checkoutCompleted({ sessionId, subscriptionId: stripeId("sub"), customerId: stripeId("cus") });
    const wrongSecret = await postWebhook(event, "whsec_someone_else");
    expect(wrongSecret.status).toBe(400);
    const unsigned = await exports.default.fetch(new Request("http://localhost:8787/stripe/webhook", { method: "POST", body: JSON.stringify(event) }));
    expect(unsigned.status).toBe(400);
    expect(await planOf(admin.orgId)).toBeNull();
  });

  it("upgrades the company the server recorded the Checkout session for", async () => {
    const sessionId = await recordSession(admin.orgId, admin.userId, "pro");
    const subscriptionId = stripeId("sub");
    const res = await postWebhook(checkoutCompleted({ sessionId, subscriptionId, customerId: stripeId("cus") }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, outcome: "applied" });
    expect(await planOf(admin.orgId)).toEqual({ plan: "pro", status: "active", stripe_subscription_id: subscriptionId });
  });

  it("follows the subscription afterwards: a plan change, then the cancellation back to Free", async () => {
    const before = await planOf(admin.orgId);
    const subscriptionId = before!.stripe_subscription_id;
    const customerId = (await withDb(ownerUrl, (db) => db.query<{ c: string }>("select stripe_customer_id as c from company_plans where org_id = $1", [admin.orgId]))).rows[0]!.c;
    const later = Math.floor(Date.now() / 1000) + 5;
    await postWebhook(subscriptionEvent({ type: "updated", subscriptionId, customerId, lookupKey: "stockroom_team_monthly", status: "active", created: later }));
    expect(await planOf(admin.orgId)).toMatchObject({ plan: "team", status: "active" });
    await postWebhook(subscriptionEvent({ type: "deleted", subscriptionId, customerId, lookupKey: "stockroom_team_monthly", status: "canceled", created: later + 1 }));
    expect(await planOf(admin.orgId)).toMatchObject({ plan: "free", status: "canceled" });
  });

  it("acknowledges a session it never created, and changes nothing", async () => {
    const res = await postWebhook(checkoutCompleted({ sessionId: stripeId("cs_test"), subscriptionId: stripeId("sub"), customerId: stripeId("cus") }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, outcome: "unknown_company" });
  });

  it("ignores events it doesn't act on", async () => {
    const res = await postWebhook({ id: stripeId("evt"), object: "event", type: "invoice.paid", created: Math.floor(Date.now() / 1000), data: { object: { id: "in_123", object: "invoice" } } });
    expect(await res.json()).toEqual({ received: true, outcome: "ignored" });
  });
});

describe.skipIf(!ownerUrl)("the narrow lookup", () => {
  it("returns only a company id, and nothing for an id it never recorded", async () => {
    const appUrl = env.HYPERDRIVE.connectionString;
    await withDb(appUrl, async (db) => {
      const unknown = await db.query("select billing_company_for($1, null) as org_id", ["cs_test_never_recorded"]);
      expect(unknown.rows).toEqual([{ org_id: null }]);
      // As the Worker's role with no company set, the table itself shows nothing.
      expect((await db.query("select count(*)::int as n from billing_checkout_sessions")).rows[0]).toEqual({ n: 0 });
    });
  });
});

describe("checkout links", () => {
  it("open only unchanged and unexpired", async () => {
    const token = await sealCheckoutLink({ orgId: "org-a", userId: "user-a", plan: "pro" });
    expect(await openCheckoutLink(token)).toMatchObject({ orgId: "org-a", userId: "user-a", plan: "pro" });
    // Another company or plan, by editing the readable part: the seal no longer matches.
    const [body, mac] = token.split(".");
    const edited = btoa(atob(body!.replace(/-/g, "+").replace(/_/g, "/")).replace("org-a", "org-b")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(await openCheckoutLink(`${edited}.${mac}`)).toBeNull();
    expect(await openCheckoutLink(token, Date.now() + 25 * 60 * 60 * 1000)).toBeNull();
    expect(await openCheckoutLink("not-a-token")).toBeNull();
  });

  it("only show a button on GET (a link preview creates nothing)", async () => {
    const token = await sealCheckoutLink({ orgId: "org-a", userId: "user-a", plan: "team" });
    const res = await exports.default.fetch(`http://localhost:8787/billing/checkout?t=${token}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Continue to Stripe");
    expect(html).toContain('method="post"');
  });
});
