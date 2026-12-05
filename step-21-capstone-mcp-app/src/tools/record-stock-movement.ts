import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import { productsBySku } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { InputProblem, withErrorHandling } from "./errors";

const inputSchema = z.object({
  sku: z.string().trim().min(2).max(40).describe("The product's SKU, from find_products or get_stock_levels."),
  kind: z.enum(["receive", "sale", "adjust", "count"]).describe(
    "receive: units came in (not from a PO; for a PO use receive_delivery). sale: units went out. adjust: a correction, + or - (breakage, a found box). count: a stock count; give the number counted and the difference is recorded.",
  ),
  quantity: z.number().int().min(-1_000_000).max(1_000_000).describe(
    "receive and sale: how many units, a positive number. adjust: the change, + or -, not 0. count: how many units were counted on the shelf (0 or more).",
  ),
  note: z.string().trim().max(500).default("").describe("Optional: why, e.g. 'two cartons damaged'."),
  idempotency_key: z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9_.:-]+$/, "Use letters, digits, - _ . : only.").describe(
    "A unique id you make up for THIS one change (e.g. 'count-oat-milk-2026-12-06-a'). If you retry the same change, send the same id, and it is recorded only once.",
  ),
});

const outputSchema = z.object({
  sku: z.string(),
  kind: z.string(),
  change: z.number().int().describe("What was added (+) or removed (-) from on-hand stock."),
  on_hand: z.number().int(),
  already_recorded: z.boolean().describe("True when this idempotency_key was used before: nothing new was recorded."),
});

export function registerRecordStockMovement(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "record_stock_movement",
    {
      title: "Record a stock change",
      description:
        "Record one change to a product's stock in the signed-in company: units received outside a PO, units sold or used, a correction, or a stock count (the counted number; the difference is recorded). Every change is kept in the stock history with who made it. For a delivery against a PO, use receive_delivery instead. Confirm the product and number with the user if anything is unclear. Retrying with the same idempotency_key never records it twice.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge: needs(SCOPE.write),
    },
    withErrorHandling("record_stock_movement", async ({ sku, kind, quantity, note, idempotency_key }: z.infer<typeof inputSchema>) => {
      if ((kind === "receive" || kind === "sale") && quantity <= 0) throw new InputProblem(`For ${kind}, quantity is how many units, a positive number.`);
      if (kind === "adjust" && quantity === 0) throw new InputProblem("An adjustment of 0 changes nothing. Give the change, + or -.");
      if (kind === "count" && quantity < 0) throw new InputProblem("A count is how many units are on the shelf: 0 or more.");

      const result = await forTenant({ tenant, databaseUrl }, async (db) => {
        const product = (await productsBySku(db, tenant.orgId, [sku])).get(sku.toUpperCase())!;
        // One change at a time per product (until COMMIT), so a count's difference is taken from
        // the true current level. An advisory lock, because the Worker's role may not UPDATE
        // products, and a row lock (FOR UPDATE) needs that right.
        await db.query("select pg_advisory_xact_lock(hashtextextended('inv_stock:' || $1 || ':' || $2, 0))", [tenant.orgId, product.product_id]);
        const { rows: [seen] } = await db.query<{ quantity: number; kind: string; product_id: number }>(
          "select quantity, kind, product_id from inv_stock_movements where org_id = $1 and idempotency_key = $2",
          [tenant.orgId, idempotency_key],
        );
        const level = async () => (await db.query<{ on_hand: number }>("select on_hand from inv_stock_levels where org_id = $1 and product_id = $2", [tenant.orgId, product.product_id])).rows[0]?.on_hand ?? 0;
        if (seen) {
          if (seen.product_id !== product.product_id || seen.kind !== kind) throw new InputProblem(`idempotency_key ${idempotency_key} was already used for a different change. Make up a new one for this change.`);
          return { sku: product.sku, kind, change: seen.quantity, on_hand: await level(), already_recorded: true };
        }
        // Read under the lock: product.on_hand was read before it, and may be stale.
        const current = await level();
        const change = kind === "sale" ? -quantity : kind === "count" ? quantity - current : quantity;
        if (change === 0) return { sku: product.sku, kind, change: 0, on_hand: current, already_recorded: false };
        await db.query(
          `insert into inv_stock_movements (org_id, product_id, quantity, kind, note, created_by, idempotency_key) values ($1, $2, $3, $4, $5, $6, $7)`,
          [tenant.orgId, product.product_id, change, kind, note, tenant.userId, idempotency_key],
        );
        return { sku: product.sku, kind, change, on_hand: await level(), already_recorded: false };
      });
      const text = result.already_recorded
        ? `Already recorded earlier (same idempotency_key): ${result.change > 0 ? "+" : ""}${result.change} ${result.sku}. On hand now: ${result.on_hand}.`
        : result.change === 0
          ? `The count matches: ${result.on_hand} ${result.sku} on hand. Nothing to record.`
          : `Recorded ${kind} ${result.change > 0 ? "+" : ""}${result.change} for ${result.sku}. On hand now: ${result.on_hand}.`;
      return { content: [{ type: "text", text }], structuredContent: result };
    }, { writes: true, scope: SCOPE.write, tenant, checkWith: "get_stock_levels" }),
  );
}
