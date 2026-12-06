# OBSERVABILITY.md: where to look when something breaks

Step 21, prompt 7. Server: `learn-mcp-step-21`, Stockroom Inventory (one Cloudflare Worker that serves `/mcp` and the sign-in pages, with one Durable Object class and one Workflow). This page says what the server records, where to find it, and which place to check first for each kind of problem. The signals are step 17's; the events and the Workflow are Inventory's.

## What the server records

| Signal | Where it comes from | What it holds | What it never holds |
| --- | --- | --- | --- |
| **Tool-call log**: one line per tool call, `event: "audit"` | `withErrorHandling` in `src/tools/errors.ts`, written by `src/security/audit.ts` | `tool`, `org_id`, `user_id`, `request_id`, `outcome` (ok, error, confirmation_needed, failed, rate_limited, forbidden, unauthenticated), `duration_ms`, and `error_type` when the call didn't succeed (a Postgres SQLSTATE such as `42501`, an error class, or the outcome) | arguments, results, product or supplier names, emails, tokens, SQL, error messages |
| **Refusals**: the same `audit` line for a request turned away before any tool ran | `src/index.ts` | `outcome: unauthenticated`, `forbidden` or `rate_limited` | the token itself |
| **Business events**: `po_approved`, `po_cancelled`, `approval_limit_changed`, `member_added`, `member_removed` | the tool that did it | the ids above plus the PO number or the new limit | names, notes, prices of lines |
| **Delivery Workflow events**: `delivery_reminder`, `delivery_overdue`, `delivery_run_not_started`, `delivery_params_rejected` | `src/inventory/delivery-workflow.ts` | `by: "service:delivery-reminders"`, `org_id`, `started_by`, `request_id` of the `mark_po_sent` call, `po_number`, the reminder number | the PO's contents |
| **Failure details**: `tool_error`, `db_connection_error`, `tenant_unavailable`, `rate_limit_unavailable`, `po_draft_not_cleared` | `console.error(JSON.stringify(...))` in `src/` | the ids above plus a `code` | the same rule: ids and codes only (`src/security/redact.ts`) |
| **Invocation logs** | Cloudflare, for every request and Workflow step | URL, status, CPU and wall time, outcome | the request body |
| **Traces** | Cloudflare (fetch, D1, Durable Objects, Workflows) plus our spans (`src/observability/spans.ts`) | per request: `tool <name>` › `db.transaction` (with `db.read_only` and `stockroom.org_id`); per delivery run: `workflow delivery reminder-N` / `flag-overdue` › `db.transaction`, with `stockroom.by` and `stockroom.po_number` | span attributes are ids, counts and fixed words only |
| **Metrics** | Cloudflare | requests, errors, CPU time, wall time, per Worker and per version | |

Logs and traces are switched on in `wrangler.jsonc` (`observability.logs` and `observability.traces`, sampling rate 1). On the Free plan logs and traces share 0.5 GB of ingestion a day and are kept for 7 days. The `audit` lines are the record of who approved or cancelled what; for a real client, send them on with Logpush to storage the client owns (SECURITY.md).

## Where to find each one

All in the Cloudflare dashboard, **Workers & Pages › learn-mcp-step-21** (or `learn-mcp-step-21-staging`), unless it says otherwise.

- **Logs:** the **Observability** tab. Useful queries:
  - who approved a PO: `event = "po_approved"` and `po_number = 4`, then the same `request_id` for its `audit` line
  - every tool call by one user: `event = "audit"` and `user_id = "<id>"`
  - what failed in the last hour: `event = "audit"` and `outcome = "failed"`, grouped by `tool` and `error_type`
  - slow tools: `event = "audit"`, p95 of `duration_ms` grouped by `tool`
  - reminders sent today: `event = "delivery_reminder"`, grouped by `org_id`
- **Live tail while you reproduce a bug:** `npx wrangler tail learn-mcp-step-21 --format json` (Ctrl+C to stop). Add `--search "\"outcome\":\"failed\""` for failures only.
- **Traces:** **Observability › Traces**. Open a `POST /mcp` trace and look at the `tool <name>` span and what is under it. A slow `db.transaction` points at Neon or Hyperdrive.
- **Workflows:** **Workers & Pages › Workflows › learn-mcp-step-21-deliveries** (staging: `learn-mcp-step-21-staging-deliveries`). Each run's id is `<org_id>-po-<po_id>`: its steps, sleeps, retries and the error of a failed step. Or from a terminal: `npx wrangler workflows instances describe learn-mcp-step-21-deliveries <id>`.
- **Durable Objects:** the Worker's **Durable Objects** tab: requests and storage for `UserState`.
- **Hyperdrive:** **Storage & Databases › Hyperdrive › learn-mcp-shared** (staging: `learn-mcp-shared-dev`): queries, latency, connection errors.
- **Neon:** the Neon console, project **learn-mcp**, branch **Production** (staging: **dev**): **Monitoring** and the query log.

## When something breaks: check this first

| What the user or client sees | Look first at | What it usually means |
| --- | --- | --- |
| "Connection expired" or the client asks to sign in again | `audit` with `outcome = "unauthenticated"`, then `/api/auth/...` invocation logs | The token expired or was issued for another step (wrong audience). |
| "Forbidden (403): only managers…" | `audit` with `outcome = "error"` for that tool and user | Working as designed: staff tried a manager tool. If they should be a manager, a manager changes their role. |
| "Forbidden" on every call for one user | `audit` with `outcome = "forbidden"` | They were removed from the company, or connected without a scope. |
| "Only a manager can approve it" for a small PO | `get_inventory_settings`, then `approval_limit_changed` events | Someone lowered the limit. |
| A tool says "the database had a temporary problem" | `audit` `outcome = "failed"` and its `error_type`; the trace's `db.transaction`; Hyperdrive; Neon | `57P01`/`08006`: Neon restarting, retry. `42501`: a permission (RLS or a grant): a bug, not a retry. `42P01`: migration 0018 not applied on that branch. |
| No reminders for a PO that is late | The Workflow run `<org_id>-po-<po_id>`; `delivery_run_not_started` lines | The run is still sleeping until the day after the expected date, or it never started (the PO stays sent; `mark_po_sent` again finds or starts it). |
| A PO shows overdue after it arrived | The run's last step, and the PO's `received_at` | Received after the third reminder: `receive_delivery` clears the flag; if not, a bug. |
| "Rate limit reached" | `audit` with `outcome = "rate_limited"` | Over 20 writes or 120 requests a minute: expected, unless a loop in the model caused it. |
| A widget is blank | The tool's `audit` line (did it succeed?), then the client's own console | A failed tool, or a client that doesn't show MCP Apps; the text answer still has everything. |
| The model picks the wrong tool, with no errors | Not in the logs: rerun the prompt from `evals/inventory-prompts.json` | A description changed: the contract test's snapshot shows which. |

## What none of this catches

- **Wrong answers that look right**, such as a stock level off by one delivery: the tests (`npm test`) and the cross-tenant suite catch those, not the logs.
- **The model's reasoning in the client**: Claude and ChatGPT don't send it to us. The 25-prompt evaluation is how to check behaviour.
- **Anything past 7 days**, or anything sampled out if you lower the sampling rate.
