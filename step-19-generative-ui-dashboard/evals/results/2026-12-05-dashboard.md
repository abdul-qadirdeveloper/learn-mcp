# Dashboard eval, 2026-12-05

Server: step 19 production (`https://learn-mcp-step-19.aqma.workers.dev/mcp`). One NEW chat per prompt, connector on, nothing else in the chat.
Fill each app's cells with `y` or `n` (Tool: the expected tools were called; Widget: the expected widgets appeared, in that order). Then run `npm run eval:dashboard -- --score`.

| ID | Prompt | Expected tools | Expected widgets | Claude tool | Claude widget | ChatGPT tool | ChatGPT widget | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D01 | How did we do last month? | `get_sales_kpis` | KPI CARD | y | y | y | y | explicitly needed to tell chatgpt to not use it's own widget when tool is already presenting a widget |
| D02 | Compare November with October: revenue, orders and the average order. | `get_sales_kpis` | KPI CARD | y | y | y | y | explicitly needed to tell CLAUDE to show compared result instead of october result |
| D03 | How does this November compare with November last year? | `get_sales_kpis` | KPI CARD | y | y | y | y | worked |
| D04 | Show me our sales trend over the last six months. | `get_sales_summary` | CHART | y | y | y | y | worked |
| D05 | Chart our revenue by month for 2026. | `get_sales_summary` | CHART | y | y | y | y | worked |
| D06 | What were our top 5 products in the third quarter? | `get_sales_summary` | CHART | y | y | y | y | worked |
| D07 | Who are our biggest customers this year, and where are they based? | `get_sales_summary` | CHART | y | y | y | y | worked |
| D08 | Show me Harbor Street Mart's orders from November. | `list_orders` | TABLE | y | y | y | y | worked |
| D09 | List the orders that included a barcode scanner. | `list_orders` | TABLE | y | y | y | y | worked |
| D10 | What did we sell last week? I want to see the orders. | `list_orders` | TABLE | y | y | y | y | worked |
| D11 | Break down our revenue by product category. | `answer_business_question` | TABLE | n | y | y | y | claude sued get_sales_summary tool instead, I explicitly informed him to use correct tool  |
| D12 | Which cities bring in the most revenue? | `answer_business_question` (or `get_sales_summary`) | TABLE | y | y | y | y | worked |
| D13 | Which customers haven't ordered from us in a while? | `answer_business_question` | TABLE | y | y | y | y | worked |
| D14 | Are there products in our catalog we've never sold? | `answer_business_question` | TABLE | y | y | y | y | worked |
| D15 | Give me the monthly sales review for November. | `get_sales_kpis` → `get_sales_summary` → `list_orders`; skill `monthly-sales-review` | KPI CARD → CHART → TABLE | y | y | y | y | worked |
| D16 | Put together a quick November dashboard: the headline numbers and how the last six months look. | `get_sales_kpis` → `get_sales_summary` | KPI CARD → CHART | y | y | y | y | worked |
| D17 | I need to enter an order for Harbor Street Mart: 5 barcode scanners. | `open_order_form` | FORM | y | y | y | y | worked |
| D18 | Build a full sales report for 2026 so far, for the board. | `generate_sales_report` (or `start_sales_report`) | REPORT | y | y | y | y | worked |
| D19 | Can I give Harbor Street Mart a 15% discount on a big order? | `search_sales_policy` | none | y | y | y | y | worked |
| D20 | We need something to keep cables tidy behind the counter. What do we sell for that? | `find_products` | none | y | y | y | y | worked |

## Scores (npm run eval:dashboard -- --score)

- Claude: 20/20 run · right tools 19 (95%) · right widgets 20 (100%) · both 19 (95%) · miss: D11
- ChatGPT: 20/20 run · right tools 20 (100%) · right widgets 20 (100%) · both 20 (100%)

Also worth noting: two answers needed a nudge even though they count as passes (D01 in ChatGPT, D02 in Claude); see the Notes column.
