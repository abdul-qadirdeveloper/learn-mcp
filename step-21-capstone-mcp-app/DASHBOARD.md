# DASHBOARD.md: the intent-driven sales dashboard

Step 19, prompt 2 (the design, written in plan mode before any code). Prompts 3 and 4 build it, prompt 5 measures it.

## The idea in one paragraph

Stockroom's users never open a dashboard page and click through tabs. They ask a question in Claude or ChatGPT ("how did we do in November?"), and **the model** decides which interface answers it best: a KPI card, a chart, a table, a form, a report, or plain text. In MCP Apps a widget is shown when a tool linked to it (`_meta.ui.resourceUri`) returns, so "the model picks a widget" means "the model picks a tool". Our job on the server is to make that choice easy and safe: a small set of widgets with one clear job each, tool descriptions that say which widget they show, a skill that composes several of them for the bigger asks, and live data that is always the caller's company only.

## How the pieces fit

```
user intent ──> model ──(reads tool + widget descriptions, maybe a skill)──> tool call(s)
                                                                              │
             live Neon data, through forTenant (the company from the token) <─┘
                                                                              │
             structuredContent ──> widget (ui://stockroom/...) in the chat    │
             content (text)    ──> the model's narrative, and clients without widgets
```

- **One widget per tool result.** A tool links to at most one widget. A "dashboard" is a few tool calls in one answer, each showing its own widget, in a fixed order: KPI card, then chart, then table.
- **At most three widgets per answer.** More pushes the model's narrative off the screen (the step 10 rule, now for every answer, not only the review).
- **Same numbers in text and widget.** Every tool returns a short text summary and the structured result the widget draws, so a client without widgets (or a screen reader) gets the same answer.
- **No new client APIs.** Only `@modelcontextprotocol/ext-apps` (the standard bridge), so it works in Claude and ChatGPT alike.

## The widget library (prompt 3)

Five widget kinds, built from one shared set of React components and theme tokens in `widgets/shared/` (a refactor of the four step 9 to 14 widgets; their URIs stay the same so nothing that links to them breaks).

| Widget | URI | Shown by | Use it for | Don't use it for |
| --- | --- | --- | --- | --- |
| **KPI card** (new) | `ui://stockroom/kpi-card.html` | `get_sales_kpis` (new) | "How are we doing?": a few headline numbers for one period, each with its change against the period before | trends over many periods (chart) or lists (table) |
| **Chart** | `ui://stockroom/sales-chart.html` | `get_sales_summary` | trends (by month) and rankings (top products, customers) | exact values of many rows (table) |
| **Table** | `ui://stockroom/orders-table.html` and `ui://stockroom/results-table.html` (new) | `list_orders`; `answer_business_question` | rows the user wants to read or check: orders, revenue by category or city, a customer's history | a single number (KPI card) |
| **Form** | `ui://stockroom/order-form.html` | `open_order_form` | the user enters something (an order); the user presses the button, never the model | anything read-only |
| **Report** | `ui://stockroom/task-status.html` | `generate_sales_report`, `start_sales_report` | a long report built in the background, with progress, then the result | a quick question that one query answers |

Shared, so every widget looks and behaves the same:

- **Props:** each widget's view takes `{ data, state, onAction? }`, where `state` is `loading | error | empty | ready`. Every widget shows the same loading line, the same recoverable error box and the same "nothing in this range" message.
- **Theming:** one `base.css` of tokens (`--sr-*`) mapped onto the host's CSS variables (`useHostStyles`) with light and dark fallbacks. No widget sets its own colours or fonts.
- **Components:** `Card`, `Stat` (a number with its change, up or down), `DataTable` (columns, alignment, Load more), `BarChart`/`ColumnChart`, `Field`/`Button`, `Notice`. The orders table and the new results table are both thin wrappers on `DataTable`.
- **Descriptions for the model:** each widget resource description starts with what it is ("A KPI card: ..."), then when to use it and when not, in the words of the table above. Each tool description says which widget it shows, in capitals (`as a KPI CARD`, `as a CHART`, `as a TABLE`), as the step 9 tools already do.
- **Size:** each widget stays one self-contained HTML file. The payload each tool sends is small: at most 50 rows or groups.

## Tools: what exists and what is added (prompt 4)

Everything the ten intents need already exists except a headline-numbers tool and a widget for `answer_business_question`.

