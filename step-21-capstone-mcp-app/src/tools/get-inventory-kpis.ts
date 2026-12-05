import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "../db/tenant";
import { dollars, money, readKpis } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { withErrorHandling } from "./errors";

const outputSchema = z.object({
  stock_value: z.number().describe("US dollars: on-hand units times unit cost."),
  products: z.number().int(),
  low_stock: z.number().int(),
  open_pos: z.number().int(),
  open_po_value: z.number().describe("US dollars."),
  awaiting_approval: z.number().int(),
  overdue_pos: z.number().int(),
  received_this_month: z.number().describe("US dollars of POs received since the 1st of this month (UTC)."),
});

export function registerGetInventoryKpis(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "get_inventory_kpis",
    {
      title: "Stockroom KPIs",
      description:
        "Show the signed-in company's stockroom headline numbers as a KPI DASHBOARD (in apps that show widgets): stock value, products low on stock, open POs and their value, POs awaiting approval, overdue deliveries, and spend received this month. Use for 'how is the stockroom doing?' or a morning check. For the rows behind a number, use get_stock_levels (low stock) or list_purchase_orders (open, overdue).",
      inputSchema: z.object({}),
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.kpiDashboard.uri } },
    },
    withErrorHandling("get_inventory_kpis", async () => {
      const k = await forTenant({ tenant, databaseUrl }, (db) => readKpis(db, tenant.orgId), { readOnly: true });
      const result = {
        stock_value: dollars(k.stock_value_cents),
        products: k.products,
        low_stock: k.low_stock,
        open_pos: k.open_pos,
        open_po_value: dollars(k.open_po_value_cents),
        awaiting_approval: k.awaiting_approval,
        overdue_pos: k.overdue_pos,
        received_this_month: dollars(k.received_this_month_cents),
      };
      const text =
        `Stock value ${money(k.stock_value_cents)} across ${k.products} products, ${k.low_stock} low on stock. ` +
        `${k.open_pos} open PO(s) worth ${money(k.open_po_value_cents)}, ${k.awaiting_approval} awaiting approval, ${k.overdue_pos} overdue. ` +
        `Received this month: ${money(k.received_this_month_cents)}.`;
      return { content: [{ type: "text", text }], structuredContent: result };
    }, { tenant }),
  );
}
