# Dashboard eval, 2026-12-05

Server: step 19 production (`https://learn-mcp-step-19.aqma.workers.dev/mcp`). One NEW chat per prompt, connector on, nothing else in the chat.
Fill each app's cells with `y` or `n` (Tool: the expected tools were called; Widget: the expected widgets appeared, in that order). Then run `npm run eval:dashboard -- --score`.

| ID | Prompt | Expected tools | Expected widgets | Claude tool | Claude widget | ChatGPT tool | ChatGPT widget | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D01 | How did we do last month? | `get_sales_kpis` | KPI CARD |   |   |   |   |   |
| D02 | Compare November with October: revenue, orders and the average order. | `get_sales_kpis` | KPI CARD |   |   |   |   |   |
| D03 | How does this November compare with November last year? | `get_sales_kpis` | KPI CARD |   |   |   |   |   |
| D04 | Show me our sales trend over the last six months. | `get_sales_summary` | CHART |   |   |   |   |   |
| D05 | Chart our revenue by month for 2026. | `get_sales_summary` | CHART |   |   |   |   |   |
| D06 | What were our top 5 products in the third quarter? | `get_sales_summary` | CHART |   |   |   |   |   |
| D07 | Who are our biggest customers this year, and where are they based? | `get_sales_summary` | CHART |   |   |   |   |   |
| D08 | Show me Harbor Street Mart's orders from November. | `list_orders` | TABLE |   |   |   |   |   |
| D09 | List the orders that included a barcode scanner. | `list_orders` | TABLE |   |   |   |   |   |
| D10 | What did we sell last week? I want to see the orders. | `list_orders` | TABLE |   |   |   |   |   |
| D11 | Break down our revenue by product category. | `answer_business_question` | TABLE |   |   |   |   |   |
| D12 | Which cities bring in the most revenue? | `answer_business_question` (or `get_sales_summary`) | TABLE |   |   |   |   |   |
| D13 | Which customers haven't ordered from us in a while? | `answer_business_question` | TABLE |   |   |   |   |   |
| D14 | Are there products in our catalog we've never sold? | `answer_business_question` | TABLE |   |   |   |   |   |
| D15 | Give me the monthly sales review for November. | `get_sales_kpis` → `get_sales_summary` → `list_orders`; skill `monthly-sales-review` | KPI CARD → CHART → TABLE |   |   |   |   |   |
| D16 | Put together a quick November dashboard: the headline numbers and how the last six months look. | `get_sales_kpis` → `get_sales_summary` | KPI CARD → CHART |   |   |   |   |   |
| D17 | I need to enter an order for Harbor Street Mart: 5 barcode scanners. | `open_order_form` | FORM |   |   |   |   |   |
| D18 | Build a full sales report for 2026 so far, for the board. | `generate_sales_report` (or `start_sales_report`) | REPORT |   |   |   |   |   |
| D19 | Can I give Harbor Street Mart a 15% discount on a big order? | `search_sales_policy` | none |   |   |   |   |   |
| D20 | We need something to keep cables tidy behind the counter. What do we sell for that? | `find_products` | none |   |   |   |   |   |
