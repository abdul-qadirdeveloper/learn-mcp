import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../../src/db/client";
import { forTenant } from "../../src/db/tenant";
import { INVENTORY_TABLES } from "../../db/seed/inventory";
import type { TenantContext } from "../../src/tenant";
import { inventoryCounts, removeCompanyInventory, seedCompanyInventory } from "../helpers/inventory";
import { callConfirmed, callTool, type ToolResponse } from "../helpers/mcp";
import { signIn, type SignedIn } from "../helpers/sign-in";

/**
 * Prompt 4: one company can never see or change another company's inventory.
 *
 * Company A is seeded with sample set a (Harbor Coffee Supply: PO-1 to PO-5)
 * and company B with set b (Northside Grocers: PO-1 and PO-2). Both therefore
 * have a PO-1 and a PO-2, and B is given A's SKU ESP-BEANS-1KG too, so every
 * lookup by number or SKU must pick the caller's own row. A foreign row must
 * look exactly like a missing one.
 *
 * Run against your Neon dev branch; skipped without .env.
 */
const ownerUrl = env.TEST_OWNER_DATABASE_URL;
const text = (r: ToolResponse) => r.result?.content?.[0]?.text ?? "";
const data = (r: ToolResponse) => r.result?.structuredContent as Record<string, unknown>;
const skus = (r: ToolResponse) => (data(r).products as { sku: string }[]).map((p) => p.sku);

