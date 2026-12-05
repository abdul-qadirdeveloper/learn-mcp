import { env } from "cloudflare:workers";
import type { TenantContext } from "../tenant";
import { PLANS, type PaidPlanId } from "./plans";
import { readCompanyPlan, recordCheckoutSession } from "./store";
import { sealCheckoutLink, stripeClient } from "./stripe";

/**
 * Step 20: starting a purchase. The server creates the Stripe Checkout
 * session for the signed-in company, records it in Neon, and hands back
 * Stripe's URL. The user pays on Stripe's page, never in the chat, and the
 * plan changes only when Stripe's signed webhook says the payment worked.
 */

export class NotAnAdmin extends Error {}

type Buyer = Pick<TenantContext, "orgId" | "orgName" | "userId" | "role">;

/** Where Stripe sends the browser back to, on this Worker (src/billing/pages.ts). */
export function billingDoneUrl(status: "success" | "cancelled"): string {
  return `${env.BETTER_AUTH_URL}/billing/done?status=${status}`;
}

/**
 * Creates a Checkout session for `plan`, for the buyer's company. Only the
 * company's admins may buy (the company's creator is its admin in this
 * server); the role was read from the database for this request.
 */
export async function createCheckoutSession(buyer: Buyer, databaseUrl: string, plan: PaidPlanId): Promise<{ url: string; sessionId: string }> {
  if (buyer.role !== "admin") throw new NotAnAdmin(`Only admins of ${buyer.orgName} can change its plan.`);
  const stripe = stripeClient();
  const db = { tenant: { orgId: buyer.orgId }, databaseUrl };

  const lookupKey = PLANS[plan].lookupKey!;
  const price = (await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 })).data[0];
  if (!price) throw new Error(`No active Stripe price with lookup key ${lookupKey}. Run npm run stripe:setup.`);

  // Reuse the company's Stripe customer if it has paid before, so its
  // invoices and cards stay in one place.
  const current = await readCompanyPlan(db);

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: price.id, quantity: 1 }],
    success_url: billingDoneUrl("success"),
    cancel_url: billingDoneUrl("cancelled"),
    ...(current.stripeCustomerId ? { customer: current.stripeCustomerId } : {}),
    // For people reading the Stripe dashboard only. The webhook NEVER trusts
    // these: it finds the company from billing_checkout_sessions.
    client_reference_id: buyer.orgId,
    metadata: { org_id: buyer.orgId, plan, note: "informational only; the server uses its own record" },
  });
  if (!session.url) throw new Error("Stripe returned a Checkout session without a URL.");

  // Recorded BEFORE the URL goes back to anyone, so a payment can never
  // complete for a session the webhook can't find.
  await recordCheckoutSession(db, { sessionId: session.id, plan, createdBy: buyer.userId });
  console.log(JSON.stringify({ event: "checkout_session_created", org_id: buyer.orgId, user_id: buyer.userId, plan, session_id: session.id }));
  return { url: session.url, sessionId: session.id };
}

/**
 * The plain upgrade link, for a limit message, get_my_plan and clients
 * without elicitation: a page on this Worker that, when opened, creates the
 * Checkout session above and sends the browser to Stripe. The link is sealed
 * to this company, this admin and this plan, and expires after 24 hours.
 * Members get no link: they are told to ask an admin.
 */
export async function upgradeLinkFor(buyer: Buyer, plan: PaidPlanId): Promise<string | null> {
  if (buyer.role !== "admin") return null;
  const token = await sealCheckoutLink({ orgId: buyer.orgId, userId: buyer.userId, plan });
  return `${env.BETTER_AUTH_URL}/billing/checkout?t=${token}`;
}
