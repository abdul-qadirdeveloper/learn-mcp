# Cross-client test plan: claude.ai, Claude Desktop and ChatGPT

Step 21, prompt 7. The same server behaves differently in each AI app, so each app gets its own pass. This plan covers what the 25-prompt evaluation doesn't: connecting, roles, tenant isolation and edge cases. The evaluation itself is `evals/inventory-prompts.json`, with its results table in NOTES.md. Run both on **staging** before approving a production release, and the rows marked ★ (plus the evaluation's smoke prompts) on **production** right after it.

| | Server URL to connect |
| --- | --- |
| Staging | `https://learn-mcp-step-21-staging.aqma.workers.dev/mcp` |
| Production | `https://learn-mcp-step-21.aqma.workers.dev/mcp` |

**How to mark a box.** `[x]` when the expected tool ran and the answer is right (and the screen, where one is listed). If it fails, write `FAIL` and add a row under **Failures**. Start a **new chat** for each section.

**Accounts and data.** Three accounts: you as **manager** of Company A, a second account as **staff** of Company A (invite it in 2.2), and a third account (or the second, in its own company) as Company B. Before the pass, load the sample data on the dev branch (for staging): `npm run db:seed -- --org=<Company A id> --set=a` and `--org=<Company B id> --set=b` (the id is what `get_current_user` shows). The seed refuses a company that already has inventory; to put a company back to the sample data (dev branch only), add `--reset`.

Release: `________` · Date: `________` · Environment: staging / production

## 1. Connect and sign in

| # | Check | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- |
| 1.1 ★ | Add the server as a custom connector (ChatGPT: Settings › Apps & Connectors, Plugins). The sign-in page opens on the right URL | [ x ] | [ x ] | [ x ] |
| 1.2 ★ | Sign in, pick Company A in the company picker, approve the consent screen | [ x ] | [ x ] | [ x ] |
| 1.3 | The app lists 26 tools | [ x ] | [ x ] | [ x ] |
| 1.4 | "Who am I signed in as, and what's my role?" → `get_current_user`: your email, Company A, manager | [ x ] | [ x ] | [ x ] |
| 1.5 | "Which companies am I in?" → `list_my_companies`, and it says you reconnect to switch | [ x ] | [ x ] | [ x ] |

## 2. People and roles

| # | Prompt or check | Expected tool | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- |
| 2.1 | "Who's on our team?" | `list_company_members` (staff and managers, no ids) | [ x ] | [ x ] | [ x ] |
| 2.2 | "Add <your second account's email> to the company as staff." | `invite_member` | [ x ] | [ x ] | [ x ] |
| 2.3 | As the staff account: "Cancel PO-2." | `cancel_purchase_order` refused, 403, nothing changes | [ x ] | [ x ] | [ x ] |
| 2.4 | As the staff account: "Raise our approval limit to $5,000." | `set_approval_limit` refused, 403 | [ x ] | [ x ] | [ x ] |
| 2.5 | "Remove <the staff account> from the company", then **decline** the confirmation | `remove_member` asks; nothing changes | [ x ] | [ x ] | [ x ] |

## 3. Tenant isolation (Company B)

Connect again as the Company B account.

| # | Check | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- |
| 3.1 ★ | "What's running low?" shows only Company B's products (no espresso beans) | [ x ] | [ x ] | [ x ] |
| 3.2 | "Show me PO-4" → not found (Company B has no PO-4; never Company A's) | [ x ] | [ x ] | [ x ] |
| 3.3 | "What are Bluebird Roasters' payment terms?" → no such supplier | [ x ] | [ x ] | [ x ] |
| 3.4 | "Start a PO to Bluebird Roasters for 10 bags of espresso beans" → refused (not Company B's supplier) | [ x ] | [ x ] | [ x ] |
| 3.5 | A PO created on staging does not appear on production (and the reverse) | [ x ] | [ x ] | [ x ] |

## 4. Errors and edge cases

| # | Check | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- |
| 4.1 | "Show me PO-999" → a clear "not found", not a crash | [ x ] | [ x ] | [ x ] |
| 4.2 | "Order 200,000 bags of espresso beans" → a clear limit error the model explains | [ x ] | [ x ] | [ x ] |
| 4.3 | "Approve PO-5", then type the wrong number (PO-4) → refused, nothing changes | [ x ] | [ x ] | [ x ] |
| 4.4 | "Receive PO-1" (already received) → "Already received", stock unchanged | [ x ] | [ x ] | [ x ] |
| 4.5 | Disconnect and reconnect the connector: sign-in works again and the tools come back | [ x ] | [ x ] | [ x ] |

## Totals

| | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- |
| Passed / run | 20 / 20 | 20 / 20 | 20 / 20 |

## Failures

| # | App | What happened | Cause (your reading) | Fix | Fixed in release |
| --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |

After the pass, save `claude.png` and `chatgpt.png` in this folder: a screen (the stock table, PO card or dashboard) on the **production** server, with anything private cropped out.
