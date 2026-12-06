Live MCP server: `https://learn-mcp-step-21.aqma.workers.dev/mcp` (staging: `https://learn-mcp-step-21-staging.aqma.workers.dev/mcp`), first deployed 2026-12-05.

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

## Making it a product: the handover (prompt 8)

### Billing and directory listing: not built, on purpose

- **Self-serve billing:** not chosen (see "Extras left out"). Inventory is sold as an add-on to a customer's existing Stockroom plan and invoiced monthly, so there is no Stripe checkout, no plan table and no usage limit per plan in this server. The per-user limits (120 requests and 20 writes a minute) still protect the running cost. Step 20 shows self-serve Stripe billing if a later customer wants it.
- **Directory listing:** not chosen. Stockroom connects its own customers with a link to the server URL, so there is no DISTRIBUTION.md submission pack.

### Architecture

```mermaid
flowchart LR
  subgraph Clients["AI apps (the user's own subscription)"]
    C1[claude.ai / Claude Desktop]
    C2[ChatGPT]
  end
  subgraph Worker["Cloudflare Worker learn-mcp-step-21"]
    AUTH["/api/auth + sign-in, company picker, consent<br/>(Better Auth, OAuth 2.1, CIMD)"]
    MCP["/mcp (createMcpHandler, new McpServer per request)<br/>26 tools, 2 resources, 1 prompt"]
    TEN["tenant module: company + role<br/>from the token, re-checked in D1"]
    UI["4 widgets (ui:// MCP Apps):<br/>stock table, reorder form, PO card, KPI dashboard"]
  end
  D1[("D1 learn-mcp-step-14-auth<br/>accounts, companies, roles")]
  DO[("Durable Object UserState<br/>org:id:user:id<br/>PO draft, rate limits, used confirmations")]
  WF[["Workflow learn-mcp-step-21-deliveries<br/>reminders x3, then overdue<br/>as service:delivery-reminders"]]
  HD[Hyperdrive, caching off]
  NEON[("Neon Postgres<br/>inv_ tables, forced RLS<br/>role stockroom_app")]

  C1 & C2 -- "OAuth sign-in" --> AUTH
  C1 & C2 -- "Bearer token" --> MCP
  AUTH --- D1
  MCP --> TEN --> D1
  MCP --> UI
  MCP -- "draft, limits" --> DO
  MCP -- "mark_po_sent starts" --> WF
  MCP -- "forTenant: set app.tenant_id per transaction" --> HD --> NEON
  WF -- "forTenant" --> HD
```

### Setting up a new client

For one new customer company (a distributor or retailer), on the production server:

1. **Accounts.** The customer's manager opens `https://learn-mcp-step-21.aqma.workers.dev/sign-in` and signs up. Sign-up creates their company, with them as its manager. Each staff member signs up too.
2. **Connect.** The manager adds the server URL `https://learn-mcp-step-21.aqma.workers.dev/mcp` as a custom connector in claude.ai (Settings, Connectors) or ChatGPT (Apps and connectors, Plugins), signs in and picks their company.
3. **Team.** The manager asks "Add <email> to the company as staff" for each person who has signed up. A staff member then connects and picks that company.
4. **Their data.** Suppliers first ("Add a supplier: …", manager only), then products with their reorder point and order quantity ("Add a product: …"), then one stock count per product ("I counted 40 sleeves of 12 oz cups"). For a larger catalog, Stockroom loads it during onboarding with a one-off script like `db/seed/inventory.ts`, run as the owner on Production.
5. **Their rule.** The manager sets the staff approval limit ("Set the staff approval limit to $1,500"); the default is $1,000.
6. **Check.** Run the five smoke prompts (E01, E05, E12, E17, E24) with them, and check that a second company sees none of their data (TEST-PLAN.md section 3).
7. **Hand over.** Give them the one-page guide: how to sign in, the four screens, who may approve what, and that "sent" means they sent the PO themselves (the app sends no email).

### Known limits and fallbacks

| Limit | What happens | Fallback or plan |
| --- | --- | --- |
| An app that doesn't show MCP Apps widgets | No screen appears | Every tool answers in text too, with the same data; nothing needs the widget |
| An app without form elicitation (ChatGPT today) | Confirmations can't show a form | The two-call fallback: the model asks the user to type PO-n, DISCARD or the amount, and sends it back. The form is the stronger control |
| An app without MCP prompts | `weekly_stock_check` isn't offered | Ask "Let's do our weekly stock check"; the tools do the same steps |
| ChatGPT can't step up OAuth scopes | It asks for read, write and admin at connect | The role in D1 still decides, so staff can't use manager tools |
| The app sends no email | "Sent" and reminders are recorded, not delivered | The user sends the PO themselves; reminders show on the PO card, the KPI dashboard and `list_purchase_orders` |
| One stockroom per company | No locations | Later: a `location_id` on movements and stock levels |
| No bulk import | A big catalog is entered by chat or loaded at onboarding | Queues (step 12) when customers start sending large files |
| No email verification at sign-up | Someone could sign up first with another person's email | The manager confirms with the person outside the chat before adding them (SECURITY.md R10) |
| Shared sign-in with the bootcamp's earlier steps | One set of accounts and keys for steps 04 to 21 | For a real client, one production Worker and its own D1 (SECURITY.md R9) |
| Free plan limits (10 of 10 D1, 5 of 5 crons) | No new D1 or cron for this product | Moving to Workers Paid lifts them; the design uses neither |

