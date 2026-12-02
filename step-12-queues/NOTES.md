Live MCP server: https://learn-mcp-step-12.aqma.workers.dev/mcp

# Step 12 notes: Background work with Queues

- Queues: `learn-mcp-step-12-order-imports` and its dead-letter queue `learn-mcp-step-12-order-imports-dlq`, both bound in this same Worker (`wrangler.jsonc`). The Worker is the producer (`env.ORDER_IMPORTS`) and the consumer of both queues; `queue()` in `src/index.ts` tells them apart by `batch.queue`.
- Consumer settings: batches of up to 10 messages or 5 seconds, 3 retries 30 s apart (the code backs off 30, 60, 120 s), then the dead-letter queue; at most 5 consumers at once so Neon isn't flooded. The DLQ consumer: batches of 10, 5 retries, 1 at a time.
- `bulk_import_orders` (admins only, counts against the write rate limit): checks the CSV's header (`order_ref,order_date,customer_email,product,quantity`, any order), size (100,000 characters) and row count (1,000, at most 50 lines per order); records the import in Neon (`imports`, migration 0013) before sending; sends messages of up to 50 rows with `sendBatch`, never splitting an order; returns an `import_id` at once. Every message carries the tenant envelope (`orgId`, `userId`, `requestId`) from the verified token.
- Consumer (`src/imports/consumer.ts`): validates the message with the same Zod schema as the producer; re-checks in D1, right before each message, that the user who started the import is still a member AND still an admin (`resolveTenant`, the same check as every `/mcp` request), otherwise marks the import `refused` with a reason and writes nothing; checks the import belongs to the envelope's company and user; writes through the tenant router and `forTenant` (row-level security), one transaction per message.
- Idempotent: `import_rows` is keyed by (company, import, row number), so recorded rows are skipped; `orders` has a unique (company, import, order_ref), so a repeated or concurrent delivery never creates a second order.
- Retry or not: database or network problems throw, roll back and `retry()` the message. Bad rows are recorded as failed with a reason (a bad row fails its whole order). Malformed messages and imports from another company are logged and dropped.
- `get_import_status` (read-only): your own imports in your current company only; counts, finished or not, the first 10 failed rows and a count per reason. No `import_id` lists your last 5 imports.
- Tests: 184 pass. New: `test/imports/` (CSV checks, the producer through `/mcp`, the consumer called directly with test batches: redelivery, a forged other-company message, removal and demotion mid-import, a database outage, the dead-letter path, and one end-to-end run through the local queue; `get_import_status`). The tenant matrix and cross-tenant suite now include `imports` and `import_rows`.
- Hyperdrive: Cloudflare allows 10 configs per account. To make room for `learn-mcp-step-12` and `learn-mcp-step-12-enterprise`, `learn-mcp-step-08-enterprise` and `learn-mcp-step-09-enterprise` were deleted (2026-12-02); steps 08 and 09 lose their dedicated tier and can't be redeployed without a new config.

## Test it

Connect in Claude and in ChatGPT (two companies, as in earlier steps), and start a fresh chat with only this connector on. Your companies need the demo data (customers and products) first, as in earlier steps.

The sample file is `data/sample-orders-import.csv`: 13 rows. Expected result: **6 rows imported into 4 orders (LEG-1001, 1002, 1003, 1009), 7 rows failed**:

| Row | Why it fails |
| --- | --- |
| 6 | Unknown product "Hoverboard" |
| 7 | 2026-02-30 isn't a real date |
| 8 | quantity "ten" isn't a number |
| 9 | Unknown customer nobody@unknown-shop.example |
| 10 | order_ref is empty |
| 11, 12 | HDMI Cable 2m appears twice in order LEG-1008 |

1. **Start the import:** "Import these past orders for our company:" then paste the whole CSV. Expect `bulk_import_orders` to answer within seconds with an import ID, saying the rows are imported in the background.
2. **Check on it:** "How is that import going?" Expect `get_import_status`. If it says running, wait 10 to 20 seconds and ask again, until it is finished.
3. **Failed rows:** "Which rows failed, and what do I need to fix?" Expect the 7 rows and reasons above.
4. **The orders are there:** "List our orders from October 2026." Expect the 4 imported orders, priced from the catalog.
5. **Recent imports:** "Show my recent imports." Expect `get_import_status` with no import ID.
6. **Wrong header:** "Import this: ref,date,email,item,qty / A,2026-10-01,x@y.example,Phone Case,1". Expect a refusal naming the missing columns, and nothing imported.
7. **Members can't import:** as a member (not an admin), try step 1. Expect a 403 refusal.

## Where to see the queues

In the Cloudflare dashboard: **Storage & databases** (or **Compute (Workers)**, depending on the menu) → **Queues** → `learn-mcp-step-12-order-imports`.

- **Overview / Metrics:** messages sent, backlog, consumer concurrency, and how many were acknowledged, retried or sent to the dead-letter queue.
- **Messages:** "List messages" shows what is waiting right now (an import of a few rows is usually consumed within seconds, so it is often empty). "Send message" lets you post a test message by hand (don't: it bypasses the tool's checks; a malformed one is just dropped).
- **Settings / Consumers:** the consumer Worker (`learn-mcp-step-12`) and its batch size, retries and dead-letter queue.
- Open `learn-mcp-step-12-order-imports-dlq` the same way: its backlog should stay at 0, because its consumer marks the rows failed and acknowledges them.
- Logs: **Workers & Pages** → `learn-mcp-step-12` → **Logs** (observability is on). Look for `import_started`, `import_batch_done`, `import_message_retry`, `import_refused` and `import_dead_letter`. They carry ids only, never row data.

From the terminal: `npx wrangler queues list` and `npx wrangler queues info learn-mcp-step-12-order-imports`.

## Queue or Workflow?

<!-- Your own words: when would you pick a Queue, and when a Workflow (step 13), for a job like this one? -->

## When clients support file uploads

<!-- Your own words: how would bulk_import_orders change with MCP's File Uploads extension? (Hint from the README: the server hands out an upload target, such as a pre-signed upload to R2 under an org:<orgId>: key, and the tool then takes the file's key instead of its text.) -->

## Reflection

<!-- Three lines in your own words: what you learned, what was hard and how you got past it, and what you will learn next on your own. -->
