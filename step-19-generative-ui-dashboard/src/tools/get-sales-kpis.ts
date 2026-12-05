import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import type { TenantContext } from "../tenant";
import { forTenant } from "../db/tenant";
import { dateRange, dateRangeProblem } from "../sales/filters";
import { COMPARE_TO, KPI_SQL, NO_SALES, buildKpis, comparedPeriod, lastFullMonth, type KpiRow, type Period } from "../sales/kpis";
import { WIDGETS } from "../widgets";
import { toolError, withErrorHandling } from "./errors";

/**
 * Step 19: get_sales_kpis, the KPI CARD. A period's headline numbers with
 * their change against an earlier period: the first widget of the dashboard,
 * for "how are we doing" and "compare this month with last".
 */

const inputSchema = z.object({
  from: dateRange.from.describe("First day of the period (YYYY-MM-DD). Give from and to together, or leave both out for the last full calendar month."),
  to: dateRange.to.describe("Last day of the period (YYYY-MM-DD), inclusive. Give from and to together, or leave both out for the last full calendar month."),
  compare_to: z
    .enum(COMPARE_TO)
    .default("previous_period")
    .describe(
      "What to compare with. previous_period (the default): the period just before (the whole month before, for a calendar month). previous_year: the same dates a year earlier. none: no comparison.",
    ),
});
type Input = z.infer<typeof inputSchema>;

const kpiSchema = z.object({ value: z.number(), previous: z.number().nullable(), change_pct: z.number().nullable() });
const periodSchema = z.object({ from: z.string(), to: z.string() });

const outputSchema = z.object({
  period: periodSchema,
  compared_period: periodSchema.nullable(),
  compare_to: z.enum(COMPARE_TO),
  kpis: z.object({ revenue: kpiSchema, orders: kpiSchema, units: kpiSchema, average_order_value: kpiSchema }),
});

export function registerGetSalesKpis(server: McpServer, databaseUrl: string, tenant: TenantContext, now: () => Date = () => new Date()): void {
  registerAppTool(
    server,
    "get_sales_kpis",
    {
      title: "Show key sales numbers",
      description:
        "Show the signed-in company's headline sales numbers for one period as a KPI CARD (in apps that display widgets; others get the same numbers as text): revenue, orders, units and average order value, each with its change in percent against the period before or the same dates a year earlier. Defaults to the last full calendar month against the month before. To compare two periods, call it ONCE with the later period as from/to: the earlier period is worked out and compared for you, so never call it again for the earlier one. Use this first when the user asks how the business is doing, how a month went, or to compare two periods. For a trend over many months or top products and customers use get_sales_summary (a CHART); for individual orders use list_orders (a TABLE). Amounts are in US dollars. It only reads data, and only this company's.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.kpiCard.uri } },
    },
    withErrorHandling("get_sales_kpis", async ({ from, to, compare_to }: Input) => {
      if ((from === undefined) !== (to === undefined)) {
        return toolError("Give both from and to (the first and last day of the period), or leave both out for the last full calendar month.");
      }
      const rangeProblem = dateRangeProblem(from, to);
      if (rangeProblem) return toolError(rangeProblem);

      const period: Period = from && to ? { from, to } : lastFullMonth(now());
      const compared = comparedPeriod(period, compare_to);

      const rows = await forTenant(
        { tenant, databaseUrl },
        async (db) => (await db.query<KpiRow>(KPI_SQL, [tenant.orgId, period.from, period.to, compared?.from ?? null, compared?.to ?? null])).rows,
        { readOnly: true },
      );
      const totalsOf = (which: KpiRow["period"]) => {
        const row = rows.find((r) => r.period === which);
        return row ? { orders: row.orders, units: row.units, revenue: row.revenue } : NO_SALES;
      };
      const kpis = buildKpis(totalsOf("current"), compared ? totalsOf("previous") : null);
      const result = { period, compared_period: compared, compare_to, kpis };

      const change = (pct: number | null) => (compared ? (pct === null ? " (nothing to compare with)" : ` (${pct > 0 ? "+" : ""}${pct}%)`) : "");
      const text = [
        `${tenant.orgName}, ${period.from} to ${period.to}${compared ? `, compared with ${compared.from} to ${compared.to}` : ""}:`,
        `Revenue $${kpis.revenue.value.toFixed(2)}${change(kpis.revenue.change_pct)}`,
        `Orders ${kpis.orders.value}${change(kpis.orders.change_pct)}`,
        `Units ${kpis.units.value}${change(kpis.units.change_pct)}`,
        `Average order $${kpis.average_order_value.value.toFixed(2)}${change(kpis.average_order_value.change_pct)}`,
        kpis.orders.value === 0 ? "There were no sales in this period." : "",
        // Step 19 eval (D01): ChatGPT drew its own chart of these numbers next to the card.
        "The user already sees these numbers, and the change, in the KPI card: answer in a sentence or two and don't draw another chart or table of them.",
      ]
        .filter(Boolean)
        .join("\n");
      return { content: [{ type: "text", text }], structuredContent: result };
    }, { tenant }),
  );
}
