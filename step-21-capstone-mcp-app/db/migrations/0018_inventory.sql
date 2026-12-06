-- 0018: Stockroom Inventory (step 21, the capstone). NOTES.md has the design.
--
-- ADDITIVE ONLY: steps 04 to 20 run on the same shared Neon branches, so this
-- migration only adds tables, a view, policies and grants. It never changes or
-- drops a sales table, and every new name starts with inv_, so nothing here
-- can collide with what an earlier step uses.
--
-- Every table:
--   * has org_id first in its primary key and in every foreign key, so a row
--     can only ever point at rows of its own company;
--   * forces row-level security on app.tenant_id (set per transaction by
--     forTenant, src/db/tenant.ts), with USING and WITH CHECK, like the sales
--     tables (0006);
--   * grants stockroom_app (the Worker's role, no BYPASSRLS) only what the
--     tools need. History (stock movements, PO lines) is never updated or deleted.

-- One row per company: the PO approval limit (NOTES.md, interview answer 1).
-- No row means the default, $1,000. Only a manager changes it, through
-- set_approval_limit, with a confirmation.
create table inv_settings (
  org_id                text        primary key check (org_id <> ''),
  approval_limit_cents  integer     not null default 100000 check (approval_limit_cents between 0 and 100000000),
  updated_by            text        not null check (updated_by <> ''),
  updated_at            timestamptz not null default now()
);

create table inv_suppliers (
  org_id          text        not null check (org_id <> ''),
  supplier_id     integer     generated always as identity,
  name            text        not null check (length(name) between 2 and 120),
  email           text        check (email is null or (length(email) <= 254 and email like '%_@_%')),
  phone           text        check (phone is null or length(phone) <= 40),
  -- Days from "sent" to the expected delivery (NOTES.md: 7 by default).
  lead_time_days  integer     not null default 7 check (lead_time_days between 1 and 365),
  payment_terms   text        not null default 'Net 30' check (length(payment_terms) between 1 and 200),
  -- Free text anyone on the company's staff can write, and a supplier may have
  -- dictated: untrusted data for the model (SECURITY.md).
  notes           text        not null default '' check (length(notes) <= 2000),
  created_at      timestamptz not null default now(),
  primary key (org_id, supplier_id)
);
-- A supplier's name is unique in its company, whatever its case.
create unique index inv_suppliers_name on inv_suppliers (org_id, lower(name));

create table inv_products (
  org_id                 text        not null check (org_id <> ''),
  product_id             integer     generated always as identity,
  -- Upper-case letters, digits and dashes, e.g. OAT-MILK-1L.
  sku                    text        not null check (sku ~ '^[A-Z0-9][A-Z0-9-]{1,39}$'),
  name                   text        not null check (length(name) between 2 and 120),
  -- How it is counted and ordered: each, case, kg...
  unit                   text        not null default 'each' check (length(unit) between 1 and 20),
  unit_cost_cents        integer     not null check (unit_cost_cents between 0 and 100000000),
  -- At or below this many on hand, the product is low on stock.
  reorder_point          integer     not null default 0 check (reorder_point between 0 and 1000000),
  -- How many to order when it is low.
  reorder_qty            integer     not null default 1 check (reorder_qty between 1 and 1000000),
  preferred_supplier_id  integer,
  created_at             timestamptz not null default now(),
  primary key (org_id, product_id),
  unique (org_id, sku),
  foreign key (org_id, preferred_supplier_id) references inv_suppliers (org_id, supplier_id)
);

create table inv_purchase_orders (
  org_id           text        not null check (org_id <> ''),
  po_id            integer     generated always as identity,
  -- The number people use ("PO 12"), counted per company under a lock.
  po_number        integer     not null check (po_number between 1 and 999999),
  supplier_id      integer     not null,
  status           text        not null default 'submitted'
                     check (status in ('submitted', 'approved', 'sent', 'received', 'cancelled')),
  -- The PO draft it was submitted from (a Durable Object, NOTES.md extra 1),
  -- so submitting the same draft twice can't create two POs.
  draft_id         uuid,
  notes            text        not null default '' check (length(notes) <= 2000),
  created_by       text        not null check (created_by <> ''),
  created_at       timestamptz not null default now(),
  approved_by      text,
  approved_at      timestamptz,
  sent_at          timestamptz,
  -- sent_at plus the supplier's lead time, set when the PO is marked sent.
  expected_at      date,
  received_at      timestamptz,
  cancelled_by     text,
  cancelled_at     timestamptz,
  -- Kept up to date by the delivery Workflow (NOTES.md extra 2): at most 3
  -- reminders, 2 days apart, after the expected date, then overdue.
  reminders_sent   smallint    not null default 0 check (reminders_sent between 0 and 3),
  last_reminded_at timestamptz,
  overdue          boolean     not null default false,
  primary key (org_id, po_id),
  unique (org_id, po_number),
  unique (org_id, draft_id),
  foreign key (org_id, supplier_id) references inv_suppliers (org_id, supplier_id),
  -- Each status carries what got it there, so a half-written status can't exist.
  check (status = 'submitted' or status = 'cancelled' or (approved_by is not null and approved_at is not null)),
  check (status not in ('sent', 'received') or (sent_at is not null and expected_at is not null)),
  check (status <> 'received' or received_at is not null),
  check (status <> 'cancelled' or (cancelled_by is not null and cancelled_at is not null))
);
create index inv_purchase_orders_open on inv_purchase_orders (org_id, status) where status in ('submitted', 'approved', 'sent');

create table inv_purchase_order_lines (
  org_id           text    not null,
  po_id            integer not null,
  product_id       integer not null,
  quantity         integer not null check (quantity between 1 and 100000),
  -- Copied from the product when the PO is submitted, so a later price change
  -- never changes what was ordered.
  unit_cost_cents  integer not null check (unit_cost_cents between 0 and 100000000),
  primary key (org_id, po_id, product_id),
  foreign key (org_id, po_id) references inv_purchase_orders (org_id, po_id),
  foreign key (org_id, product_id) references inv_products (org_id, product_id)
);

-- The stock history. The stock level of a product is the SUM of its
-- movements (the view below), never a number stored and updated, so it can't
-- drift from the history, and every change says who made it and why.
create table inv_stock_movements (
  org_id           text        not null check (org_id <> ''),
  movement_id      bigint      generated always as identity,
  product_id       integer     not null,
  -- Signed: + for stock in, - for stock out. A count stores the difference.
  quantity         integer     not null check (quantity <> 0 and quantity between -1000000 and 1000000),
  kind             text        not null check (kind in ('receive', 'sale', 'adjust', 'count')),
  po_id            integer,
  note             text        not null default '' check (length(note) <= 500),
  created_by       text        not null check (created_by <> ''),
  created_at       timestamptz not null default now(),
  -- One per call: a retried call finds its movement and records nothing new.
  idempotency_key  text        not null check (length(idempotency_key) between 8 and 100),
  primary key (org_id, movement_id),
  unique (org_id, idempotency_key),
  foreign key (org_id, product_id) references inv_products (org_id, product_id),
  foreign key (org_id, po_id) references inv_purchase_orders (org_id, po_id),
  check (kind <> 'receive' or quantity > 0),
  check (kind <> 'sale' or quantity < 0)
);
create index inv_stock_movements_product on inv_stock_movements (org_id, product_id);

-- Stock on hand per product. security_invoker makes the view run with the
-- CALLER's rights, so the row-level security of the tables under it still
-- applies. Without it a view runs as its owner, who has BYPASSRLS on Neon,
-- and would show every company's stock (see 0006).
create view inv_stock_levels with (security_invoker = true) as
  select p.org_id, p.product_id, coalesce(sum(m.quantity), 0)::integer as on_hand
    from inv_products p
    left join inv_stock_movements m on m.org_id = p.org_id and m.product_id = p.product_id
   group by p.org_id, p.product_id;

-- The same forced row-level security as every business table (0006).
do $$
declare
  t text;
begin
  foreach t in array array['inv_settings', 'inv_suppliers', 'inv_products', 'inv_purchase_orders', 'inv_purchase_order_lines', 'inv_stock_movements'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I for all to stockroom_app
         using (org_id = current_setting(''app.tenant_id'', true))
         with check (org_id = current_setting(''app.tenant_id'', true))', t);
  end loop;
end $$;

-- Least privilege for the Worker's role.
grant select, insert on inv_settings to stockroom_app;
grant update (approval_limit_cents, updated_by, updated_at) on inv_settings to stockroom_app;
grant select, insert on inv_suppliers, inv_products to stockroom_app;
grant select, insert on inv_purchase_orders to stockroom_app;
-- Only the columns a status change writes; number, supplier, creator and draft never change.
grant update (status, approved_by, approved_at, sent_at, expected_at, received_at,
              cancelled_by, cancelled_at, reminders_sent, last_reminded_at, overdue)
  on inv_purchase_orders to stockroom_app;
-- History: added to, never changed or removed.
grant select, insert on inv_purchase_order_lines, inv_stock_movements to stockroom_app;
grant select on inv_stock_levels to stockroom_app;
-- Neither role may empty a table in one statement (as in 0006 and 0016).
revoke truncate on inv_settings, inv_suppliers, inv_products, inv_purchase_orders, inv_purchase_order_lines, inv_stock_movements from current_user;
