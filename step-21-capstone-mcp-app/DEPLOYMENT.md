# DEPLOYMENT.md: environments for Stockroom Inventory (learn-mcp-step-21)

Step 21, prompt 7. Three environments, what each one binds, where its secrets live, and how a change moves from a laptop to a client. The shape is step 18's; the bindings are Inventory's, which are far fewer (no KV, queues, cron or Workers AI).

## The three environments

| | dev | staging | production |
| --- | --- | --- | --- |
| Runs where | your laptop (`npm run dev`) and the tests | Cloudflare, Worker `learn-mcp-step-21-staging` | Cloudflare, Worker `learn-mcp-step-21` |
| Wrangler | top level, with `.dev.vars` and `.env` | `env.staging` (`npm run deploy:staging`) | top level (`npm run deploy:production`) |
| URL | `http://localhost:8787` | `https://learn-mcp-step-21-staging.aqma.workers.dev` | `https://learn-mcp-step-21.aqma.workers.dev` |
| Who uses it | you | you, and the evaluation in claude.ai, Claude Desktop and ChatGPT | the client |
| Deployed by | nobody | CI on a merge to `main`, or you by hand | CI after your approval, or you by hand |

Staging has to be a real Worker on a public HTTPS URL, because Claude and ChatGPT can only connect to one. It is where the 25-prompt evaluation runs first.

## What each environment binds

| Binding | dev | staging | production |
| --- | --- | --- | --- |
| Neon (`HYPERDRIVE`) | the shared `dev` branch, direct (`.env`) | the shared `dev` branch, through `learn-mcp-shared-dev` (`fbd5cf2d…`) | the shared `Production` branch, through `learn-mcp-shared` (`a305cd6a…`) |
| D1 sign-in (`DB`) | local D1 (Miniflare) | `learn-mcp-step-14-auth` (shared) | `learn-mcp-step-14-auth` (shared with steps 04 to 20) |
| Durable Objects (`USER_STATE`) | local | `UserState` in the staging Worker | `UserState` in the production Worker |
| Workflow (`DELIVERIES`) | local | `learn-mcp-step-21-staging-deliveries` | `learn-mcp-step-21-deliveries` |

Rules this keeps:

- **No inventory data is shared between staging and production.** Staging reads the Neon `dev` branch and has its own Durable Objects and Workflow. Only sign-in (D1) is shared, as agreed: the same accounts and company ids work on both, but a token works only on the Worker it was issued for (its audience is that Worker's `/mcp` URL).
- **No new Hyperdrive configs, crons or D1 databases** (your limits for this step): staging reuses the existing shared dev config, production the shared Production one.
- **Hyperdrive caching stays off** in both configs, for the row-level security reason in `wrangler.jsonc`.
- **Migrations only add.** Migration 0018 adds the `inv_` tables, view, policies and grants, and never changes a sales table, so deployed steps 04 to 20 keep working on the same Production branch. Neon migrations are applied by hand, never by CI: `npm run db:migrate` (dev) first, then `npm run db:migrate:production` once you have checked it.
- **Wrangler doesn't inherit bindings into a named environment,** so every binding is written out again under `env.staging`. A missing one fails the deploy instead of pointing staging at production.

## Secrets per environment

Never in `wrangler.jsonc` and never committed. `secrets.required` lists the names only.

| Secret | dev (`.dev.vars`) | staging (`.dev.vars.staging`) | production (`.dev.vars.production`) |
| --- | --- | --- | --- |
| `BETTER_AUTH_SECRET` | local random | step 14's shared value (it encrypts the shared D1's signing key) | step 14's shared value |
| `CONFIRM_STATE_KEY` | local random | its own random value | its own random value |

Upload with `npm run deploy:staging -- --secrets-file .dev.vars.staging` and `npm run deploy:production -- --secrets-file .dev.vars.production`. `npm run deploy` is staging, so a habit from earlier steps never releases to the client by accident. `npm run deploy:check` dry-runs both builds and lists each one's bindings. A secrets file holds only these two keys, because `--secrets-file` uploads every key in it.

CI secrets (your fork's GitHub settings, never in the repo): `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit only) and `CLOUDFLARE_ACCOUNT_ID`. There is no eval secret: the Anthropic API key is off for this bootcamp, so the evaluation is the manual 25-prompt run in `evals/inventory-prompts.md`.

## How a change reaches production

1. Push a branch: CI (`.github/workflows/step-21-ci.yml`) runs the architecture check, the typecheck and every test against a throwaway Postgres.
2. Merge to `main`: CI runs them again, then deploys **staging**.
3. Run the evaluation, or at least its smoke prompts (E01, E05, E12, E17, E24 in `evals/inventory-prompts.json`), on staging in Claude and ChatGPT.
4. Approve the **production** job in GitHub (a protected environment with you as the required reviewer). CI deploys a new version of `learn-mcp-step-21`, with the short commit hash as its message.
5. Watch the logs and traces (OBSERVABILITY.md). If something breaks, roll back (RELEASE.md).

Until CI has its Cloudflare secrets, steps 2 and 4 are done by hand with the same `npm run` scripts.
