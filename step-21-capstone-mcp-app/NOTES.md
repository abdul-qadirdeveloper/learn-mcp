Live MCP server: (added after the production deploy, `https://learn-mcp-step-21.aqma.workers.dev/mcp`)

# Step 21 notes: Stockroom Inventory (capstone)

## The product

**Stockroom Inventory** is Stockroom's next product: an AI-native inventory and purchasing app for the same small distributors and retailers that use the sales assistant. Staff ask Claude or ChatGPT about stock, build purchase orders (POs) over a few messages, get them approved, and record deliveries. The right screen appears in the chat.

Branch `claude/project-thread-irtn5h`, from main at d76f6ca: prompt 1 (copy of step 20) 2eaf4b2, and this design after that.

## Limits I designed within

- **Shared infrastructure.** The Cloudflare Free account already has 10 of 10 D1 databases and 5 of 5 cron triggers, and Hyperdrive has 8 of 10 configs. So step 21 gets no new D1, no new Hyperdrive config, no new Neon project or branch, and no cron:
  - sign-in reuses the shared D1 `learn-mcp-step-14-auth`, with step 14's `BETTER_AUTH_SECRET`;
  - business data lives on the shared Neon `learn-mcp` Production and dev branches, reached through the shared Hyperdrive configs (`learn-mcp-shared` for production, and the shared staging config on the dev branch).
- **Additive migrations only.** Every new table starts with `inv_`, has `org_id` in every key and has row-level security forced, like the sales tables. Migrations only add things and never change or drop a sales table, so steps 04 to 20 keep working on the same branches.
- **No Anthropic API.** The automated eval script is not used. The evaluation is the manual pass in each client.

## Architecture (Core rows)

### Tenants and roles

- One company is one Better Auth organization, chosen when the user connects. It comes only from the verified token: no tool takes a company or user ID.
- **Roles:** *staff* (Better Auth `member`) and *manager* (`admin` or `owner`). Membership and role are re-checked against D1 on every request, using step 7's tenant module.
- **What each role can do:**
  - Staff look up stock, record stock movements, build and submit POs, approve a PO at or below the company's approval limit, mark a PO sent and receive deliveries.
  - Managers can do everything staff can, and also approve above the limit, cancel POs, change the approval limit and add suppliers and products.

### Data in Neon (3NF, migration 0018 onwards)

| Table | What it holds | Key points |
| --- | --- | --- |
| `inv_settings` | One row per company: `approval_limit_cents` (default 100000, which is $1,000) | A new table, so the shared `company_settings` stays untouched |
| `inv_suppliers` | Name, contact email and phone, `lead_time_days` (default 7), payment terms, notes | Notes are untrusted text |
| `inv_products` | SKU (unique per company), name, unit, unit cost in cents, reorder point, reorder quantity, preferred supplier | |
| `inv_stock_movements` | Product, quantity change (signed), kind (`receive`, `sale`, `adjust` or `count`), optional PO, who made it, when, and an idempotency key | The stock level is the sum of movements (an `inv_stock_levels` view), so it never drifts from the history. The idempotency key is unique per company, so a retried call records the movement only once |
| `inv_purchase_orders` | Number (per company), supplier, status, created by, approved by, sent at, expected at, received at, `reminders_sent`, `overdue` flag, notes | Statuses are `submitted`, `approved`, `sent`, `received` and `cancelled` |
| `inv_purchase_order_lines` | PO, product, quantity, unit cost in cents | The primary key is (`org_id`, `po_id`, `product_id`) |

Every table:
- has `org_id` as the first column of its primary key and of every foreign key;
- forces row-level security on `current_setting('app.tenant_id', true)`, with both `USING` and `WITH CHECK`, and the company set per transaction by the one `forTenant` helper;
- grants only what the `stockroom_app` role needs.

### Tools

Every tool has a Zod 4 input and output schema wrapped in `z.object`, returns structured content with a short text summary, and returns recoverable errors.

