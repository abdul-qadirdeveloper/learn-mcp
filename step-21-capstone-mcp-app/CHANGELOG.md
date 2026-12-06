# Changelog: Stockroom Inventory (learn-mcp-step-21)

Newest first. Each entry says what changed, for whom, and what a client must do. See RELEASE.md.

## 0.21.0 (2026-12-05, production version db7342f6, staging 7ea0e403)

- The first release of **Stockroom Inventory**, Stockroom's second product, built as the step 21 capstone on a clean copy of step 20's foundations (sign-in, tenants, confirmations, audit, rate limits, widget build). The sales tools are gone from this server; the sales assistant stays at `learn-mcp-step-20`.
- 26 tools: products and stock levels, stock movements with idempotency keys, suppliers, purchase orders (submit, approve within a per-company limit, mark sent, receive, cancel), settings, and company members. Staff and manager roles.
- Four screens (MCP Apps): stock table, reorder form, PO card (also the PO draft) and KPI dashboard.
- Extras (NOTES.md): a per-user PO draft in a Durable Object; delivery reminders in a Cloudflare Workflow (three reminders two days apart after the expected date, then overdue); resources (`inventory://catalog`, supplier terms) and the `weekly_stock_check` prompt.
- Database: migration 0018 adds the `inv_` tables, a view, row-level security and grants. It changes no sales table, so steps 04 to 20 are unaffected.
- Clients: connect to `https://learn-mcp-step-21.aqma.workers.dev/mcp` as a new connector (tokens for earlier steps don't work here, because the audience is this URL). Staging: `https://learn-mcp-step-21-staging.aqma.workers.dev/mcp`.
