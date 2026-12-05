import { databaseUrlFor, placementOf } from "../db/router";
import { errorCode } from "../security/redact";
import { resolveTenant } from "../tenant";
import { createCheckoutSession } from "./checkout";
import { PLANS } from "./plans";
import { BillingUnavailable, openCheckoutLink } from "./stripe";

/**
 * Step 20: the two billing pages on this Worker, outside the chat.
 *
 *   GET  /billing/checkout?t=...  "Continue to Stripe" for the plan sealed in the link
 *   POST /billing/checkout        creates the Checkout session, then 303 to Stripe
 *   GET  /billing/done            where Stripe sends the browser back
 *
 * The GET only shows a button: link previews and prefetchers open links on
 * their own, and opening a link must never create anything. The POST
 * re-checks, on the database, that the person in the link is STILL an admin
 * of the company, so a link handed out before a demotion stops working.
 */
export async function handleBillingPage(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (pathname === "/billing/done" && request.method === "GET") return doneHtml(new URL(request.url).searchParams.get("status"));
  if (pathname !== "/billing/checkout") return null;

  if (request.method === "GET") {
    const token = new URL(request.url).searchParams.get("t") ?? "";
    const link = await openLink(token);
    if (!link) return linkProblem();
    const plan = PLANS[link.plan];
    return html(
      200,
      `Upgrade to ${plan.name}`,
      `<p>${escapeHtml(plan.name)}: US$${plan.priceUsd} a month, ${plan.limits.calls.toLocaleString("en-US")} tool calls, ${plan.limits.reportUnits} report units and ${plan.limits.importRows.toLocaleString("en-US")} imported rows a month.</p>
<p>You'll pay on Stripe's own page (test mode: use card 4242 4242 4242 4242, any future date, any CVC). Stockroom never sees your card.</p>
<form method="post" action="/billing/checkout"><input type="hidden" name="t" value="${escapeHtml(token)}"><button type="submit">Continue to Stripe</button></form>`,
    );
  }

  if (request.method === "POST") {
    const form = await request.formData().catch(() => null);
    const token = form?.get("t");
    const link = typeof token === "string" ? await openLink(token) : null;
    if (!link) return linkProblem();
    const requestId = crypto.randomUUID();
    try {
      const tenant = await resolveTenant(env.DB, { userId: link.userId, orgId: link.orgId }, requestId, (id) => placementOf(env, id));
      if (!tenant || tenant.role !== "admin") {
        return html(403, "Not allowed", "<p>Only the company's admins can change its plan, and this link's owner no longer is one. Ask an admin to upgrade.</p>");
      }
      const { url } = await createCheckoutSession(tenant, databaseUrlFor(env, tenant), link.plan);
      return new Response(null, { status: 303, headers: { location: url, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    } catch (error) {
      console.error(JSON.stringify({ event: "checkout_link_failed", org_id: link.orgId, user_id: link.userId, request_id: requestId, code: errorCode(error) }));
      const message = error instanceof BillingUnavailable ? "Payments aren't set up on this server yet." : "Stripe couldn't be reached just now. Go back and try again in a minute.";
      return html(503, "Try again", `<p>${escapeHtml(message)}</p>`);
    }
  }
  return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, POST" } });
}

async function openLink(token: string) {
  try {
    return await openCheckoutLink(token);
  } catch {
    // No BILLING_LINK_SECRET: no link can be trusted.
    return null;
  }
}

function linkProblem(): Response {
  return html(400, "This link doesn't work", "<p>This upgrade link has expired or was changed. Go back to the chat and ask for your plan again (get_my_plan) to get a new link.</p>");
}

function doneHtml(status: string | null): Response {
  return status === "success"
    ? html(200, "Thank you", "<p>Stripe has your payment. Your company's plan changes as soon as Stripe confirms it to Stockroom, usually within a few seconds.</p><p>You can close this tab and go back to the chat. This page can't take you there itself, because the payment happened in your browser, outside the chat app. Then ask for your plan (get_my_plan) to see it.</p>")
    : html(200, "No change", "<p>You left Stripe's page without paying, so nothing changed. You can close this tab and go back to the chat.</p>");
}

function html(status: number, title: string, body: string): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} · Stockroom</title>
<style>:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:0;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}main{max-width:420px}button{margin-top:16px;padding:10px 14px;font:inherit;cursor:pointer}</style></head>
<body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        // No scripts at all; the only form posts back here; never framed.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'; base-uri 'none'",
        "referrer-policy": "no-referrer",
        "cache-control": "no-store",
      },
    },
  );
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
