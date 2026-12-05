import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "../db/tenant";
import { dollars, listProducts } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { withErrorHandling } from "./errors";

const inputSchema = z.object({
  search: z.string().trim().min(1).max(60).describe("Part of a product's name or SKU, e.g. 'oat milk' or 'CUP'."),
  limit: z.number().int().min(1).max(25).default(10).describe("How many products to return, 1 to 25. Defaults to 10."),
});

export const productSchema = z.object({
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  unit_cost: z.number().describe("US dollars per unit."),
  on_hand: z.number().int(),
  reorder_point: z.number().int(),
  reorder_qty: z.number().int(),
  low_stock: z.boolean().describe("True when on hand is at or below the reorder point."),
  supplier: z.string().nullable().describe("The preferred supplier."),
});
const outputSchema = z.object({ products: z.array(productSchema) });

/** A product row as the tools show it. */
export function toProduct(p: { sku: string; name: string; unit: string; unit_cost_cents: number; on_hand: number; reorder_point: number; reorder_qty: number; supplier: string | null }): z.infer<typeof productSchema> {
  return {
    sku: p.sku,
    name: p.name,
    unit: p.unit,
    unit_cost: dollars(p.unit_cost_cents),
    on_hand: p.on_hand,
    reorder_point: p.reorder_point,
    reorder_qty: p.reorder_qty,
    low_stock: p.on_hand <= p.reorder_point,
    supplier: p.supplier,
  };
}

export function registerFindProducts(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "find_products",
    {
      title: "Find products",
      description:
        "Look up products in the signed-in company's catalog by part of their name or SKU, with on-hand stock, cost, reorder point and preferred supplier. Use it to find the exact SKU before recording stock or adding a product to a PO. To SHOW stock to the user as a table, or to see what is running low, use get_stock_levels instead.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    withErrorHandling("find_products", async ({ search, limit }: z.infer<typeof inputSchema>) => {
      const { rows } = await forTenant({ tenant, databaseUrl }, (db) => listProducts(db, tenant.orgId, { search, limit, offset: 0 }), { readOnly: true });
      const products = rows.map(toProduct);
      const text = products.length
        ? products.map((p) => `${p.sku}: ${p.name}, ${p.on_hand} ${p.unit} on hand${p.low_stock ? " (LOW)" : ""}, $${p.unit_cost.toFixed(2)} each`).join("\n")
        : `No product matches "${search}". Try a shorter part of the name or SKU.`;
      return { content: [{ type: "text", text }], structuredContent: { products } };
    }, { tenant }),
  );
}
