# Changelog: learn-mcp-step-20

Newest first. Each entry says what changed, for whom, and what a client must do. See RELEASE.md.

## 0.20.0 (unreleased)

- Step 20 starts as a copy of step 19 (0.19.0), deployed as `learn-mcp-step-20` with a staging copy at `learn-mcp-step-20-staging`.
- Clients: connect to the new URL `https://learn-mcp-step-20.aqma.workers.dev/mcp` (a new connector; tokens for earlier steps do not work here).

## 0.19.0 (unreleased)

- Step 19 starts as a copy of step 18 (0.18.0), deployed as `learn-mcp-step-19` with a staging copy at `learn-mcp-step-19-staging`.
- Clients: connect to the new URL `https://learn-mcp-step-19.aqma.workers.dev/mcp` (a new connector; tokens for earlier steps do not work here).
- The intent-driven dashboard (DASHBOARD.md): one widget library of five kinds (KPI card, chart, table, form, report) with shared components and theming.
- New tool `get_sales_kpis` (read-only): a period's revenue, orders, units and average order value with their change, shown as the new KPI card.
- `answer_business_question` now shows its answer as a results table and returns `columns` (an added field; existing fields unchanged).
- Skill `monthly-sales-review` 1.2.0: KPI card, then chart, then table.
- No database migration: steps 04 to 18 on the shared Production branch are unaffected.

## 0.18.0 (2026-12-04)

- Step 18's first release: the step 17 server (29 tools, 4 widgets) deployed as `learn-mcp-step-18`, with a staging copy at `learn-mcp-step-18-staging`.
- Queue consumers now route by the end of the queue name, so staging's prefixed queues work.
- Clients: connect to the new URL `https://learn-mcp-step-18.aqma.workers.dev/mcp` (a new connector; tokens for earlier steps don't work here because the audience is this URL).