- **New: `get_sales_kpis`** (read-only, KPI card). Input: `from`/`to` (optional, defaults to the last full calendar month) and `compare_to`: `previous_period` (the same number of days just before) or `previous_year` (the same dates a year earlier) or `none`. Output: `period`, `compared_period`, and four KPIs, `revenue`, `orders`, `units`, `average_order_value`, each `{ value, previous, change_pct }` (`change_pct` null when there was nothing before). Business logic in `src/sales/kpis.ts`, one query over the same order lines as `get_sales_summary`, through `forTenant`. No company or user id in the input (rule 6), no new migration.
- **Changed: `answer_business_question`** links to the new results table widget, so "revenue by category" shows as a table, not only as text. The output gains `columns` (name, label, kind: text, number or money) so one generic table can draw all seven questions.
- **Changed: descriptions.** `get_sales_summary`, `list_orders`, `answer_business_question` and `get_sales_kpis` each say which widget they show and point to the others ("for one period's headline numbers use get_sales_kpis"), so the model can tell them apart.
- **Changed: the `monthly-sales-review` skill** (version 1.2.0): starts with `get_sales_kpis` for the month against the month before (the KPI card), then the trend chart, then the orders table, which is three widgets in that order; the product and customer rankings stay as text. Its `references/widgets.md` becomes the library table above.
- **Unchanged:** the order form, the report task, the policy search and `find_products`, which answer in text with citations, because a widget adds nothing to a short cited answer.

## Ten example intents

| # | What the user asks | Tool calls (in order) | Skill | Widgets shown | Why this UI |
| --- | --- | --- | --- | --- | --- |
| 1 | "How did we do last month?" | `get_sales_kpis` (last full month, vs previous period) | none | KPI card | Four headline numbers with up or down beats a chart for a "how are we doing" question. |
| 2 | "Show me our sales trend for the last six months." | `get_sales_summary` `group_by: month`, `limit: 6` | none | Chart (columns) | A trend is a shape over time. |
| 3 | "What were our top 5 products this quarter?" | `get_sales_summary` `group_by: product`, `limit: 5`, the quarter's dates | none | Chart (ranked bars) | A ranking reads fastest as sorted bars. |
| 4 | "Who are our biggest customers this year, and where are they?" | `get_sales_summary` `group_by: customer`, the year's dates | none | Chart (ranked bars, with city) | Same as 3; the city is the bar's detail. |
| 5 | "Show me Harbor Street Mart's orders from November." | `list_orders` with `customer: "harbor"` and November's dates | none | Table (orders) | The user wants to read and check individual rows; Load more pages through them. |
| 6 | "Break down revenue by category." | `answer_business_question` `revenue_by_category` | none | Table (results) | A short list of exact amounts; a chart would hide the values. |
| 7 | "Give me the monthly sales review for November." | `get_sales_kpis` (Nov vs Oct), `get_sales_summary` month (6), `get_sales_summary` product and customer (Nov, and product for Oct), `list_orders` (Nov) | `monthly-sales-review` | KPI card, then chart, then table (3) | The full dashboard: headline, trend, evidence, with the rankings as narrative text. |
| 8 | "Compare this November with November last year." | `get_sales_kpis` with November and `compare_to: previous_year` | none | KPI card | A two-period comparison is exactly the KPI card's change column. |
| 9 | "I need to enter an order for Harbor Street Mart." | `open_order_form` (prefilled customer) | none | Form | The user enters and submits; the model never creates the order itself. |
| 10 | "Build me a full sales report for Q4 for the board." | `generate_sales_report` (a task; `start_sales_report` as fallback) | `company-playbook` if the company has one (sign-off) | Report (progress, then the result) | The work is long-running; the widget shows progress and the approval step. |

And one deliberate **no-widget** case, to test that the model doesn't force a UI: "Can I give Harbor Street Mart a 15% discount?" calls `search_sales_policy` and answers in text with the cited policy line.

## Data, tenancy and safety

- **Live data only.** Every widget gets its numbers from a tool result read from Neon (shared Production branch in production, the dev branch locally and on staging) through `forTenant`, which sets the company from the verified token for that transaction. No widget fetches data itself and nothing is cached in the Worker.
- **Tenant isolation.** The new tool takes no company or user id (contract test, rule 6), and its SQL filters on `org_id = $1` under row-level security as well. The cross-tenant suite gets a case for `get_sales_kpis`: company B's KPIs must not include company A's orders.
- **Backward compatible.** No migration, so steps 04 to 18 keep working on the shared Production branch.
- **Widget actions stay with the user.** A widget may call read-only tools (Load more, switch chart view). Only the order form calls a write tool, and only on the user's button press, as in step 9.

## How we will know it works (prompt 5)

- **Unit and integration tests:** `get_sales_kpis` against seeded data (values, changes, an empty period, previous-year comparison), the results table columns for all seven questions, and the widget-link contract (each tool's `_meta.ui.resourceUri` points to a registered resource).
- **Eval set:** 20 realistic prompts, each with its expected tool(s) and widget(s), run by hand in Claude and in ChatGPT and recorded in `evals/dashboard-results.md`. The automated `npm run evals` path needs `ANTHROPIC_API_KEY`, which is disabled for now, so it is skipped this step.
