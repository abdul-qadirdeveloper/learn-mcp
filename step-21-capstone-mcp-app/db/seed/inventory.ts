// Sample data for Stockroom Inventory: two small businesses with suppliers,
// products, a stock history and purchase orders in every status.
//
// Used by `npm run db:seed` (scripts/seed-inventory.mjs, as the owner role, for
// a real company you signed up) and by the tests (test/helpers/inventory.ts),
// so both seed exactly the same rows. It imports nothing, so Node can run this
// .ts file directly (type stripping) as well as the Workers runtime.

/** The one thing seeding needs from a database client (pg's Client has it). */
export type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

type SeedSupplier = { name: string; email: string; phone: string; lead_time_days: number; payment_terms: string; notes: string };
type SeedProduct = { sku: string; name: string; unit: string; unit_cost_cents: number; reorder_point: number; reorder_qty: number; supplier: string; on_hand: number; sold: number };
type SeedPo = {
  supplier: string;
  status: "submitted" | "approved" | "sent" | "received" | "cancelled";
  /** How many days ago it was created. */
  age_days: number;
  lines: { sku: string; quantity: number }[];
  notes?: string;
};
export type SeedSet = { company: string; suppliers: SeedSupplier[]; products: SeedProduct[]; purchase_orders: SeedPo[] };

