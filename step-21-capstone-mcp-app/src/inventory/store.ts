import type { Client } from "pg";
import { InputProblem } from "../tools/errors";

/**
 * Stockroom Inventory's queries. Every function here runs INSIDE a forTenant
 * transaction (src/db/tenant.ts), so row-level security already limits it to
 * the caller's company; each query also names org_id, so a missing policy
 * would still not leak (defence in depth, book lesson 19.9).
 *
 * Money is stored in whole cents (no rounding drift) and returned in dollars
 * with two decimals, which is what the model and the screens show.
 */

/** Cents to dollars, e.g. 123456 -> 1234.56. */
export const dollars = (cents: number) => Math.round(cents) / 100;
/** Dollars as text for the model, e.g. $1,234.56. */
export const money = (cents: number) => `$${dollars(cents).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** How people name a PO, e.g. PO-12. */
export const poLabel = (poNumber: number) => `PO-${poNumber}`;

/** The default approval limit when a company hasn't set one: $1,000 (NOTES.md). */
export const DEFAULT_APPROVAL_LIMIT_CENTS = 100_000;

export type Settings = { approval_limit_cents: number; is_default: boolean; updated_at: string | null };

export async function readSettings(db: Client, orgId: string): Promise<Settings> {
  const { rows: [row] } = await db.query<{ approval_limit_cents: number; updated_at: Date }>(
    "select approval_limit_cents, updated_at from inv_settings where org_id = $1",
    [orgId],
  );
  return row
    ? { approval_limit_cents: row.approval_limit_cents, is_default: false, updated_at: row.updated_at.toISOString() }
    : { approval_limit_cents: DEFAULT_APPROVAL_LIMIT_CENTS, is_default: true, updated_at: null };
}

export type ProductRow = {
  product_id: number;
  sku: string;
  name: string;
  unit: string;
  unit_cost_cents: number;
  reorder_point: number;
  reorder_qty: number;
  on_hand: number;
  supplier: string | null;
};

const PRODUCT_COLUMNS = `p.product_id, p.sku, p.name, p.unit, p.unit_cost_cents, p.reorder_point, p.reorder_qty,
  coalesce(l.on_hand, 0)::int as on_hand, s.name as supplier`;
const PRODUCT_FROM = `inv_products p
  left join inv_stock_levels l on l.org_id = p.org_id and l.product_id = p.product_id
  left join inv_suppliers s on s.org_id = p.org_id and s.supplier_id = p.preferred_supplier_id`;

/** Products by SKU (case doesn't matter), or an InputProblem naming the unknown ones. */
export async function productsBySku(db: Client, orgId: string, skus: readonly string[]): Promise<Map<string, ProductRow>> {
  const wanted = [...new Set(skus.map((s) => s.toUpperCase()))];
  const { rows } = await db.query<ProductRow>(`select ${PRODUCT_COLUMNS} from ${PRODUCT_FROM} where p.org_id = $1 and p.sku = any($2)`, [orgId, wanted]);
  const found = new Map(rows.map((r) => [r.sku, r]));
  const missing = wanted.filter((s) => !found.has(s));
  if (missing.length) {
    throw new InputProblem(`No product with SKU ${missing.join(", ")} in this company's catalog. Nothing was changed. Use find_products to look up the right SKU.`);
  }
  return found;
}

/** Products matching a search (SKU or name), or the low-stock ones, a page at a time. */
export async function listProducts(
  db: Client,
  orgId: string,
  filter: { search?: string; lowOnly?: boolean; limit: number; offset: number },
): Promise<{ rows: ProductRow[]; more: boolean }> {
  const { rows } = await db.query<ProductRow>(
    `select ${PRODUCT_COLUMNS} from ${PRODUCT_FROM}
      where p.org_id = $1
        and ($2::text is null or p.sku ilike '%' || $2 || '%' or p.name ilike '%' || $2 || '%')
        and (not $3 or coalesce(l.on_hand, 0) <= p.reorder_point)
      order by (coalesce(l.on_hand, 0) <= p.reorder_point) desc, p.name
      limit $4 offset $5`,
    // The search goes in as a parameter, and % and _ in it are matched literally.
    [orgId, filter.search ? filter.search.replace(/[\\%_]/g, (c) => `\\${c}`) : null, filter.lowOnly ?? false, filter.limit + 1, filter.offset],
  );
  return { rows: rows.slice(0, filter.limit), more: rows.length > filter.limit };
}

export type SupplierRow = {
  supplier_id: number;
  name: string;
  email: string | null;
  phone: string | null;
  lead_time_days: number;
  payment_terms: string;
  notes: string;
};

