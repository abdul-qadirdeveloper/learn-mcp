# Tool set review

Step 17. A review of all 29 tools together, not one at a time: which ones overlap or could be confused, and what to do about each. **You decide every change.** Each row records the decision and why. Until the automated eval and the manual pass have run, the evidence column holds what the code and descriptions show; replace it with the eval results (prompt IDs) once you have them.

A change to a tool's name, description or annotations makes `test/contract/tools.test.ts` fail on its snapshot. That is on purpose: update the snapshot (`npx vitest run test/contract -u`) and re-run `npm run evals` in the same change.

| # | Tools | The overlap | Evidence | Proposal | Your decision |
| --- | --- | --- | --- | --- | --- |
| 1 | `answer_business_question` and `get_sales_summary` | Both answer "top customers", "top products" and "revenue by month": the question set has `top_customers`, `top_products` and `monthly_revenue`, the same numbers the chart shows. | P01, P02 (expected the chart) | Remove those three questions from `answer_business_question` and say in its description "for totals, trends and rankings use get_sales_summary". One tool per answer, and the user gets the chart. | |
| 2 | `generate_sales_report` and `start_sales_report` | Two ways to start the same report Workflow: the first as an MCP Task (step 14), the second with a report ID to poll (step 13). | P27 accepts either | Keep both for now: `start_sales_report` is the fallback for clients without Tasks. Say so in its description ("only if the client can't run tasks"). | |
| 3 | `list_recent_events`, `get_import_status`, `get_report_status` | "What's new?" or "anything finished?" could go to any of them. | P08, P28, P30 | Keep all three; add to `list_recent_events`'s description that it is the one for "what's new / what happened", and that the other two follow one import or report the user names. | |
| 4 | `create_order`, `open_order_form`, `add_to_draft` with `submit_draft` | Three ways to place an order. | P07, P09, P10 | Keep: they serve different moments (a form to fill in, a complete order in one message, an order built over several messages). Check P09 in each client; if they confuse them, add one line to each description naming the other two and when to use them. | |
| 5 | `describe_schema` and `compare_designs` | Teaching tools from steps 5 and 6. A sales manager rarely needs them, and every extra tool is one more the model can pick by mistake. | P17, P19 | Keep them in the bootcamp server (later steps and the exam drills use them), but mark them clearly as "for the database designer, not for sales questions" in their descriptions. For a real client, remove both. | |
| 6 | `list_my_companies` | Its name suggests switching company, but there is no switch tool: the company is fixed by the token, chosen when you connect. | P21 | Keep, and make the description say how to switch (disconnect and reconnect, choosing the other company). | |

## After the eval

Write here what the automated run and the manual pass showed, and which changes you made.
