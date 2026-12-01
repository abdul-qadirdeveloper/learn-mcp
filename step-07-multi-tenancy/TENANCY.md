# Tenancy decision record: Stockroom sales server (step 07)

**Status:** decided (step 07, 2026-12-01). Test results are added by prompt 7.

**Context.** Stockroom sells to many small distributors on a shared plan, and to one large retailer that insists on its own database and its own sign-in. One deployment (`learn-mcp-step-07`) must serve all of them, and a single leak between two companies would end the business. Steps 4 to 6 already gave every user a company (Better Auth organizations), put `org_id` on every business row and turned on row-level security (RLS) with the company set per transaction (`forTenant`).

Sources: [Neon: multitenancy](https://neon.com/docs/guides/multitenancy), book lessons [19.7](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/three-ways-to-keep-data-apart/), [19.9](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/one-company-per-transaction/), [19.11](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/each-companys-own-rules-and-data/), [18.10](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/where-the-tenant-comes-from/) and [18.12](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/what-else-carries-the-company/).

## The three isolation models

| | Shared schema + RLS (pool) | Schema per company (bridge) | Database / Neon project per company (silo) |
| --- | --- | --- | --- |
| **How** | One set of tables, `org_id` on every row, RLS policies on `current_setting('app.tenant_id')` | One Postgres schema (`acme.orders`, ...) per company, `search_path` set per request | Each company has its own database; on Neon, ideally its own project with its own compute |
| **Isolation** | Logical. Enforced by Postgres on every query, but one policy bug or a role with `BYPASSRLS` exposes everyone | Logical. A wrong `search_path` (or a pooled connection that kept one) reads another company's schema | Physical. A query can only reach the database its connection points at; a bug leaks nothing across companies |
| **Cost** | Lowest: one database, one compute, cost per company near zero | Low, but no real saving over shared tables | Highest per company. On Neon, idle projects scale to zero, so a quiet tenant costs little, but each active one has its own compute. Plan limits apply (Launch 100 projects, Scale 1,000) |
| **Migrations** | Run once | Run once per schema; thousands of schemas strain the catalog and slow migrations | Run once per database, so you need a script that runs them across every tenant database and records each one's version |
| **Noisy neighbours** | One company's heavy queries slow everyone; needs per-company limits | Same as shared: same compute | None at the database: each project has its own compute |
| **Backups and restore** | Point-in-time restore rolls back every company at once; restoring one company means copying its rows out of a restored branch | Per-schema dump is possible, but restore is still for the whole database | Restore one company to any point without touching the others |
| **Compliance and residency** | Hard: all data in one region and one database; an auditor sees everyone's data share a disk | Same as shared | Easy: each project can sit in the region the contract demands, with its own keys, access and deletion |
| **Offboarding** | `delete ... where org_id = $1` across every table, then prove zero rows remain | `drop schema ... cascade` | Delete the project |

Neon's own guide recommends a project per tenant where possible and advises against schema per tenant for SaaS (it adds risk without cutting operating cost, and weakens per-tenant restore). The book's advice is to start every company in shared tables and move one out only for a reason you can write down, such as a contract that requires its data in one country, a size that slows others, or its own backup schedule.

## Decision

1. **Shared schema with RLS for most companies (the `shared` tier).** This is what steps 5 and 6 built: the cheapest, one migration run, and proven by step 6's data matrix test. Noisy neighbours are handled by per-company limits (settings in prompt 5, rate limits in later steps).
2. **A dedicated Neon database for the enterprise tier (the `dedicated` tier).** The large retailer gets its own Neon project (own compute, own region if the contract asks, own point-in-time restore) reached through its own Hyperdrive config. The same numbered migrations run on it, RLS stays on there too (defence in depth: the router is not the only guard), and it uses the same least-privilege `stockroom_app` role.
3. **No schema-per-company tier.** It gives none of the silo's guarantees and has the pool's risks plus harder migrations.

Consequences:

- One **tenant router** is the only code that knows a company's tier. Tools call `forTenant(ctx, ...)` exactly as today and never learn which database they reached.
- A **tenants catalog** (`org_id`, `tier`, Hyperdrive binding name) is read once per request. Tier changes are a data change, not a code change, except that a new dedicated database needs a new Hyperdrive binding in `wrangler.jsonc` and a deploy.
- Migrations get an **`npm run db:migrate:all`** script that runs them on the shared database and every dedicated one, and reports each version.
- Moving a company between tiers is an operation (copy its rows in one transaction, switch the catalog row, delete the old rows and prove zero remain), not a code change. Step 07 documents it but doesn't automate it.

## Where the server touches company data, and how each gets the tenant context

Today the verified `Caller` (`userId`, `orgId`, `orgName`, `role`) is built once per request in `src/index.ts` from the token's `sub` and `org_id`, with membership and role re-read from D1's `member` table (`loadCaller`), and passed to every tool through `createServer(caller)`. No tool takes a company or user ID as input. Step 07 turns this into a `tenant` module with `{ orgId, userId, role, tier, requestId }`.

| Place | What it touches | Tenant context today | Plan for step 07 |
| --- | --- | --- | --- |
| `/mcp` gate (`index.ts`) | Token, D1 `member` | `org_id` claim + `loadCaller` per request | Becomes `resolveTenant()` in `src/tenant/`: adds `tier` from the catalog and a `requestId`; refuses a missing catalog row as a loading error (lesson 19.11) |
| `get_current_user` | D1 user, member, organization | `caller` | Takes the tenant context; unchanged behaviour |
| `list_company_members` | D1 `member` for `caller.orgId` | `caller.orgId` in the query | Tenant context; unchanged |
| `describe_schema` | Neon catalog (table and column names) | `forTenant` | Through the router, so a dedicated company describes its own database |
| `answer_business_question` | Neon business tables | `forTenant` + `org_id = $1` | Through the router |
| `compare_designs` | Neon business tables + `staging.flat_sales` (shared sample data, no company rows) | `forTenant` | Through the router; the dedicated database gets the same staging migration |
| `list_orders` | Neon orders; opaque page cursor | `forTenant`; the cursor holds no company | Through the router; the cursor also records the company and user and is refused if either differs from the token (lesson 18.12) |
| `get_sales_summary` | Neon business tables | `forTenant` | Through the router |
| `create_order` | Neon writes (orders, lines, per-company numbering lock) | `forTenant`; advisory lock keyed by company | Through the router |
| New: company settings (prompt 5) | Neon `company_settings` (RLS) + KV cache | n/a | Read inside `forTenant`; cached under `tenantKey(ctx, "settings")` = `org:<orgId>:settings`, cleared on update |
| New: `invite_member`, `remove_member` (prompt 5) | Better Auth organization tables in D1 | n/a | Admin only, always for `ctx.orgId`; the target user is chosen by email, never by a company ID |
| Resources | None yet | n/a | Any future resource reads go through the router; any URI that names a record is checked against `ctx.orgId` |
| Prompts | None in this server (step 3's prompts stayed with the notes example) | n/a | Any future prompt gets the tenant context the same way as tools |
| KV | No KV namespace in step 06 | n/a | Prompt 5 adds one; every key is built with `tenantKey()`, never by hand |
| Logs | `tool_error` logs `org_id`; auth logs (`cimd_fetch`, `oauth_client_registered`) are before any company exists | partial | Every tool log line carries `org_id`, `user_id` and `request_id` from the tenant context, never tokens, inputs, rows or SQL |
| Later steps | Durable Objects, queue messages, Workflow runs, tasks, events | n/a | `tenantObjectName(ctx)` and the `TenantEnvelope` (`orgId`, `userId`, `requestId`) from prompt 3, re-checked by every handler |

Things that stay outside the tenant context on purpose: the OAuth endpoints and sign-in pages (they run before a company is chosen), and the shared `staging.flat_sales` sample data (no company rows).

## Test results

Filled in by prompt 7.
