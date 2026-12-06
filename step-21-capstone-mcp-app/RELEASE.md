# RELEASE.md: release checklist for Stockroom Inventory (learn-mcp-step-21)

Step 21, prompt 7. Follow it for every production release. CI does the mechanical parts (`.github/workflows/step-21-ci.yml`); this list is what a person checks around them. Environments and secrets are in DEPLOYMENT.md, the client checks in TEST-PLAN.md and `evals/inventory-prompts.json`, and where to look in production in OBSERVABILITY.md.

## 1. Before the merge

- [ ] **Version.** Bump the server version in `src/server.ts` (the `McpServer` `version`) and in `package.json`: patch (0.21.1) for a fix, minor (0.22.0) for a new tool or field, major for a change that breaks callers.
- [ ] **Changelog.** Add an entry at the top of `CHANGELOG.md`: what changed, for whom, and any action a client must take.
- [ ] **Breaking changes.** None without a transition: keep an old field or tool alongside the new one for a release, marked deprecated in its description.
- [ ] **Database.** A Neon migration only adds (never renames or drops, and never touches a sales table), because the running version and steps 04 to 20 read the same Production branch. Apply it on dev (`npm run db:migrate`) before the merge, and on Production (`npm run db:migrate:production`) before the production deploy.
- [ ] **Bindings.** A new binding goes in the top level (production) **and** in `env.staging`; `npm run deploy:check` shows both lists.
- [ ] **Durable Object migration?** A new `migrations` tag can't be rolled back past (section 4): plan a fix-forward instead.
- [ ] **Security.** A new tool that changes money or can't be undone asks for a typed confirmation; a new source of outsider text is added to `UNTRUSTED_SOURCES`; SECURITY.md's risk table still matches.
- [ ] CI is green on the pull request (architecture check, typecheck, all tests including the cross-tenant suite and `test/evals.test.ts`).

## 2. Staging

- [ ] `deploy-staging` passed (or `npm run deploy:staging -- --secrets-file .dev.vars.staging` by hand): staging runs the merged commit.
- [ ] Run the smoke prompts (E01, E05, E12, E17, E24 in `evals/inventory-prompts.json`) on staging in claude.ai, Claude Desktop and ChatGPT, plus every prompt for what this release touched.
- [ ] Note the current production version id, so a rollback target is ready: `npx wrangler deployments list` (from `step-21-capstone-mcp-app`).

## 3. Production release

**Normal:** approve `deploy-production` in GitHub (**Actions › the run › Review deployments › production › Approve and deploy**), or `npm run deploy:production -- --secrets-file .dev.vars.production` by hand. The new version takes 100% of traffic.

**Gradual (a risky change, no Durable Object migration):**

```powershell
npx wrangler versions upload --message "0.21.1 <what changed>"
```

```powershell
npx wrangler versions deploy <new-version-id>@10% <current-version-id>@90% -y
```

Watch section 5 for 15 minutes, then 50%, then 100%. Both versions must work with the same database and tokens while they share traffic.

## 4. Rollback

When a release breaks something, **roll back first, then fix forward through the pipeline**:

```powershell
npx wrangler rollback <previous-version-id> --message "rollback: <what broke>"
```

- [ ] Check it took: `npx wrangler deployments list` shows the old version at 100%.
- [ ] Rerun the smoke prompts on production.
- [ ] Write what happened in the changelog under the broken version.

What a rollback does **not** undo:
- **Data.** Neon rows (POs, stock movements), D1 rows and Durable Object drafts written by the bad version stay. That is why migrations only add.
- **Delivery runs.** A Workflow run keeps the code version it started with until it finishes; a fix to the Workflow reaches new runs only. Terminate a bad run with `npx wrangler workflows instances terminate learn-mcp-step-21-deliveries <id>` and mark the PO sent again to start a new one.
- **Secrets.** They belong to the Worker, not the version.
- **Durable Object migrations.** Cloudflare refuses a rollback past one. Fix forward.

See [Cloudflare: rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) and [gradual deployments](https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/).

## 5. After the release: what to watch (the first hour)

- [ ] **Errors:** the Worker's Metrics: error rate and 5xx.
- [ ] **Tool failures:** `event = "audit"` and `outcome = "failed"`, grouped by `tool`.
- [ ] **Slow tools:** p95 `duration_ms` per tool, and traces for the slowest requests.
- [ ] **Sign-in:** 401s on `/mcp` and errors on `/api/auth/*`.
- [ ] **Delivery runs:** failed runs of `learn-mcp-step-21-deliveries`, and `delivery_run_not_started` lines.
- [ ] **Tenant isolation:** no `42501` or `new row violates row-level security policy` errors, and no spike of "not found" for POs.

If any of these is clearly worse: section 4, now.

## Practice rollback log

| Date | From version | To version | How I checked | Time it took |
| --- | --- | --- | --- | --- |
| | | | | |