### Three-minute demo script

Before the demo, reset the sample data (`npm run db:seed -- --org=<id> --set=a --reset`) and open two chats: one signed in as staff, one as manager.

| Time | Who | Say or type | What they see |
| --- | --- | --- | --- |
| 0:00 | You | "Harbor Coffee Supply runs its stockroom from Claude now. No new app to learn." | |
| 0:15 | Staff | "What's running low in the stockroom?" | The **stock table**: espresso beans and cups marked Low |
| 0:40 | Staff | "I need to reorder whatever's low from Bluebird Roasters." | The **reorder form**, pre-filled; press Add to PO draft |
| 1:05 | Staff | "That's everything, submit the PO." | The **PO card**: a new PO, submitted |
| 1:25 | Staff | "Approve PO-4." | Refused: $1,320 is above the $1,000 staff limit, only a manager can approve it |
| 1:45 | Manager | "Approve PO-4." Type PO-4 when asked | The PO card turns approved; "the AI can't approve money without you typing it" |
| 2:10 | Manager | "Mark PO-4 as sent." | The PO card shows the expected date; "if it's late, it reminds you three times, then flags it overdue" |
| 2:30 | Manager | "Give me the stockroom dashboard." | The **KPI dashboard**: stock value, low stock, open POs, awaiting approval |
| 2:50 | You | "Each company sees only its own data, checked by tests on every change. It works in Claude and ChatGPT." | |

### Suggested monthly price (a suggestion: adjust it in CLIENT.md after talking to a real customer)

**What it costs Stockroom to run** (public list prices, checked 2026-12-05; check again before quoting):
- Cloudflare Workers Paid: $5 a month for the whole account, with 10 million requests and 30 million CPU-ms included. Durable Objects and Workflows bill on top but have included allowances (1 million Durable Object requests, 500,000 Workflow steps) that a few dozen small companies won't reach. Sources: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workflows pricing](https://developers.cloudflare.com/workflows/reference/pricing), [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing).
- Neon (usage-based Launch plan): about $0.106 per compute-unit hour and $0.35 per GB-month of storage, with compute suspending when idle. A 0.25 CU database busy 9 hours a day is about $7 a month, shared by every company. Sources: [Neon pricing](https://neon.tech/pricing), [Neon's usage-based pricing post](https://neon.com/blog/new-usage-based-pricing).
- The AI model: **nothing**. Each customer uses their own Claude or ChatGPT subscription; the server calls no model.
- So for 20 customer companies, infrastructure is roughly $12 to $20 a month in total, under $1 per company. The real costs are support and onboarding time.

**Suggested price:** **$39 per company per month**, invoiced as an add-on to the Stockroom plan, for up to 10 users, plus a **one-time $300 onboarding fee** that covers loading their suppliers, products and opening stock counts.

**Reasoning:**
- The value is in avoided mistakes: one stockout of a best-seller, or one PO placed twice, costs a small distributor more than a month's fee. Saving a manager two or three hours a month of checking stock and chasing deliveries covers it too.
- Infrastructure is under 3% of the price, so the margin pays for support, which is where a small customer's real cost to serve is.
- A flat price per company is easy to invoice and to explain; the per-user rate limits keep heavy use from changing the cost much.
- The onboarding fee is separate because loading a catalog is real work that happens once, and it filters out customers who won't use it.
- Before settling, compare two or three inventory tools small businesses use today. I haven't checked their prices, so do this in CLIENT.md with the customer's own comparison.

## Links

- Project defence video (up to ten minutes: it works, one tool end to end, one tenant-isolation decision, one change I made): `________`
- Demo video (up to three minutes, following the demo script above): `________`

## Which service I would sell first

I would sell "reorder done for you" to small distributors and corner shops, like Corner Bean Supplies, that still track stock in a notebook or spreadsheet. The result I sell isn't the software. It's a checked purchase order, ready to approve, for every product that falls below its reorder level, plus a reminder when a delivery is late. I would charge $5 per approved purchase order, with a minimum of $39 a month and $300 for onboarding, where I set up their company, load their products and suppliers, and train one manager. The owner pays only when the work saves them time, and the price is easy to compare with the cost of running out of stock or over-ordering.

## Reflection

- **What I learned:** I learned how to take a real business brief and build a complete, multi-tenant MCP app using only the core stack and the exact extras the client actually needs—using a Durable Object for consistent purchase-order drafts, a Workflow for multi-step approvals, and intent-driven widgets—rather than adding unused technologies.
- **What was hard, and how I got past it:** Keeping every company's data strictly isolated across shared Neon tables, Durable Objects, and Workflows—while making sure the right widget renders reliably in both Claude and ChatGPT—was tough, so I enforced company-level scoping on every query and state key and tested prompts across both clients.
- **What I will learn next on your own:** Next, I will learn how to monitor and trace connector behavior in live production and explore how to package and price custom MCP solutions for different business workflows.