/** Set a: a coffee-shop supplies distributor. Set b: a neighbourhood grocer. */
export const SEED_SETS: Record<"a" | "b", SeedSet> = {
  a: {
    company: "Harbor Coffee Supply",
    suppliers: [
      { name: "Bluebird Roasters", email: "orders@bluebird.example", phone: "+1 555 0101", lead_time_days: 5, payment_terms: "Net 15", notes: "Roasts on Mondays; order by Friday noon." },
      { name: "Oakfield Dairy", email: "sales@oakfield.example", phone: "+1 555 0102", lead_time_days: 2, payment_terms: "Net 7", notes: "Chilled delivery only." },
      { name: "PackRight Paper Co", email: "hello@packright.example", phone: "+1 555 0103", lead_time_days: 10, payment_terms: "Net 30", notes: "" },
    ],
    products: [
      { sku: "ESP-BEANS-1KG", name: "Espresso beans 1 kg", unit: "bag", unit_cost_cents: 1850, reorder_point: 20, reorder_qty: 40, supplier: "Bluebird Roasters", on_hand: 60, sold: 45 },
      { sku: "DECAF-BEANS-1KG", name: "Decaf beans 1 kg", unit: "bag", unit_cost_cents: 2100, reorder_point: 5, reorder_qty: 10, supplier: "Bluebird Roasters", on_hand: 12, sold: 4 },
      { sku: "OAT-MILK-1L", name: "Oat milk 1 L", unit: "carton", unit_cost_cents: 245, reorder_point: 48, reorder_qty: 96, supplier: "Oakfield Dairy", on_hand: 120, sold: 90 },
      { sku: "WHOLE-MILK-2L", name: "Whole milk 2 L", unit: "bottle", unit_cost_cents: 310, reorder_point: 30, reorder_qty: 60, supplier: "Oakfield Dairy", on_hand: 80, sold: 25 },
      { sku: "CUP-12OZ", name: "Paper cup 12 oz (sleeve of 50)", unit: "sleeve", unit_cost_cents: 690, reorder_point: 30, reorder_qty: 60, supplier: "PackRight Paper Co", on_hand: 40, sold: 18 },
      { sku: "LID-12OZ", name: "Cup lid 12 oz (sleeve of 50)", unit: "sleeve", unit_cost_cents: 420, reorder_point: 30, reorder_qty: 60, supplier: "PackRight Paper Co", on_hand: 70, sold: 20 },
      { sku: "NAPKIN-500", name: "Napkins (pack of 500)", unit: "pack", unit_cost_cents: 980, reorder_point: 10, reorder_qty: 20, supplier: "PackRight Paper Co", on_hand: 25, sold: 6 },
      { sku: "SYRUP-VANILLA", name: "Vanilla syrup 750 ml", unit: "bottle", unit_cost_cents: 760, reorder_point: 6, reorder_qty: 12, supplier: "Bluebird Roasters", on_hand: 10, sold: 3 },
    ],
    purchase_orders: [
      { supplier: "Oakfield Dairy", status: "received", age_days: 14, lines: [{ sku: "OAT-MILK-1L", quantity: 96 }, { sku: "WHOLE-MILK-2L", quantity: 60 }] },
      { supplier: "PackRight Paper Co", status: "sent", age_days: 16, lines: [{ sku: "CUP-12OZ", quantity: 60 }, { sku: "LID-12OZ", quantity: 60 }], notes: "Ask for the new compostable lids if in stock." },
      { supplier: "Bluebird Roasters", status: "approved", age_days: 2, lines: [{ sku: "ESP-BEANS-1KG", quantity: 40 }] },
      { supplier: "Bluebird Roasters", status: "submitted", age_days: 1, lines: [{ sku: "ESP-BEANS-1KG", quantity: 60 }, { sku: "DECAF-BEANS-1KG", quantity: 10 }] },
      { supplier: "PackRight Paper Co", status: "submitted", age_days: 0, lines: [{ sku: "NAPKIN-500", quantity: 20 }] },
    ],
  },
  b: {
    company: "Northside Grocers",
    suppliers: [
      { name: "Valley Fresh Produce", email: "orders@valleyfresh.example", phone: "+1 555 0201", lead_time_days: 1, payment_terms: "Net 7", notes: "Deliveries before 7 am." },
      { name: "Granary Wholesale", email: "trade@granary.example", phone: "+1 555 0202", lead_time_days: 7, payment_terms: "Net 30", notes: "" },
    ],
    products: [
      { sku: "RICE-5KG", name: "Basmati rice 5 kg", unit: "bag", unit_cost_cents: 1120, reorder_point: 15, reorder_qty: 30, supplier: "Granary Wholesale", on_hand: 22, sold: 12 },
      { sku: "FLOUR-2KG", name: "Plain flour 2 kg", unit: "bag", unit_cost_cents: 290, reorder_point: 20, reorder_qty: 40, supplier: "Granary Wholesale", on_hand: 35, sold: 20 },
      { sku: "OLIVE-OIL-1L", name: "Olive oil 1 L", unit: "bottle", unit_cost_cents: 840, reorder_point: 12, reorder_qty: 24, supplier: "Granary Wholesale", on_hand: 30, sold: 8 },
      { sku: "APPLES-KG", name: "Apples (per kg)", unit: "kg", unit_cost_cents: 180, reorder_point: 40, reorder_qty: 80, supplier: "Valley Fresh Produce", on_hand: 90, sold: 70 },
      { sku: "TOMATO-KG", name: "Tomatoes (per kg)", unit: "kg", unit_cost_cents: 260, reorder_point: 30, reorder_qty: 60, supplier: "Valley Fresh Produce", on_hand: 50, sold: 15 },
    ],
    purchase_orders: [
      { supplier: "Granary Wholesale", status: "received", age_days: 20, lines: [{ sku: "RICE-5KG", quantity: 30 }, { sku: "FLOUR-2KG", quantity: 40 }] },
      { supplier: "Valley Fresh Produce", status: "submitted", age_days: 0, lines: [{ sku: "APPLES-KG", quantity: 80 }] },
    ],
  },
};

/**
 * Seeds one company with a set, as the OWNER role (row-level security doesn't
 * apply to it), in the caller's transaction. Refuses a company that already
 * has inventory rows, so running it twice never doubles the data.
 * `userId` is recorded as the creator of everything (the person who signed up).
 */
