import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "../db/tenant";
import { listPurchaseOrders, money, poLabel } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { withErrorHandling } from "./errors";
import { poSummarySchema, toPoSummary } from "./purchase-order-shape";

const inputSchema = z.object({
  status: z.enum(["open", "submitted", "approved", "sent", "received", "cancelled"]).optional()
    .describe("Optional filter. 'open' means submitted, approved or sent (not yet received or cancelled)."),
  overdue_only: z.boolean().default(false).describe("True for only POs whose delivery is overdue."),
  limit: z.number().int().min(1).max(50).default(20).describe("Rows per page, 1 to 50. Defaults to 20."),
  cursor: z.string().regex(/^\d{1,5}$/, "cursor must be the next_cursor from a previous list_purchase_orders result.").optional().describe("Leave out for the first page."),
});
const outputSchema = z.object({ purchase_orders: z.array(poSummarySchema), next_cursor: z.string().nullable() });

export function registerListPurchaseOrders(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "list_purchase_orders",
    {
      title: "List purchase orders",
      description:
        "List the signed-in company's purchase orders (POs), newest first, with supplier, status, total, expected delivery date, reminders sent and whether delivery is overdue. Filter by status ('open' for everything not yet received or cancelled) or overdue_only. Use it for 'what's waiting for approval?', 'what's on order?' or 'what's late?'. For one PO's lines, use get_purchase_order.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    withErrorHandling("list_purchase_orders", async ({ status, overdue_only, limit, cursor }: z.infer<typeof inputSchema>) => {
      const offset = cursor ? Number(cursor) : 0;
      const { rows, more } = await forTenant({ tenant, databaseUrl }, (db) => listPurchaseOrders(db, tenant.orgId, { status, overdueOnly: overdue_only, limit, offset }), { readOnly: true });
      const purchase_orders = rows.map(toPoSummary);
      const text = rows.length
        ? rows.map((po) => `${poLabel(po.po_number)} ${po.supplier}: ${po.status}, ${money(po.total_cents)}${po.expected_at ? `, expected ${po.expected_at}` : ""}${po.overdue ? ", OVERDUE" : ""}`).join("\n") + (more ? "\n(more on the next page)" : "")
        : "No purchase orders match.";
      return { content: [{ type: "text", text }], structuredContent: { purchase_orders, next_cursor: more ? String(offset + limit) : null } };
    }, { tenant }),
  );
}