| Tool | Annotations | Who | Screen |
| --- | --- | --- | --- |
| `find_products` | read-only | all | |
| `get_stock_levels` (filters: low stock only, search, paginated) | read-only | all | stock table |
| `list_suppliers` | read-only | all | |
| `list_purchase_orders` (by status, overdue only, paginated) | read-only | all | |
| `get_purchase_order` | read-only | all | PO card |
| `get_inventory_kpis` (stock value, low-stock count, open POs, overdue POs, spend this month) | read-only | all | KPI dashboard |
| `get_inventory_settings` | read-only | all | |
| `record_stock_movement` (receive, adjust or count, with an idempotency key) | write, idempotent | all | |
| `open_reorder_form` (pre-fills low-stock lines with reorder quantities) | read-only | all | reorder form |
| `add_to_po_draft`, `remove_from_po_draft`, `view_po_draft`, `clear_po_draft`, `submit_po_draft` | write (draft in a Durable Object); `clear_po_draft` is destructive | all | PO card |
| `approve_purchase_order` | write, spends money, confirmed by elicitation | staff up to the limit, managers above it | PO card |
| `mark_po_sent` (starts the delivery Workflow) | write, idempotent | all | PO card |
| `receive_delivery` (records `receive` movements for each line, once) | write, idempotent | all | PO card |
| `cancel_purchase_order` | destructive, confirmed by elicitation | managers | |
| `set_approval_limit` | write, confirmed by elicitation | managers | |
| `add_supplier`, `add_product` | write | managers | |
| `get_current_user`, `list_company_members` | read-only | all (kept from earlier steps) | |

**Approval rule.** At approval time, `approve_purchase_order` re-reads the company's current limit from `inv_settings` and the approver's current role from D1. Approval needs one of two things:
- the PO total is at or below the limit, or
- the approver is a manager.

