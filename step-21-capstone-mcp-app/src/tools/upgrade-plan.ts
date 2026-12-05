import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { createCheckoutSession, NotAnAdmin, upgradeLinkFor } from "../billing/checkout";
import { PAID_PLAN_IDS, PLANS } from "../billing/plans";
import { readCompanyPlan } from "../billing/store";
import { BillingUnavailable } from "../billing/stripe";
import { supportsUrlElicitation, type Confirmations } from "../security/confirmations";
import type { TenantContext } from "../tenant";
import { adminOnly, toolError, withErrorHandling } from "./errors";

/**
 * Step 20: upgrade_plan. Sends an admin to Stripe Checkout to pay for a
 * plan, OUTSIDE the chat (BILLING.md section 5):
 *
 *   - a client that supports URL-mode elicitation gets input_required with
 *     the Checkout page's URL, which it opens in the browser;
 *   - any other client gets the plain upgrade link, to show the user.
 *
 * Nothing here changes the plan. The plan changes only when Stripe's signed
 * webhook says the payment worked; the retry after the page only reports
 * what the plan is now. No card details are ever asked for in the chat.
 */

const inputSchema = z.object({
  plan: z.enum(PAID_PLAN_IDS).describe(`The plan to buy: "pro" (US$${PLANS.pro.priceUsd} a month) or "team" (US$${PLANS.team.priceUsd} a month).`),
});
type Input = z.infer<typeof inputSchema>;

const outputSchema = z.object({
  plan: z.enum(PAID_PLAN_IDS),
  // link: a link for the user to open (no URL elicitation); upgraded: Stripe
  // already confirmed; waiting: the page was opened, Stripe hasn't confirmed yet.
  status: z.enum(["link", "upgraded", "waiting"]),
  link: z.string().nullable(),
});

export function registerUpgradePlan(server: McpServer, databaseUrl: string, tenant: TenantContext, confirmations: Confirmations): void {
  server.registerTool(
    "upgrade_plan",
    {
      title: "Upgrade the company's plan",
      description:
        "Start paying for a bigger Stockroom plan for the signed-in company: opens Stripe's checkout page for the chosen plan in the user's browser, outside the chat. " +
        "Use it only when the user asks to upgrade, or agrees to after a 'Plan limit reached' message; call get_my_plan first if they haven't seen the plans. Only company admins can upgrade. " +
        "It never takes payment itself and never asks for card details: the user pays on Stripe's page, and the plan changes only after Stripe confirms the payment (check with get_my_plan). " +
        "If the client can't open pages, it returns a link for the user to open.",
      inputSchema,
      outputSchema,
      // It starts a purchase the user completes elsewhere; it changes nothing here by itself.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      scopeChallenge: needs(SCOPE.admin),
    },
    withErrorHandling(
      "upgrade_plan",
      async ({ plan }: Input, ctx?: ServerContext) => {
        const forbidden = adminOnly(tenant, "change its plan");
        if (forbidden) return forbidden;
        const chosen = PLANS[plan];

        // Coming back from Stripe's page: report, change nothing.
        const back = await confirmations.returnedFromUrl(ctx, "upgrade_plan", { plan });
        if (back && "content" in back) return back;
        if (back) {
          const now = await readCompanyPlan({ tenant, databaseUrl });
          if (back.action !== "accept") return toolError(`The user closed the checkout without opening it, so nothing was paid and ${tenant.orgName} stays on the ${now.effective.name} plan.`);
          if (now.effective.id === plan) {
            return {
              content: [{ type: "text", text: `Stripe has confirmed the payment: ${tenant.orgName} is now on the ${chosen.name} plan. Call get_my_plan to show the new limits.` }],
              structuredContent: { plan, status: "upgraded" as const, link: null },
            };
          }
          return {
            structuredContent: { plan, status: "waiting" as const, link: null },
            content: [{
              type: "text",
              text:
                `The user opened Stripe's checkout page for ${chosen.name}. ${tenant.orgName} is still on the ${now.effective.name} plan: the plan changes only when Stripe confirms the payment to the server, usually a few seconds after paying. ` +
                "Ask the user whether they finished paying, then call get_my_plan to check. Don't call upgrade_plan again unless they want to start over.",
            }],
          };
        }

        const current = await readCompanyPlan({ tenant, databaseUrl });
        if (current.effective.id === plan && current.status === "active") {
          return toolError(`${tenant.orgName} is already on the ${chosen.name} plan. Nothing to do. To change or cancel it, an admin uses Stripe's billing portal.`);
        }

        // A client that can't open pages for us: the plain link, which
        // creates the Checkout session only when the user opens it.
        if (!supportsUrlElicitation(ctx)) {
          const link = await upgradeLinkFor(tenant, plan);
          return {
            structuredContent: { plan, status: "link" as const, link },
            content: [{
              type: "text",
              text:
                `To upgrade ${tenant.orgName} to ${chosen.name} (US$${chosen.priceUsd} a month: ${chosen.limits.calls.toLocaleString("en-US")} tool calls, ${chosen.limits.reportUnits} report units and ${chosen.limits.importRows.toLocaleString("en-US")} imported rows a month), ` +
                `give the user this link to open in their browser: ${link} . It works for 24 hours, only for them. They pay on Stripe's page; never ask for card details in the chat. ` +
                "The plan changes once Stripe confirms the payment: check with get_my_plan afterwards.",
            }],
          };
        }

        let session;
        try {
          session = await createCheckoutSession(tenant, databaseUrl, plan);
        } catch (error) {
          if (error instanceof NotAnAdmin) return toolError(`Forbidden (403): ${error.message}`);
          if (error instanceof BillingUnavailable) return toolError("Payments aren't set up on this server yet, so nothing was started. Tell the user; don't retry.");
          throw error;
        }
        return confirmations.openUrl(ctx!, {
          tool: "upgrade_plan",
          args: { plan },
          id: session.sessionId,
          url: session.url,
          message: `Upgrade ${tenant.orgName} to Stockroom ${chosen.name} for US$${chosen.priceUsd} a month. You'll pay on Stripe's secure page (test mode), not in this chat.`,
        });
      },
      { tenant, scope: SCOPE.admin },
    ),
  );
}