export async function listSuppliers(db: Client, orgId: string): Promise<SupplierRow[]> {
  const { rows } = await db.query<SupplierRow>(
    "select supplier_id, name, email, phone, lead_time_days, payment_terms, notes from inv_suppliers where org_id = $1 order by name limit 200",
    [orgId],
  );
  return rows;
}

/** One supplier by name (case doesn't matter), or an InputProblem. */
export async function supplierByName(db: Client, orgId: string, name: string): Promise<SupplierRow> {
  const { rows: [row] } = await db.query<SupplierRow>(
    "select supplier_id, name, email, phone, lead_time_days, payment_terms, notes from inv_suppliers where org_id = $1 and lower(name) = lower($2)",
    [orgId, name.trim()],
  );
  if (!row) throw new InputProblem(`No supplier named "${name}" in this company. Nothing was changed. Use list_suppliers to see their exact names.`);
  return row;
}

export type PoStatus = "submitted" | "approved" | "sent" | "received" | "cancelled";

export type PoSummary = {
  po_id: number;
  po_number: number;
  supplier: string;
  status: PoStatus;
  total_cents: number;
  line_count: number;
  created_at: Date;
  expected_at: string | null;
  overdue: boolean;
  reminders_sent: number;
};

const PO_SUMMARY = `po.po_id, po.po_number, s.name as supplier, po.status,
  coalesce(sum(l.quantity::bigint * l.unit_cost_cents), 0)::int as total_cents, count(l.product_id)::int as line_count,
  po.created_at, to_char(po.expected_at, 'YYYY-MM-DD') as expected_at, po.overdue, po.reminders_sent`;
const PO_FROM = `inv_purchase_orders po
  join inv_suppliers s on s.org_id = po.org_id and s.supplier_id = po.supplier_id
  left join inv_purchase_order_lines l on l.org_id = po.org_id and l.po_id = po.po_id`;
const PO_GROUP = "group by po.po_id, po.po_number, s.name, po.status, po.created_at, po.expected_at, po.overdue, po.reminders_sent";

export async function listPurchaseOrders(
  db: Client,
  orgId: string,
  filter: { status?: PoStatus | "open"; overdueOnly?: boolean; limit: number; offset: number },
): Promise<{ rows: PoSummary[]; more: boolean }> {
  const statuses = filter.status === "open" ? ["submitted", "approved", "sent"] : filter.status ? [filter.status] : null;
  const { rows } = await db.query<PoSummary>(
    `select ${PO_SUMMARY} from ${PO_FROM}
      where po.org_id = $1 and ($2::text[] is null or po.status = any($2)) and (not $3 or po.overdue)
      ${PO_GROUP}
      order by po.po_number desc
      limit $4 offset $5`,
    [orgId, statuses, filter.overdueOnly ?? false, filter.limit + 1, filter.offset],
  );
  return { rows: rows.slice(0, filter.limit), more: rows.length > filter.limit };
}

export type PoDetail = PoSummary & {
  notes: string;
  supplier_id: number;
  lead_time_days: number;
  created_by: string;
  approved_by: string | null;
  approved_at: Date | null;
  sent_at: Date | null;
  received_at: Date | null;
  cancelled_at: Date | null;
  last_reminded_at: Date | null;
  lines: { product_id: number; sku: string; name: string; unit: string; quantity: number; unit_cost_cents: number }[];
};

/**
 * One PO with its lines, or an InputProblem if this company has no such PO
 * (another company's PO looks exactly like a missing one).
 * `lock` takes the row lock for the rest of the transaction, so two status
 * changes to the same PO can't both act on the same old status.
 */
export async function readPurchaseOrder(db: Client, orgId: string, poNumber: number, options: { lock?: boolean } = {}): Promise<PoDetail> {
  if (options.lock) {
    await db.query("select 1 from inv_purchase_orders where org_id = $1 and po_number = $2 for update", [orgId, poNumber]);
  }
  const { rows: [po] } = await db.query<Omit<PoDetail, "lines">>(
    `select ${PO_SUMMARY}, po.notes, po.supplier_id, s.lead_time_days, po.created_by, po.approved_by, po.approved_at,
            po.sent_at, po.received_at, po.cancelled_at, po.last_reminded_at
       from ${PO_FROM}
      where po.org_id = $1 and po.po_number = $2
      ${PO_GROUP}, po.notes, po.supplier_id, s.lead_time_days, po.created_by, po.approved_by, po.approved_at,
               po.sent_at, po.received_at, po.cancelled_at, po.last_reminded_at`,
    [orgId, poNumber],
  );
  if (!po) throw new InputProblem(`There is no ${poLabel(poNumber)} in this company. Use list_purchase_orders to find the right number.`);
  const { rows: lines } = await db.query<PoDetail["lines"][number]>(
    `select l.product_id, p.sku, p.name, p.unit, l.quantity, l.unit_cost_cents
       from inv_purchase_order_lines l join inv_products p on p.org_id = l.org_id and p.product_id = l.product_id
      where l.org_id = $1 and l.po_id = $2 order by p.name`,
    [orgId, po.po_id],
  );
  return { ...po, lines };
}

