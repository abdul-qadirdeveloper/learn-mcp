Live MCP server: https://learn-mcp-step-16.aqma.workers.dev/mcp

# Step 16 notes: Security hardening

The full threat model, every risk with its fix and the test that proves it, is in [SECURITY.md](SECURITY.md). These notes are the short version, plus what to check by hand.

## Branch and commits

Branch `claude/project-thread-q6imiu`: copied from step 15 (prompts 1 to 3 committed as 6367abf), prompt 4 as a71f758, prompt 5 as 374c569, prompt 6 as 26ed228, prompt 7 (not committed yet).

## Infrastructure

Step 16 shares the resources set up on 3 December 2026 instead of creating its own:

- Hyperdrive `learn-mcp-shared` and `learn-mcp-shared-enterprise` (Neon Production and its enterprise branch).
- D1 `learn-mcp-step-14-auth` for sign-ins, with the shared `BETTER_AUTH_SECRET`.
- Step 15's `CONFIG` KV namespace.

Its own resources:
- the Worker `learn-mcp-step-16`;
- the queues `learn-mcp-step-16-order-imports`, `learn-mcp-step-16-order-imports-dlq` and `learn-mcp-step-16-events` (created on 4 December 2026);
- the Durable Objects and the Workflow, which belong to this Worker;
- its own secret `CONFIRM_STATE_KEY`, which seals confirmations. The production value is different from the local one and is kept in the git-ignored `.dev.vars.production`.

It was deployed on 4 December 2026 with `npm run deploy -- --secrets-file .dev.vars.production`.

## What changed, prompt by prompt

| Prompt | What I did | Where |
| --- | --- | --- |
| 1 to 2 | Threat model: assets, attackers, entry points, 13 ranked risks, and three decisions (shared older steps accepted, no email verification yet, admins only for webhooks) | SECURITY.md sections 1 to 8 |
| 3 | Scopes per tool (`stockroom:read`, `stockroom:write`, `stockroom:admin`), 401 and 403 with `WWW-Authenticate`, the role still checked in the database, no token passthrough, `invite_member` gives the same answer whether or not an account exists | `src/auth/scopes.ts`, `src/index.ts`, `test/security/tokens.test.ts` |
| 4 | Confirmations for `remove_member`, `clear_draft`, `add_policy_document` (when it replaces a document) and `bulk_import_orders`. They use a form elicitation, or a two-call fallback, sealed with HMAC. Each one is bound to the company, user, tool and arguments, expires in 5 minutes and can be used once | `src/security/confirmations.ts`, `test/security/confirmations.test.ts` |
| 5 | Outsider-written text (customer names, CSV values, event payloads) is marked as untrusted data, CSV values are quoted in messages, the background jobs run as named service identities, and inputs have size limits | `src/security/untrusted.ts`, `src/security/service-identities.ts`, `test/security/untrusted.test.ts` |
| 6 | No secret in code, results or logs (errors are logged as a code only). A per-user request limit of 120 a minute (429 with `Retry-After`). An audit log line for every tool call and every refused request. How to rotate each secret | `src/security/audit.ts`, `src/security/redact.ts`, `test/security/secrets-and-audit.test.ts` |
| 7 | Every risk R1 to R13 is mapped to a passing test or accepted with its reason. A new consent-page test covers R12. Deployed | SECURITY.md section 6, `test/security/consent-page.test.ts` |

## Test results

- After prompt 6, the full suite passed 322 of 323 tests. The one failure was a 15-second timeout against dev Neon in `test/reports/workflow.test.ts`, which passed 9 of 9 when run on its own.
- After prompt 7, before the deploy, the suite passed 321 tests, with 5 skipped. Two had timed out against dev Neon (one in `get-import-status`, which failed in its setup, and one in `reports/workflow`), and both files passed 14 of 14 when rerun on their own.
- Smoke test after the deploy: `/mcp` with no token returns 401, and its `WWW-Authenticate` header asks for `stockroom:read stockroom:write`. A fake token returns 401 too. The protected-resource metadata lists all three scopes, and the consent page loads.
- Some tests against dev Neon occasionally time out when the whole suite runs. Rerun the file on its own before treating one as a real failure.

## Manual check in Claude and ChatGPT

For each client, record what happened (the full steps and prompts are in the project thread):

- [ ] Connecting asks for read and write access only; an admin tool (for example `invite_member`) asks for more access, or says why not
- [ ] `remove_member` or `clear_draft` asks me to confirm, and nothing changes if I decline
- [ ] A request with a wrong or missing token is refused (screenshot)
- [ ] The injection test: importing a CSV whose product name carries an instruction imports nothing, and the model doesn't follow the instruction (screenshot)
- [ ] Normal tools still work (list orders, the sales chart)

Screenshots: `claude.png` and `chatgpt.png` in this folder.

## Reflection

(Write these three lines in your own words.)

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
