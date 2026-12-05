import { env, exports } from "cloudflare:workers";
import Stripe from "stripe";
import { withDb } from "../../src/db/client";

// Step 20: Stripe test helpers. The tests sign their own webhook events with
// the test webhook secret (vitest.config.ts), the same way Stripe does, and
// never call Stripe's API.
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
