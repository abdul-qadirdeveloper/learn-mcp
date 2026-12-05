import type Stripe from "stripe";
import { billingCompanyFor } from "../db/billing-lookup";
import { errorCode } from "../security/redact";
import { planForLookupKey, statusFromStripe } from "./plans";
import { applyStripeEvent, type ApplyResult, type PlanChange } from "./store";
import { BillingUnavailable, verifyStripeEvent } from "./stripe";
import { pushPlanFromNeon } from "./usage";

/**
 * Step 20: POST /stripe/webhook. Stripe calls it when a Checkout payment
 * completes and whenever a subscription changes. It is the ONLY way a
 * company's plan changes (BILLING.md section 5).
 *
 *   1. Verify Stripe's signature on the raw body. No signature, no change.
 *   2. Find the company from OUR record of the session (or of the
 *      subscription it started), through the one narrow lookup, never from
 *      the event's metadata or client_reference_id.
 *   3. Set that company with forTenant and apply the event once, in order.
 *
 * Answers 2xx for anything handled or deliberately ignored (so Stripe stops
 * sending it) and 5xx for a temporary failure (so Stripe retries, for up to
 * three days). Stripe delivers at least once and in no promised order; the
 * event id and the event's creation time make both harmless.
 */

/** A Stripe event is a few KB; anything far bigger is not from Stripe. */
const MAX_BODY_BYTES = 256 * 1024;

/** The subscription events we act on. */
const SUBSCRIPTION_EVENTS = new Set(["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"]);

export type WebhookOutcome = ApplyResult | "ignored" | "unknown_company";

export async function handleStripeWebhook(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return json(413, { error: "too large" });
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) return json(413, { error: "too large" });

  let event: Stripe.Event;
  try {
    event = await verifyStripeEvent(rawBody, request.headers.get("stripe-signature"));
  } catch (error) {
    if (error instanceof BillingUnavailable) {
      console.error(JSON.stringify({ event: "stripe_webhook_unconfigured" }));
      return json(503, { error: "billing is not configured" });
    }
    // Never log the body or the header: a refused request is someone else's data.
    console.warn(JSON.stringify({ event: "stripe_webhook_refused", reason: "bad_signature" }));
    return json(400, { error: "invalid signature" });
  }

  try {
    const outcome = await handleEvent(env, event);
    console.log(JSON.stringify({ event: "stripe_webhook", stripe_event: event.id, type: event.type, outcome }));
    return json(200, { received: true, outcome });
  } catch (error) {
    console.error(JSON.stringify({ event: "stripe_webhook_failed", stripe_event: event.id, type: event.type, code: errorCode(error) }));
    return json(500, { error: "temporary failure, please retry" });
  }
}

/** What the verified event means for us, and applying it. Exported for the tests. */
export async function handleEvent(env: Env, event: Stripe.Event): Promise<WebhookOutcome> {
  const change = planChangeFrom(event);
  if (!change) return "ignored";

  const company = await billingCompanyFor(
    env,
    change.kind === "checkout_completed" ? { sessionId: change.sessionId } : { subscriptionId: change.subscriptionId },
  );
  // A session this server never created (or a subscription it never saw
  // complete) belongs to no company we know. Acknowledge it and change nothing.
  if (!company) return "unknown_company";

  const outcome = await applyStripeEvent(
    { tenant: { orgId: company.orgId }, databaseUrl: company.databaseUrl },
    { id: event.id, type: event.type, createdAt: new Date(event.created * 1000) },
    change,
  );
  if (outcome === "applied") {
    // The change is committed in Neon; tell the company's usage counter now,
    // so the very next tool call uses the new plan. If this fails, the
    // counter re-reads Neon within 10 minutes, so Stripe needn't retry.
    try {
      await pushPlanFromNeon(company.orgId, company.databaseUrl);
    } catch (error) {
      console.error(JSON.stringify({ event: "plan_push_failed", org_id: company.orgId, code: errorCode(error) }));
    }
  }
  return outcome;
}

/** The change an event asks for, or null for an event we don't act on. */
function planChangeFrom(event: Stripe.Event): PlanChange | null {
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    // Only a finished subscription purchase changes a plan.
    if (session.mode !== "subscription" || session.status !== "complete") return null;
    const subscriptionId = idOf(session.subscription);
    const customerId = idOf(session.customer);
    if (!subscriptionId || !customerId) return null;
    return { kind: "checkout_completed", sessionId: session.id, subscriptionId, customerId };
  }
  if (SUBSCRIPTION_EVENTS.has(event.type)) {
    const subscription = event.data.object as Stripe.Subscription;
    const item = subscription.items.data[0];
    const plan = planForLookupKey(item?.price.lookup_key);
    const status = event.type === "customer.subscription.deleted" ? "canceled" : statusFromStripe(subscription.status);
    const customerId = idOf(subscription.customer);
    if (!plan || !status || !customerId) return null;
    return {
      kind: "subscription",
      subscriptionId: subscription.id,
      customerId,
      plan,
      status,
      currentPeriodEnd: item?.current_period_end ? new Date(item.current_period_end * 1000) : null,
    };
  }
  return null;
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
