import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import { money, productsBySku, supplierByName } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { InputProblem, managerOnly, withErrorHandling } from "./errors";
import { productSchema, toProduct } from "./find-products";

const inputSchema = z.object({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{1,39}$/, "2 to 40 letters, digits and dashes, e.g. OAT-MILK-1L.").describe("A short code unique in the company, e.g. OAT-MILK-1L. Stored in upper case."),
  name: z.string().trim().min(2).max(120),
  unit: z.string().trim().min(1).max(20).default("each").describe("How it is counted and ordered: each, case, kg..."),
  unit_cost: z.number().min(0).max(1_000_000).multipleOf(0.01, "At most two decimals.").describe("What one unit costs from the supplier, in US dollars."),
  reorder_point: z.number().int().min(0).max(1_000_000).default(0).describe("At or below this many on hand, the product counts as low on stock."),
  reorder_qty: z.number().int().min(1).max(1_000_000).default(1).describe("How many to order when it is low."),
  supplier: z.string().trim().min(2).max(120).optional().describe("The preferred supplier's exact name, from list_suppliers."),
});

export function registerAddProduct(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "add_product",
    {
      title: "Add a product (managers only)",
      description:
        "Add a product to the signed-in company's catalog with its SKU, unit, unit cost, reorder point and reorder quantity, and optionally its preferred supplier. It starts with 0 on hand: record a 'count' with record_stock_movement to set its stock. Only managers may add products.",
      inputSchema,
      outputSchema: productSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      scopeChallenge: needs(SCOPE.admin),
    },
    withErrorHandling("add_product", async (input: z.infer<typeof inputSchema>) => {
      const refused = managerOnly(tenant, "add products");
      if (refused) return refused;
      const product = await forTenant({ tenant, databaseUrl }, async (db) => {
        const { rows: [taken] } = await db.query("select 1 from inv_products where org_id = $1 and sku = $2", [tenant.orgId, input.sku]);
        if (taken) throw new InputProblem(`SKU ${input.sku} already exists. Nothing was changed. Use find_products to see it.`);
        const supplier = input.supplier ? await supplierByName(db, tenant.orgId, input.supplier) : null;
        await db.query(
          `insert into inv_products (org_id, sku, name, unit, unit_cost_cents, reorder_point, reorder_qty, preferred_supplier_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [tenant.orgId, input.sku, input.name, input.unit, Math.round(input.unit_cost * 100), input.reorder_point, input.reorder_qty, supplier?.supplier_id ?? null],
        );
        return (await productsBySku(db, tenant.orgId, [input.sku])).get(input.sku)!;
      });
      return {
        content: [{ type: "text", text: `Added ${product.name} (${product.sku}) at ${money(product.unit_cost_cents)} per ${product.unit}, reorder at ${product.reorder_point}. On hand: 0.` }],
        structuredContent: toProduct(product),
      };
    }, { writes: true, scope: SCOPE.admin, tenant, checkWith: "find_products" }),
  );
}
