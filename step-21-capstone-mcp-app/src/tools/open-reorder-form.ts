import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "../db/tenant";
import { listProducts, listSuppliers, supplierByName } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { withErrorHandling } from "./errors";
import { productSchema, toProduct } from "./find-products";

const lineSchema = z.object({
  sku: z.string().trim().min(2).max(40),
  quantity: z.number().int().min(1).max(100_000),
});

const inputSchema = z.object({
  supplier: z.string().trim().min(2).max(120).optional().describe(
    "Optional: the supplier to order from, by exact name (list_suppliers). Leave out to start with the supplier that has the most low-stock products.",
  ),
  lines: z.array(lineSchema).max(50).optional().describe(
    "Optional: lines the user already named in the chat (SKU and quantity). Leave out to pre-fill the supplier's low-stock products at their reorder quantities.",
  ),
});

/** The catalog the form offers: enough for a small stockroom, and a small payload. */
const MAX_PRODUCTS = 200;

const outputSchema = z.object({
  suppliers: z.array(z.object({ name: z.string(), lead_time_days: z.number().int() })),
  products: z.array(productSchema).describe(`The catalog, low stock first, at most ${MAX_PRODUCTS}.`),
  more_products: z.boolean(),
  low_stock: z.array(z.object({ supplier: z.string().nullable(), lines: z.array(lineSchema) })).describe("Low-stock products at their reorder quantities, grouped by preferred supplier."),
  prefill: z.object({ supplier: z.string().nullable(), lines: z.array(lineSchema) }),
});

export function registerOpenReorderForm(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "open_reorder_form",
    {
      title: "Open the reorder form",
      description:
        "Open a REORDER FORM (in apps that show widgets) for ordering stock from one supplier, pre-filled with that supplier's low-stock products at their reorder quantities. The user checks the supplier, products and quantities and presses Add to PO draft; the model never presses it for them. Use for 'reorder what's low', 'order more cups' or 'start a PO for Oakfield'. Reading only: it changes nothing. To just SEE stock, use get_stock_levels; in apps without widgets, use add_to_po_draft directly.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.reorderForm.uri } },
    },
    withErrorHandling("open_reorder_form", async ({ supplier, lines }: z.infer<typeof inputSchema>) => {
      const { suppliers, products, more, chosen } = await forTenant({ tenant, databaseUrl }, async (db) => {
        const page = await listProducts(db, tenant.orgId, { limit: MAX_PRODUCTS, offset: 0 });
        return {
          suppliers: await listSuppliers(db, tenant.orgId),
          products: page.rows,
          more: page.more,
          // Checks the name, and gets its exact spelling.
          chosen: supplier ? (await supplierByName(db, tenant.orgId, supplier)).name : null,
        };
      }, { readOnly: true });

      // Low stock, grouped by preferred supplier, most low products first.
      const groups = new Map<string | null, z.infer<typeof lineSchema>[]>();
      for (const p of products) {
        if (p.on_hand > p.reorder_point) continue;
        groups.set(p.supplier, [...(groups.get(p.supplier) ?? []), { sku: p.sku, quantity: p.reorder_qty }]);
      }
      const low_stock = [...groups].map(([s, l]) => ({ supplier: s, lines: l })).sort((x, y) => y.lines.length - x.lines.length);
      const start = chosen ?? low_stock.find((g) => g.supplier !== null)?.supplier ?? null;
      const prefill = {
        supplier: start,
        lines: lines?.map((l) => ({ sku: l.sku.toUpperCase(), quantity: l.quantity })) ?? groups.get(start) ?? [],
      };

      const lowCount = low_stock.reduce((n, g) => n + g.lines.length, 0);
      const text = lowCount === 0
        ? `Nothing is low on stock. The reorder form is open${start ? ` for ${start}` : ""}; the user can still add any product.`
        : `The reorder form is open${start ? ` for ${start}` : ""} with ${prefill.lines.length} line(s). ${lowCount} product(s) are low on stock in all: ` +
          low_stock.map((g) => `${g.supplier ?? "no preferred supplier"} ${g.lines.map((l) => `${l.sku} x${l.quantity}`).join(", ")}`).join("; ") +
          ". The user reviews the form and presses Add to PO draft.";
      return {
        content: [{ type: "text", text }],
        structuredContent: {
          suppliers: suppliers.map((s) => ({ name: s.name, lead_time_days: s.lead_time_days })),
          products: products.map(toProduct),
          more_products: more,
          low_stock,
          prefill,
        },
      };
    }, { tenant }),
  );
}