/**
 * Saves a new PO in status submitted, with each line at the product's current
 * cost. One at a time per company (an advisory lock until COMMIT), so two POs
 * created at once can't take the same number. With a draftId, a draft that was
 * already submitted returns its PO instead of creating a second one.
 */
export async function createPurchaseOrder(
  db: Client,
  orgId: string,
  userId: string,
  input: { supplier: string; lines: readonly { sku: string; quantity: number }[]; notes?: string; draftId?: string },
): Promise<{ po: PoDetail; already_submitted: boolean }> {
  await db.query("select pg_advisory_xact_lock(hashtextextended('inv_po:' || $1, 0))", [orgId]);
  if (input.draftId) {
    const { rows: [saved] } = await db.query<{ po_number: number }>("select po_number from inv_purchase_orders where org_id = $1 and draft_id = $2", [orgId, input.draftId]);
    if (saved) return { po: await readPurchaseOrder(db, orgId, saved.po_number), already_submitted: true };
  }
  const supplier = await supplierByName(db, orgId, input.supplier);
  const products = await productsBySku(db, orgId, input.lines.map((l) => l.sku));
  const { rows: [{ next }] } = await db.query<{ next: number }>("select coalesce(max(po_number), 0) + 1 as next from inv_purchase_orders where org_id = $1", [orgId]);
  const { rows: [{ po_id }] } = await db.query<{ po_id: number }>(
    `insert into inv_purchase_orders (org_id, po_number, supplier_id, draft_id, notes, created_by) values ($1, $2, $3, $4, $5, $6) returning po_id`,
    [orgId, next, supplier.supplier_id, input.draftId ?? null, input.notes ?? "", userId],
  );
  for (const line of input.lines) {
    const product = products.get(line.sku.toUpperCase())!;
    // The cost is copied from the catalog in SQL terms, never sent by the model.
    await db.query(
      "insert into inv_purchase_order_lines (org_id, po_id, product_id, quantity, unit_cost_cents) values ($1, $2, $3, $4, $5)",
      [orgId, po_id, product.product_id, line.quantity, product.unit_cost_cents],
    );
  }
  return { po: await readPurchaseOrder(db, orgId, next), already_submitted: false };
}

export type Kpis = {
  stock_value_cents: number;
  products: number;
  low_stock: number;
  open_pos: number;
  open_po_value_cents: number;
  awaiting_approval: number;
  overdue_pos: number;
  received_this_month_cents: number;
};

/** The stockroom's headline numbers, in one round trip. */
export async function readKpis(db: Client, orgId: string): Promise<Kpis> {
  const { rows: [k] } = await db.query<Kpis>(
    `with stock as (
       select p.unit_cost_cents, p.reorder_point, coalesce(l.on_hand, 0) as on_hand
         from inv_products p left join inv_stock_levels l on l.org_id = p.org_id and l.product_id = p.product_id
        where p.org_id = $1
     ), pos as (
       select po.status, po.overdue, po.received_at, coalesce(sum(l.quantity::bigint * l.unit_cost_cents), 0) as total
         from inv_purchase_orders po left join inv_purchase_order_lines l on l.org_id = po.org_id and l.po_id = po.po_id
        where po.org_id = $1
        group by po.po_id, po.status, po.overdue, po.received_at
     )
     select
       (select coalesce(sum(greatest(on_hand, 0)::bigint * unit_cost_cents), 0) from stock)::int as stock_value_cents,
       (select count(*) from stock)::int as products,
       (select count(*) from stock where on_hand <= reorder_point)::int as low_stock,
       (select count(*) from pos where status in ('submitted', 'approved', 'sent'))::int as open_pos,
       (select coalesce(sum(total), 0) from pos where status in ('submitted', 'approved', 'sent'))::int as open_po_value_cents,
       (select count(*) from pos where status = 'submitted')::int as awaiting_approval,
       (select count(*) from pos where overdue and status = 'sent')::int as overdue_pos,
       (select coalesce(sum(total), 0) from pos where status = 'received' and received_at >= date_trunc('month', now()))::int as received_this_month_cents`,
    [orgId],
  );
  return k!;
}
