import { env } from "cloudflare:workers";
import Stripe from "stripe";
import { isPaidPlan, type PaidPlanId } from "./plans";

/**
 * Step 20: the ONE place that reads the billing secrets (ARCHITECTURE.md rule 4):
 *   - STRIPE_SECRET_KEY      the Stripe API key, TEST MODE ONLY (sk_test_...)
 *   - STRIPE_WEBHOOK_SECRET  the signing secret of our webhook endpoint (whsec_...)
 *   - BILLING_LINK_SECRET    seals the checkout links this server hands out
 * All three are Wrangler secrets (`.dev.vars` locally, `--secrets-file` or
 * `wrangler secret put` when deployed), never in wrangler.jsonc or the code.
 */

/** Thrown when billing can't run: a missing key, or a live key in this test-mode bootcamp. */
export class BillingUnavailable extends Error {}

/**
 * A Stripe client. The `stripe` package picks its fetch and Web Crypto build
 * under workerd by itself, so it needs no Node.js APIs. The API version is
 * pinned by the package version (package.json), not by the account's default,
 * so a change in the Stripe dashboard can't change what our code receives.
 */
export function stripeClient(): Stripe {
  const key = env.STRIPE_SECRET_KEY;
  if (!key) throw new BillingUnavailable("STRIPE_SECRET_KEY is not set.");
  // The bootcamp runs Stripe in test mode only (AGENTS.md). A live key, or a
  // restricted live key, is refused before it can charge anyone.
  if (!/^(sk|rk)_test_/.test(key)) throw new BillingUnavailable("Only a Stripe test-mode key (sk_test_ or rk_test_) is allowed here.");
  return new Stripe(key, { maxNetworkRetries: 2, timeout: 10_000, appInfo: { name: "learn-mcp-step-20" } });
}

/**
 * Checks a webhook's `Stripe-Signature` header against the raw body (book: Stripe
 * webhooks). Stripe signs `<timestamp>.<body>` with our endpoint's secret
 * (HMAC-SHA256); a body changed by one byte, a different secret or a
 * timestamp more than 5 minutes old fails. Throws on any failure.
 * It needs the body exactly as received: parse the JSON only after this.
 */
export async function verifyStripeEvent(rawBody: string, signatureHeader: string | null): Promise<Stripe.Event> {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new BillingUnavailable("STRIPE_WEBHOOK_SECRET is not set.");
  if (!signatureHeader) throw new Error("No Stripe-Signature header.");
  return Stripe.webhooks.constructEventAsync(rawBody, signatureHeader, secret, 300, Stripe.createSubtleCryptoProvider());
}

// ---------------------------------------------------------------------------
// Checkout links: the upgrade link the server hands out (in a limit message,
// get_my_plan, or upgrade_plan's fallback). Opening it creates a Stripe
// Checkout session on the server, for the company and admin sealed inside it,
// and sends the browser to Stripe. Payment never happens in the chat.
// ---------------------------------------------------------------------------

/** How long a checkout link works. Long enough to read and click; short enough that an old chat transcript can't reuse it. */
export const CHECKOUT_LINK_TTL_SECONDS = 24 * 60 * 60;

export type CheckoutLink = { v: 1; orgId: string; userId: string; plan: PaidPlanId; exp: number };

/** Seals who and what a checkout link is for. The URL can't be edited into another company or plan. */
export async function sealCheckoutLink(link: Omit<CheckoutLink, "v" | "exp">, now = Date.now()): Promise<string> {
  const body = base64url(new TextEncoder().encode(JSON.stringify({ v: 1, ...link, exp: Math.floor(now / 1000) + CHECKOUT_LINK_TTL_SECONDS } satisfies CheckoutLink)));
  return `${body}.${base64url(await hmac(body))}`;
}

/** Opens a sealed checkout link, or returns null if it was changed, is someone else's format, or has expired. */
export async function openCheckoutLink(token: string, now = Date.now()): Promise<CheckoutLink | null> {
  const [body, mac, extra] = token.split(".");
  if (!body || !mac || extra !== undefined || body.length > 1024) return null;
  const expected = base64url(await hmac(body));
  if (!timingSafeEqual(mac, expected)) return null;
  let link: unknown;
  try {
    link = JSON.parse(new TextDecoder().decode(fromBase64url(body)));
  } catch {
    return null;
  }
  if (!isCheckoutLink(link) || link.exp * 1000 < now) return null;
  return link;
}

function isCheckoutLink(value: unknown): value is CheckoutLink {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.v === 1 && typeof v.orgId === "string" && typeof v.userId === "string" && typeof v.plan === "string" && isPaidPlan(v.plan) && typeof v.exp === "number";
}

async function hmac(text: string): Promise<Uint8Array> {
  const secret = env.BILLING_LINK_SECRET;
  if (!secret || secret.length < 32) throw new BillingUnavailable("BILLING_LINK_SECRET is not set (32 characters or more).");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`checkout-link:${text}`)));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
