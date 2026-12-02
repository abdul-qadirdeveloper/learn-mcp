Live MCP server: (not deployed yet; prompt 7 deploys to https://learn-mcp-step-09.aqma.workers.dev/mcp)

# Step 09 notes: generative UI with MCP Apps

- Widgets: React 19 bundled by Vite 8 into one self-contained HTML file each (`npm run build:widgets`, `dist/widgets/`), served as `ui://stockroom/*.html` resources with the MCP App mime type. Standard `@modelcontextprotocol/ext-apps` 2.0.4 APIs only.
- Widget size: about 450 KB each (about 126 KB gzipped), mostly React and the ext-apps library.
- Local preview without any client or database: `npm run widgets:preview` (http://localhost:5199), a stand-in host built on ext-apps' `AppBridge`.

## Which widget the model should pick

The model only sees tool names and descriptions, so each description now says which screen it shows and when to use it, and points to the other two. `answer_business_question` no longer claims every sales question.

| Widget | Tool | The user wants to… |
| --- | --- | --- |
| OrdersTable | `list_orders` | see, find or browse individual orders |
| SalesChart | `get_sales_summary` | see how sales are going, a trend, or a ranking |
| OrderForm | `open_order_form` (the form then calls `create_order`) | enter a new order |

### Test prompts

Each should produce a different widget. Try them in a fresh chat with only this connector on.

1. **Table:** "Show me our orders from the last two weeks." Expect `list_orders` with a date range, and the OrdersTable.
2. **Table, filtered:** "Which orders has Harbor Street Mart placed this year?" Expect `list_orders` with `customer`.
3. **Chart, trend:** "How have our sales been going month by month this year?" Expect `get_sales_summary` with `group_by: "month"`, and the SalesChart.
4. **Chart, ranking:** "Who are our top 5 customers by revenue?" Expect `get_sales_summary` with `group_by: "customer"`, `limit: 5`.
5. **Form, pre-filled:** "I need to put in an order for Harbor Street Mart: 10 Bluetooth Speakers and 5 HDMI Cable 2m." Expect `open_order_form` with `customer` and `items`, and the OrderForm already filled in. No order should exist until you press Create order.
6. **Form, empty:** "New order please." Expect `open_order_form` with no arguments.
7. **Not a widget:** "What is our average order value?" Expect `answer_business_question` (`average_order_value`), a text answer.

## Results

(Fill in after testing in Claude and ChatGPT: which tool each prompt called, and anything that differed between clients.)
