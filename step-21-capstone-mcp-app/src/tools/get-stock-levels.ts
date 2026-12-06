import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "../db/tenant";
import { listProducts } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { withErrorHandling } from "./errors";
import { productSchema, toProduct } from "./find-products";

const inputSchema = z.object({
  low_only: z.boolean().default(false).describe("True to show only products at or below their reorder point (what's running low)."),
  search: z.string().trim().min(1).max(60).optional().describe("Optional: part of a product's name or SKU."),
  limit: z.number().int().min(1).max(50).default(25).describe("Rows per page, 1 to 50. Defaults to 25."),
  cursor: z.string().regex(/^\d{1,5}$/, "cursor must be the next_cursor from a previous get_stock_levels result.").optional().describe("Leave out for the first page; pass next_cursor for the next one."),
});
const outputSchema = z.object({
  products: z.array(productSchema),
  low_stock_shown: z.number().int(),
  next_cursor: z.string().nullable(),
});

export function registerGetStockLevels(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "get_stock_levels",
    {
      title: "Stock levels",
      description:
        "Show the signed-in company's stock on hand per product, low-stock rows first, as a STOCK TABLE (in apps that show widgets). Use for 'what's running low?', 'show me stock' or 'how many X do we have?'. Set low_only for just the products at or below their reorder point. To order more, use open_reorder_form (the REORDER FORM). For headline numbers (stock value, open and overdue POs) use get_inventory_kpis.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.stockTable.uri } },
    },
    withErrorHandling("get_stock_levels", async ({ low_only, search, limit, cursor }: z.infer<typeof inputSchema>) => {
      const offset = cursor ? Number(cursor) : 0;
      const { rows, more } = await forTenant({ tenant, databaseUrl }, (db) => listProducts(db, tenant.orgId, { search, lowOnly: low_only, limit, offset }), { readOnly: true });
      const products = rows.map(toProduct);
      const low = products.filter((p) => p.low_stock).length;
      const lines = products.map((p) => `${p.low_stock ? "LOW " : ""}${p.sku} ${p.name}: ${p.on_hand} ${p.unit} (reorder at ${p.reorder_point})`);
      const text = products.length
        ? `${products.length} product(s), ${low} low on stock${more ? " (more on the next page)" : ""}:\n${lines.join("\n")}`
        : low_only ? "Nothing is low on stock." : "No products match.";
      return { content: [{ type: "text", text }], structuredContent: { products, low_stock_shown: low, next_cursor: more ? String(offset + limit) : null } };
    }, { tenant }),
  );
}
