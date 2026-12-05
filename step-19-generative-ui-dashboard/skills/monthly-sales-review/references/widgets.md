# Choosing a widget

Stockroom's tools show their results as widgets in apps that display them (Claude, ChatGPT), and as text everywhere else. The text and the widget carry the same numbers, so an answer reads the same either way. There are five kinds of widget, and each tool shows one:

| The question | Tool | Widget |
| --- | --- | --- |
| How are we doing? How did a month go? This period against the last one, or a year earlier? | `get_sales_kpis` | **KPI card**: revenue, orders, units, average order, each with its change |
| Is it going up or down over time? | `get_sales_summary`, `group_by: "month"` | **Chart**, columns per month (the user can switch it to products or customers) |
| Which products or customers lead? | `get_sales_summary`, `group_by: "product"` or `"customer"` | **Chart**, ranked bars |
| Which orders make up these numbers? | `list_orders` with dates, customer or product | **Table** of orders, with its own Load more button |
| Revenue by category or city, a customer's history, largest orders, products never sold, price changes | `answer_business_question` | **Table** of the answer |
| The user wants to enter an order | `open_order_form` | **Form** (the user submits it; never create the order yourself) |
| A full report over a long period, for someone else | `generate_sales_report` | **Report**: progress, then the finished report and its approval |
| A policy or a product question in words | `search_sales_policy`, `find_products` | **No widget**: a short answer that cites its source |

Rules of thumb:

- At most three widgets in one answer, in this order: KPI card, chart, table. More widgets push the narrative off the screen.
- One question, one widget. Add a second only when it answers something the first can't (the table behind a chart's total).
- Never put numbers in the narrative that the widgets don't show or the tools didn't return.
