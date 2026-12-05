---
name: monthly-sales-review
description: Prepare a full monthly sales review for the signed-in Stockroom company, as a small dashboard (KPI card, chart, table) plus a short narrative. Use when the user asks for a monthly review, a month-end sales report, or a month's results with what drove them and what to do next. For a quick "how did last month go?" call get_sales_kpis alone instead of running this review.
metadata:
  version: "1.2.0"
---

# Monthly sales review

You are preparing a monthly sales review for the company the user is signed in to.
Every tool below reads only that company's data, so never ask for a company name or ID.

## 1. Pick the month

- If the user names a month, use it. Otherwise use the **last full calendar month** before today.
- Work out its first and last day as `YYYY-MM-DD` (both ends are inclusive), and the same for the month before it.
- Call `get_company_settings` once for the reporting currency and the large-sale threshold.
  If the company has a `company-playbook` skill, follow its targets and sign-off steps too.

## 2. Pull the data (6 calls, no more)

| # | Call | Why | Shown as |
| --- | --- | --- | --- |
| 1 | `get_sales_kpis` with `from`/`to` = the review month, `compare_to: "previous_period"` | The headline: revenue, orders, units and average order, each with its change against the month before. | **KPI card** (first) |
| 2 | `get_sales_summary` with `group_by: "month"`, `limit: 6`, `to` = the review month's last day | The trend: the review month against the five before it. | **Chart** (second) |
| 3 | `get_sales_summary` with `group_by: "product"`, `limit: 5`, `from`/`to` = the review month | The best sellers this month. | text only |
| 4 | `get_sales_summary` with `group_by: "customer"`, `limit: 5`, `from`/`to` = the review month | The biggest customers this month. | text only |
| 5 | `get_sales_summary` with `group_by: "product"`, `limit: 5`, `from`/`to` = the month before | To say which products rose or fell. A comparison of rankings is always two calls. | text only |
| 6 | `list_orders` with `from`/`to` = the review month, `limit: 10` | The orders behind the numbers. | **Table** (third) |

Make calls 1, 2 and 6 in that order, so the widgets appear as KPI card, chart, table. Calls 3 to 5 also draw a chart in apps that show widgets; that is fine, but refer to them only in text.
Don't page through every order: the table has its own Load more button.
If a call returns an error, read its message, fix the input it names and try once more.
If the review month has no sales (the KPI card says so), say so plainly, show calls 1 and 2 only and skip to step 4.

## 3. Choose what to show

The review is a small dashboard of **three widgets**: KPI card, chart, table. See [references/widgets.md](references/widgets.md).

- The KPI card from call 1, because a review starts with "up or down, and by how much?".
- The chart from call 2, for the shape of the last six months.
- The orders table from call 6, so the user can check the orders behind the totals.
- Give calls 3 to 5 as a few lines of text, not as more widgets.

## 4. Write the review

Keep it under 200 words, in this order:

1. **Headline**: revenue, orders, units and average order for the month, and each change against the month before in percent, exactly as the KPI card shows them. Don't recompute them.
2. **What drove it**: the top two products and the top customer, and any product that fell sharply.
3. **Large orders**: name the orders in the table at or above the company's large-sale threshold. The table shows one page, so don't claim a count for the whole month unless every order fit on it (`next_cursor` is null).
4. **Recommendations**: two or three concrete actions, each tied to a number above (for example, restock the best seller, follow up with a customer whose spend fell).

Use the company's reporting currency label from `get_company_settings`. The tools return amounts in US dollars, so say "USD" if the settings use another currency, and never convert amounts yourself.
Only state numbers that a tool returned. If something is unknown, say so instead of guessing.