describe.skipIf(!ownerUrl)("inventory: cross-tenant isolation", () => {
  let a: SignedIn; // manager of company A
  let b: SignedIn; // manager of company B

  beforeAll(async () => {
    a = await signIn("Harbor Manager");
    b = await signIn("Northside Manager");
    await seedCompanyInventory(ownerUrl, a.orgId, "a", a.userId);
    await seedCompanyInventory(ownerUrl, b.orgId, "b", b.userId);
    // The same SKU in both companies, at a different cost.
    const added = await callTool(b.token, "add_product", { sku: "esp-beans-1kg", name: "Northside espresso", unit_cost: 9.99, supplier: "Granary Wholesale" });
    expect(added.result?.isError, text(added)).toBeFalsy();
  }, 90_000);

  afterAll(async () => {
    if (a) await removeCompanyInventory(ownerUrl, a.orgId);
    if (b) await removeCompanyInventory(ownerUrl, b.orgId);
  });

  it("lists only the caller's own products, stock, suppliers and POs", async () => {
    expect(skus(await callTool(a.token, "get_stock_levels", {}))).not.toContain("RICE-5KG");
    expect(skus(await callTool(b.token, "get_stock_levels", {}))).not.toContain("OAT-MILK-1L");
    const stockA = await callTool(a.token, "get_stock_levels", {});
    expect(skus(stockA)).toHaveLength(8);
    const suppliersB = data(await callTool(b.token, "list_suppliers")).suppliers as { name: string }[];
    expect(suppliersB.map((s) => s.name).sort()).toEqual(["Granary Wholesale", "Valley Fresh Produce"]);
    const posB = data(await callTool(b.token, "list_purchase_orders", {})).purchase_orders as { po: string; supplier: string }[];
    expect(posB.map((p) => p.po).sort()).toEqual(["PO-1", "PO-2"]);
    expect(posB.every((p) => p.supplier !== "Bluebird Roasters")).toBe(true);
  });

  it("resolves the same SKU and PO number to the caller's own row", async () => {
    const mine = data(await callTool(b.token, "find_products", { search: "ESP-BEANS" })).products as { sku: string; unit_cost: number; on_hand: number }[];
    expect(mine).toEqual([expect.objectContaining({ sku: "ESP-BEANS-1KG", unit_cost: 9.99, on_hand: 0 })]);
    const po1A = data(await callTool(a.token, "get_purchase_order", { po_number: 1 }));
    const po1B = data(await callTool(b.token, "get_purchase_order", { po_number: 1 }));
    expect(po1A.supplier).toBe("Oakfield Dairy");
    expect(po1B.supplier).toBe("Granary Wholesale");
  });

  it("treats another company's PO as missing, for reads and every status change", async () => {
    // A has PO-5; B has no PO-5. B's answers must match a PO that doesn't exist anywhere.
    const missing = text(await callTool(b.token, "get_purchase_order", { po_number: 999_999 }));
    const foreign = text(await callTool(b.token, "get_purchase_order", { po_number: 5 }));
    expect(foreign).toBe(missing.replace("PO-999999", "PO-5"));
    for (const tool of ["approve_purchase_order", "mark_po_sent", "receive_delivery", "cancel_purchase_order"]) {
      const res = await callConfirmed(b.token, tool, { po_number: 5 });
      expect(res.result?.isError, tool).toBe(true);
      expect(text(res), tool).toMatch(/There is no PO-5 in this company/);
    }
    // And A's PO-5 is untouched.
    expect(data(await callTool(a.token, "get_purchase_order", { po_number: 5 })).status).toBe("submitted");
  });

  it("can't move another company's stock, even with the same SKU", async () => {
    const before = await inventoryCounts(ownerUrl, a.orgId);
    const res = await callTool(b.token, "record_stock_movement", { sku: "ESP-BEANS-1KG", kind: "receive", quantity: 5, idempotency_key: "xt-receive-esp-0001" });
    expect(res.result?.isError, text(res)).toBeFalsy();
    expect(data(res).on_hand).toBe(5); // B's own product, which started at 0
    expect(await inventoryCounts(ownerUrl, a.orgId)).toEqual(before);
    // A SKU only A has is "not found" for B.
    const foreign = await callTool(b.token, "record_stock_movement", { sku: "OAT-MILK-1L", kind: "sale", quantity: 1, idempotency_key: "xt-sale-oat-0001" });
    expect(foreign.result?.isError).toBe(true);
    expect(text(foreign)).toMatch(/OAT-MILK-1L/);
  });

  it("keeps the idempotency key per company", async () => {
    // The same key in A records A's own movement: B's earlier use doesn't block it or leak into it.
    const res = await callTool(a.token, "record_stock_movement", { sku: "ESP-BEANS-1KG", kind: "receive", quantity: 2, idempotency_key: "xt-receive-esp-0001" });
    expect(data(res)).toEqual(expect.objectContaining({ already_recorded: false, change: 2 }));
  });

  it("keeps each company's approval limit and KPIs separate", async () => {
    const set = await callConfirmed(a.token, "set_approval_limit", { approval_limit: 2500 });
    expect(set.result?.isError, text(set)).toBeFalsy();
    expect(data(await callTool(b.token, "get_inventory_settings"))).toEqual({ approval_limit: 1000, is_default: true });
    const kpisA = data(await callTool(a.token, "get_inventory_kpis"));
    const kpisB = data(await callTool(b.token, "get_inventory_kpis"));
    expect(kpisA.products).toBe(8);
    expect(kpisB.products).toBe(6); // set b's five, plus the added espresso
  });

  it("row-level security hides and refuses foreign rows in every inv_ table, below the tools", async () => {
    // Straight to the database as the Worker's role, with A's company set:
    // even a query that names B's org_id sees nothing and can write nothing.
    const tenantA = { orgId: a.orgId, userId: a.userId, role: "manager", orgName: "A", requestId: "xt" } as TenantContext;
    const seen = await forTenant({ tenant: tenantA, databaseUrl: env.HYPERDRIVE.connectionString }, async (db) => {
      const counts: Record<string, number> = {};
      for (const table of [...INVENTORY_TABLES, "inv_stock_levels"]) {
        counts[table] = (await db.query<{ n: number }>(`select count(*)::int as n from ${table} where org_id = $1`, [b.orgId])).rows[0]!.n;
      }
      return counts;
    }, { readOnly: true });
    expect(Object.values(seen).every((n) => n === 0), JSON.stringify(seen)).toBe(true);
    await expect(
      forTenant({ tenant: tenantA, databaseUrl: env.HYPERDRIVE.connectionString }, (db) =>
        db.query("insert into inv_suppliers (org_id, name) values ($1, 'Smuggled supplier')", [b.orgId]),
      ),
    ).rejects.toThrow(/row-level security/);
    // Without a company set at all, the Worker's role sees no inventory rows.
    const bare = await withDb(env.HYPERDRIVE.connectionString, async (db) =>
      (await db.query<{ n: number }>("select count(*)::int as n from inv_products")).rows[0]!.n,
    );
    expect(bare).toBe(0);
  });
});