export async function seedInventory(db: Queryable, orgId: string, set: SeedSet, userId: string): Promise<void> {
  const existing = await db.query("select count(*)::int as n from inv_products where org_id = $1", [orgId]);
  if (Number(existing.rows[0]?.n) > 0) throw new Error(`Company ${orgId} already has inventory data; nothing was seeded.`);

  const supplierIds = new Map<string, number>();
  for (const s of set.suppliers) {
    const { rows } = await db.query(
      `insert into inv_suppliers (org_id, name, email, phone, lead_time_days, payment_terms, notes)
       values ($1, $2, $3, $4, $5, $6, $7) returning supplier_id`,
      [orgId, s.name, s.email, s.phone, s.lead_time_days, s.payment_terms, s.notes],
    );
    supplierIds.set(s.name, Number(rows[0]!.supplier_id));
  }

  const productIds = new Map<string, number>();
  for (const p of set.products) {
    const { rows } = await db.query(
      `insert into inv_products (org_id, sku, name, unit, unit_cost_cents, reorder_point, reorder_qty, preferred_supplier_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning product_id`,
      [orgId, p.sku, p.name, p.unit, p.unit_cost_cents, p.reorder_point, p.reorder_qty, supplierIds.get(p.supplier)],
    );
    const productId = Number(rows[0]!.product_id);
    productIds.set(p.sku, productId);
    // An opening count 30 days ago, then the sales since: on hand ends at on_hand - sold.
    await db.query(
      `insert into inv_stock_movements (org_id, product_id, quantity, kind, note, created_by, created_at, idempotency_key)
       values ($1, $2, $3, 'count', 'Opening stock count', $4, now() - interval '30 days', $5)`,
      [orgId, productId, p.on_hand, userId, `seed:count:${p.sku}`],
    );
    if (p.sold > 0) {
      await db.query(
        `insert into inv_stock_movements (org_id, product_id, quantity, kind, note, created_by, created_at, idempotency_key)
         values ($1, $2, $3, 'sale', 'Sales this month', $4, now() - interval '3 days', $5)`,
        [orgId, productId, -p.sold, userId, `seed:sale:${p.sku}`],
      );
    }
  }

  let number = 0;
  for (const po of set.purchase_orders) {
    number += 1;
    const supplier = set.suppliers.find((s) => s.name === po.supplier)!;
    const approved = po.status === "approved" || po.status === "sent" || po.status === "received";
    const { rows } = await db.query(
      `insert into inv_purchase_orders
         (org_id, po_number, supplier_id, status, notes, created_by, created_at,
          approved_by, approved_at, sent_at, expected_at, received_at)
       values ($1, $2, $3, $4, $5, $6, now() - make_interval(days => $7),
               $8, case when $8::text is null then null else now() - make_interval(days => $7) + interval '2 hours' end,
               case when $9 then now() - make_interval(days => $7) + interval '1 day' end,
               case when $9 then (now() - make_interval(days => $7) + make_interval(days => 1 + $10))::date end,
               case when $11 then now() - make_interval(days => $7) + make_interval(days => 1 + $10) end)
       returning po_id`,
      [
        orgId, number, supplierIds.get(po.supplier), po.status, po.notes ?? "", userId, po.age_days,
        approved ? userId : null,
        po.status === "sent" || po.status === "received",
        supplier.lead_time_days,
        po.status === "received",
      ],
    );
    const poId = Number(rows[0]!.po_id);
    for (const line of po.lines) {
      const product = set.products.find((p) => p.sku === line.sku)!;
      await db.query(
        `insert into inv_purchase_order_lines (org_id, po_id, product_id, quantity, unit_cost_cents) values ($1, $2, $3, $4, $5)`,
        [orgId, poId, productIds.get(line.sku), line.quantity, product.unit_cost_cents],
      );
      // A received PO put its lines into stock, linked to the PO.
      if (po.status === "received") {
        await db.query(
          `insert into inv_stock_movements (org_id, product_id, quantity, kind, po_id, note, created_by, created_at, idempotency_key)
           values ($1, $2, $3, 'receive', $4, 'Delivery received', $5, now() - make_interval(days => $6) + make_interval(days => 1 + $7), $8)`,
          [orgId, productIds.get(line.sku), line.quantity, poId, userId, po.age_days, supplier.lead_time_days, `seed:receive:${number}:${line.sku}`],
        );
      }
    }
  }
}

/** Every inventory table, children first: the order to delete a company's rows in. */
export const INVENTORY_TABLES = ["inv_stock_movements", "inv_purchase_order_lines", "inv_purchase_orders", "inv_products", "inv_suppliers", "inv_settings"] as const;