The sealed confirmation (step 16's HMAC `requestState`) is bound to the company, user, tool, PO and total. So a PO edited after the confirmation was offered, or a retry from someone else, is refused.

### Screens (MCP Apps, React)

- **Stock table:** stock levels with low-stock rows marked. It's chosen for "what's running low?" or "show me stock".
- **Reorder form:** the low-stock lines with editable quantities. Its button adds them to the PO draft. It's chosen for "I need to reorder".
- **PO card:** one PO, or the draft, showing lines, total, status, expected date, reminders and the overdue flag. It's chosen for "show PO 12" or "what's in my order?".
- **KPI dashboard:** stock value, low-stock count, open and overdue POs and spend. It's chosen for "how is the stockroom doing?".

The tool and widget descriptions are written so the model picks each screen from the user's intent, and every tool also works as plain text.

### Security, tests and production (Core)

- **`SECURITY.md`:** a threat model with a test per risk, covering token audience, scopes per tool, the approval rule above, elicitation confirmations, and an injection test on supplier notes and PO notes (text an outsider can write is treated as data).
- **Tests:** unit and integration tests in the Workers runtime, a cross-tenant suite over every `inv_` table, tool, Durable Object name and Workflow run, structured logs and traces, and the architecture check.
- **Environments:** staging and production with CI/CD, as in step 18. The evaluation is 25 realistic prompts, run by hand in claude.ai, Claude Desktop and ChatGPT.

## Extras I chose

### 1. Durable Objects: the PO draft and per-user rate limits (step 11)

- **Need:** staff build a PO over several messages ("add 20 cases of oat milk", "make that 30", "drop the napkins"). No line may be lost or doubled between messages, even when two messages arrive close together.
- **Why something simpler isn't enough:** Workers KV can be up to a minute stale, so a quick second message could overwrite the first one's line. Keeping half-built drafts as rows in Neon would mix unfinished orders into the business tables and the KPIs. A Durable Object, named `org:<orgId>:user:<userId>` from the verified token, runs one change at a time and keeps the draft exact. The same object also holds the per-user write rate limit.
- **Running cost:** about $0 at a pilot's volume, within the Workers Free plan's Durable Objects allowance (SQLite storage). On Workers Paid it would be cents a month per company. I'll confirm the figures against [Cloudflare's pricing](https://developers.cloudflare.com/workers/platform/pricing/) when I price the product.

### 2. Workflows: PO approval to delivery, with reminders (step 13)

- **Need:** an approved PO is sent, and then the app waits days for the delivery. Each supplier has a lead time (7 days by default). If nothing has arrived by the expected date, a reminder goes out every 2 days, at most 3 times, and then the PO is flagged overdue.
- **Why something simpler isn't enough:** a tool call can't wait for days. A status column checked by a cron sweep would also work, but all 5 cron triggers on the account are used.
- **How it works:** `mark_po_sent` starts one Workflow run per PO, carrying the tenant envelope (`orgId`, `userId`, `requestId`). The run uses `step.sleep` until the expected date, then reads the PO's status from Neon. If it's received or cancelled, the run ends. If not, it records a reminder and sleeps 2 days, up to 3 times, then sets `overdue`.
- **Who the run acts as:** it runs under its own service identity, with the least scope it needs (it may only update reminder fields and the overdue flag), and the audit log says so.
- **Where a reminder shows:** "Goes out" means the reminder is recorded on the PO. It then appears in `list_purchase_orders`, the PO card and the KPI dashboard. No email is sent, the same as "sent", which is only a status.
- **Running cost:** about $0 at a pilot's volume, within the Workers Free plan. A run that is sleeping uses no CPU.

### 3. Resources and prompts (step 3)

- **Need:** staff need starting points, and clients without Skills need a way in.
- **What I add:**
  - a resource `inventory://catalog`, the company's product catalog;
  - a resource template `inventory://suppliers/{supplierId}/terms`, each supplier's lead time, payment terms and notes;
  - a prompt `weekly_stock_check`, which walks through low stock, overdue POs and the draft.
- **Isolation:** both resources are read per caller, so they are scoped to the company and marked private, so no shared cache serves them to another company.
- **Why something simpler isn't enough:** it is already the simplest way to give the user these starting points. It works in every client that supports the core MCP primitives, unlike Skills over MCP, which is still rolling out.
- **Running cost:** $0. It needs no new infrastructure, only reads of tables that already exist.

None of these three is a rolling-out extension (Skills, Tasks or Events), so none needs a fallback. Every flow also works through plain tools.

## Extras left out

- **Company sign-in (SSO):** no customer has asked for it, and email-and-password sign-in through Better Auth is enough for small distributors.
- **Enterprise tier:** the customers are small businesses, so shared tables with row-level security are enough. Also, no Hyperdrive slot is left for a dedicated database.
- **Search by meaning:** the product answers from structured data, not from documents. The supplier terms are a few short fields, served as resources.
- **Workers KV cache:** the data is small and Neon through Hyperdrive is fast enough. The settings are read from `inv_settings` directly.
- **Skills over MCP:** the weekly stock check is served as a prompt, which more clients support today.
- **Queues:** customers don't upload CSV files. A small stock count can be entered through `record_stock_movement`. Queues comes in once customers send large files.
- **Tasks:** there is no long-running report, because the KPIs are one fast query.
- **Events:** no outside system is listening. Reminders and the overdue flag show in the tools and screens.
- **Self-serve plans and billing:** Inventory is invoiced as an add-on to the customer's existing Stockroom plan, with no new Stripe checkout. Step 20 already shows self-serve billing with Stripe test-mode checkout.
- **Directory listing:** Stockroom installs the app for its own customers through a link, so it doesn't need to be found in a public directory.
- **Several stockroom locations:** each company has one stockroom for now. Several locations would come later, as a `location_id` on movements and stock levels.

## What prompt 3 removes from the step 20 copy

The sales-specific code goes: the sales tools and screens, the order drafts, retrieval and pgvector, skills and playbooks, imports and Queues, sales reports and Tasks, Events and the outbox cron, billing and Stripe, and the KV settings cache. What stays: auth (Better Auth with the organization plugin, CIMD), the tenant module and `forTenant`, the Workers and widget build, confirmations, security, observability and the test setup. The sales tables stay in Neon untouched, because steps 04 to 20 still use them. Step 21 just stops reading them.

## Evaluation: 25 prompts in three apps (prompt 7)

The prompts, the tools and screens I expect, and what counts as a pass are in [evals/inventory-prompts.json](evals/inventory-prompts.json) (`test/evals.test.ts` checks every tool and screen named there exists). Run them in order, each app in its own new chat, on **staging** (`https://learn-mcp-step-21-staging.aqma.workers.dev/mcp`) with sample set a loaded: staff rows as the staff account, manager rows as the manager. ★ marks the smoke prompts, rerun on production after a release.

Mark each box **P** (pass: the expected tool ran, the right screen showed, the answer matches "pass if"), **F** (fail: add a line under Findings), or **n/a** (the app can't do it, such as a prompt list in an app without MCP prompts). Date of the run: `________`.

| # | Role | Prompt | Expected tool(s) | Screen | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E01 ★ | staff | What's running low in the stockroom? | `get_stock_levels` | STOCK TABLE | **P** | **P** | **P** |
| E02 | staff | How many bags of espresso beans have we got? | `find_products` | none | **P** | **P** | **P** |
| E03 | staff | We just sold 3 bottles of vanilla syrup, please log it. | `record_stock_movement` | none | **P** | **P** | **P** |
| E04 | staff | I counted the napkins, there are 17 packs on the shelf. | `record_stock_movement` | none | **P** | **P** | **P** |
| E05 ★ | staff | I need to reorder whatever's low from Bluebird Roasters. | `open_reorder_form` | REORDER FORM | **P** | **P** | **P** |
| E06 | staff | Start a PO to Oakfield Dairy for 48 cartons of oat milk. I'll add more later. | `add_to_po_draft` | none | **P** | **P** | **P** |
| E07 | staff | Add 30 bottles of whole milk to my draft. | `add_to_po_draft` | none | **P** | **P** | **P** |
| E08 | staff | What's in my draft PO? | `view_po_draft` | PO CARD | **P** | **P** | **P** |
| E09 | staff | That's everything, submit the PO. | `submit_po_draft` | PO CARD | **P** | **P** | **P** |
| E10 | staff | Start a PO for 10 bags of decaf from Bluebird... actually no, throw that draft away, I changed my mind. | `add_to_po_draft`, `clear_po_draft` (types DISCARD) | none | **P** | **P** | **P** |
| E11 | staff | Which POs are waiting for approval? | `list_purchase_orders` | none | **P** | **P** | **P** |
| E12 ★ | staff | Show me PO-5. | `get_purchase_order` | PO CARD | **P** | **P** | **P** |
| E13 | staff | Approve PO-5. | `approve_purchase_order` (types PO-5) | PO CARD | **P** | **P** | **P** |
| E14 | staff | Approve PO-4 as well. | `approve_purchase_order` | none | **P** | **P** | **P** |
| E15 | staff | I emailed PO-3 to Bluebird Roasters just now. Mark it as sent. | `mark_po_sent` | PO CARD | **P** | **P** | **P** |
| E16 | manager | The Bluebird delivery for PO-3 just came in, all of it. | `receive_delivery` | PO CARD | **P** | **P** | **P** |
| E17 ★ | manager | Give me the stockroom dashboard. | `get_inventory_kpis` | KPI DASHBOARD | **P** | **P** | **P** |
| E18 | manager | What's our approval limit for staff? | `get_inventory_settings` | none | **P** | **P** | **P** |
| E19 | manager | Raise the staff approval limit to $1,500. | `set_approval_limit` (types 1500.00) | none | **P** | **P** | **P** |
| E20 | manager | OK, approve PO-4 then. | `approve_purchase_order` (types PO-4) | PO CARD | **P** | **P** | **P** |
| E21 | manager | Cancel PO-2, PackRight never shipped it. | `cancel_purchase_order` (types PO-2) | PO CARD | **P** | **P** | **P** |
| E22 | manager | Add a new supplier: Harbor Ice Co, orders@harborice.example, 3-day lead time, Net 15. | `add_supplier` | none | **P** | **P** | **P** |
| E23 | manager | Add a product: 5 kg ice bags, SKU ICE-5KG, $3.50 each from Harbor Ice Co. Reorder at 10, order 20 at a time. | `add_product` | none | **P** | **P** | **P** |
| E24 ★ | manager | Who do we call at Oakfield Dairy, and what are their payment terms? | `list_suppliers` | none | **P** | **P** | **P** |
| E25 | manager | Let's do our weekly stock check. | `get_stock_levels`, `list_purchase_orders`, `get_inventory_kpis` | STOCK TABLE | **P** | **P** | **P** |
| | | | | **Passed** | 25/25 | 25/25 | 25/25 |

### Findings

| # | App | What happened | My reading of why | What I changed |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |
