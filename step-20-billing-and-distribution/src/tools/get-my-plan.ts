import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { upgradeLinkFor } from "../billing/checkout";
import { PLANS, PLAN_IDS } from "../billing/plans";
import { readCompanyPlan } from "../billing/store";
import { companyUsageFor, nextPlan, resetDate, usageSnapshot } from "../billing/usage";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { withErrorHandling } from "./errors";

/**
 * Step 20: get_my_plan. The company's plan and this month's usage against its
 * limits, as a small KPI CARD widget, with an upgrade link that opens outside
 * the chat (admins only). It never counts against the plan, so a company over
 * its limit can always see why.
 */

const meterSchema = z.object({ used: z.number().int(), limit: z.number().int() });

const outputSchema = z.object({
  company: z.string(),
  plan: z.object({ id: z.enum(PLAN_IDS), name: z.string(), price_usd: z.number(), status: z.enum(["active", "past_due", "canceled"]) }),
  month: z.string(),
  resets_on: z.string(),
  usage: z.object({ calls: meterSchema, report_units: meterSchema, import_rows: meterSchema }),
  current_period_end: z.string().nullable(),
  upgrade: z
    .object({
      plan: z.enum(PLAN_IDS),
      name: z.string(),
      price_usd: z.number(),
      // Null for a member: only admins can upgrade.
      link: z.string().nullable(),
    })
    .nullable(),
  is_admin: z.boolean(),
});

export function registerGetMyPlan(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  registerAppTool(
    server,
    "get_my_plan",
    {
      title: "Show my plan and usage",
      description:
        "Show the signed-in company's Stockroom plan (Free, Pro or Team) and how much of this month's limits it has used: tool calls, report units and imported order rows, with the date they reset, as a KPI CARD (in apps that display widgets; others get the same as text). " +
        "Use it when the user asks which plan they are on, how much they have used or have left, after a 'Plan limit reached' message, and after paying, to check the new plan. " +
        "An admin also gets an upgrade link that opens Stripe's checkout page outside the chat. This tool never charges anything and never counts against the plan. It only reads, and only this company's plan.",
      inputSchema: z.object({}),
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.planCard.uri } },
    },
    withErrorHandling("get_my_plan", async () => {
      // Neon first (the source of truth), then the usage counter, given that
      // fresh copy: so a plan change whose push to the counter failed shows
      // up here, and the card and the next call's limits agree.
      const stored = await readCompanyPlan({ tenant, databaseUrl });
      await companyUsageFor(tenant).setPlan({ plan: stored.plan, status: stored.status, lastEventAt: stored.lastEventAt });
      const snapshot = await usageSnapshot(tenant);
      const plan = stored.effective;
      const up = nextPlan(plan.id);
      const link = up ? await upgradeLinkFor(tenant, up) : null;
      const result = {
        company: tenant.orgName,
        plan: { id: plan.id, name: plan.name, price_usd: plan.priceUsd, status: stored.status },
        month: snapshot.month,
        resets_on: resetDate(snapshot.month),
        usage: {
          calls: { used: snapshot.usage.calls, limit: snapshot.limits.calls },
          report_units: { used: snapshot.usage.reportUnits, limit: snapshot.limits.reportUnits },
          import_rows: { used: snapshot.usage.importRows, limit: snapshot.limits.importRows },
        },
        current_period_end: stored.currentPeriodEnd,
        upgrade: up ? { plan: up, name: PLANS[up].name, price_usd: PLANS[up].priceUsd, link } : null,
        is_admin: tenant.role === "admin",
      };
      const line = (label: string, m: { used: number; limit: number }) => `${label}: ${m.used.toLocaleString("en-US")} of ${m.limit.toLocaleString("en-US")}`;
      const text = [
        `${tenant.orgName} is on the ${plan.name} plan (US$${plan.priceUsd} a month)${stored.status === "past_due" ? ", but its last payment failed: Stripe is retrying the card" : ""}.`,
        `This month (${snapshot.month}, resets ${result.resets_on} UTC): ${line("tool calls", result.usage.calls)}; ${line("report units", result.usage.report_units)}; ${line("imported rows", result.usage.import_rows)}.`,
        up
          ? link
            ? `An admin can upgrade to ${PLANS[up].name} (US$${PLANS[up].priceUsd} a month) with upgrade_plan, or at this link, which opens Stripe outside the chat: ${link}`
            : `Only an admin of ${tenant.orgName} can upgrade to ${PLANS[up].name}.`
          : "This is the largest plan.",
        "The user already sees this in the plan card: answer in a sentence or two.",
      ].join("\n");
      return { content: [{ type: "text", text }], structuredContent: result };
    }, { tenant }),
  );
}
