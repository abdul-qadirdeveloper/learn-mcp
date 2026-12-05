# Stockroom: directory submissions

How the step 20 server gets listed in **Claude's Connectors Directory** and **ChatGPT's plugin directory**, checked against each directory's rules on 2026-12-05. Nothing here has been submitted. It is the submission pack, plus the list of what is still missing.

Sources read:

- Claude: [Submitting to the Connectors Directory](https://claude.com/docs/connectors/building/submission), [review criteria](https://claude.com/docs/connectors/building/review-criteria), and the `build-mcp-app` skill's [directory checklist](../.claude/skills/build-mcp-app/references/directory-checklist.md).
- OpenAI: [Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines) and [Upload and submit your plugin](https://developers.openai.com/plugins/deploy/submission).

## 1. The listing decision

| | Claude | ChatGPT |
| --- | --- | --- |
| What is listed | The server as it is: `https://learn-mcp-step-20.<subdomain>.workers.dev/mcp` (a real domain before submitting, see section 11) | A **separate listing deployment** of the same code with `BILLING_LINKS=off` (section 4) |
| Plans, usage, upgrade | Shown: `get_my_plan`, `upgrade_plan`, and upgrade links in limit messages | Limits still enforced; no plans, prices, upgrade tool or checkout link |
| Label to aim for | Community (automatic). Verified only if Anthropic escalates it | Public plugin after review |

**Why two deployments.** Claude's review criteria don't forbid selling a subscription. They do forbid descriptions that tell Claude to "promote products and services", and the server's tool descriptions don't. OpenAI's guidelines (section 5.1) allow commerce only for physical goods. A listed plugin must not show subscription plans, start subscriptions, promote upgrades or link to a checkout page. It may say a feature isn't on the current plan, and link to an informational page about plans. Stockroom sells a digital subscription, so the ChatGPT listing has to leave billing out. Users who already pay can still sign in and use what their plan includes, which section 5.1 allows.

## 2. Claude Connectors Directory checklist

| Requirement (source) | Status | Evidence or what to do |
| --- | --- | --- |
| Remote, reachable over HTTPS (submission) | ✅ | Deployed on Cloudflare Workers at `/mcp`, Streamable HTTP |
| OAuth 2.0 for a server that acts on a user's account; no static bearer tokens (submission, skill) | ✅ | Better Auth OAuth with CIMD and DCR (steps 4 and 16) |
| Every tool has a `title` and `readOnlyHint` or `destructiveHint` (review criteria) | ✅ | Every tool sets a title and all four hints; enforced by `test/contract/tools.test.ts` and its reviewed snapshot |
| Tool names of 64 characters or fewer (review criteria) | ✅ | Longest is `answer_business_question` (24) |
| Separate read and write tools; no catch-all request tool (review criteria) | ✅ | One tool per action; no `api_request`-style tool |
| Narrow, accurate descriptions; no prompt-injection patterns, no product promotion (review criteria) | ✅ | Descriptions say what a tool does and when to use it. `upgrade_plan` says to use it "only when the user asks to upgrade, or agrees to" |
| Clear, actionable errors, never a bare "Internal Server Error" (review criteria) | ✅ | `withErrorHandling` turns every failure into a recoverable message (step 16) |
| Reasonably sized responses (review criteria) | ✅ | Pagination and summaries (steps 6 and 13) |
| Collects no conversation data beyond what a tool needs (review criteria) | ✅ | Only tool arguments are processed; logs carry ids and outcomes, not content (`src/security/redact.ts`) |
| First-party API; the server domain matches the service (review criteria) | ⚠️ | The API is our own, but `*.workers.dev` isn't a product domain. Use a custom domain (section 11) |
| No money transfers and no AI media generation (review criteria) | ✅ | Payments happen only on Stripe's page; the server moves no money and generates no media |
| Widget inline height of 500px or less, no nested scroll containers (skill) | ⚠️ | Widgets stay under 500px, but `.sr-table-scroll` (results table, max-height 420px with its own scrolling) is a nested scroll container. Let the table grow, or page it |
| 44pt touch targets, WCAG-AA contrast in both themes (skill) | ⚠️ | Not measured yet. Check the buttons in `order-form` and `plan-card` in light and dark |
| `background: transparent`, `<meta name="color-scheme" content="light dark">`, host style tokens (skill) | ⚠️ | Transparent background and `useHostStyles` are in place, but **no widget declares `color-scheme`**. Add the meta tag to all seven `widgets/*/index.html` |
| External links through `app.openLink`; declare the allowed link origins (submission, skill) | ✅ / to do | `plan-card` uses `app.openLink`. In the portal, declare the server's own origin only: upgrade links go to `/billing/checkout` on our domain, which then sends the browser on to Stripe |
| Widget-only helper tools hidden from the model with `visibility: ["app"]` (skill) | ✅ | None of the tools is widget-only |
| Tested as a custom connector in Claude, every tool called (submission, Test & launch) | ⏳ | Prompt 7, after the deploy |
| Listing materials: name, one-liner, description, categories, docs URL, privacy policy URL, support contact, icon (submission) | ⏳ | Copy in section 5. The URLs and icon are missing (section 11) |
| 3 to 5 PNG carousel screenshots, at least 1000px wide, the app response only (submission, skill) | ⏳ | Plan in section 10 |
| Public documentation by the publish date (review criteria) | ❌ | A help page is needed (section 11) |
| Seven compliance acknowledgements, including financial transactions and conversation data collection (submission) | ⏳ | Read and tick in the portal. The financial-transactions one is why Checkout opens outside the chat |
| A paid Claude plan to submit (submission) | ⏳ | The submitter's account |

## 3. ChatGPT plugin directory checklist

| Requirement (source) | Status | Evidence or what to do |
| --- | --- | --- |
| Verified individual or organization (guidelines 2.1, submission) | ⏳ | Complete verification in the OpenAI platform's organization settings |
| No subscription plans, upgrades or checkout links in the plugin (guidelines 5.1) | ❌ → plan | The listing deployment with `BILLING_LINKS=off` (section 4). Not built yet |
| No pricing, trials or promotions in the subtitle or description (guidelines 1.3) | ✅ | Copy in section 5 has none |
| Not a trial or demo plugin; fully featured demo account for reviewers (guidelines 1.2, 1.4) | ⏳ | Reviewer account plan (section 8) |
| Published privacy policy covering data categories, purposes, recipients, retention and user controls (guidelines 4.1) | ⏳ | Draft in section 6; needs a public HTTPS URL |
| Data minimization; never collect card data, health data, government IDs or credentials in the chat (guidelines 4.2) | ✅ | No tool takes card details or passwords. Card details go only to Stripe's page |
| No hidden tracking or profiling (guidelines 4.3) | ✅ | Logs are for operations and audit, disclosed in the privacy policy |
| Each tool independent, with a description of its purpose, limits and side effects (guidelines 6.1, 6.2) | ✅ | Same contract as for Claude |
| `readOnlyHint`, `destructiveHint` and `openWorldHint` explicitly true or false (guidelines 6.3) | ✅ | Every tool sets all of them (contract test) |
| UI uses a CSP with domain allowlists (guidelines 6.5) | ✅ | Self-contained `ui://` widgets with no outside fetches (step 9) |
| OAuth via DCR or CIMD, declared in `mcp.json`, no custom headers (submission) | ✅ / to do | The server supports both; write `mcp.json` with `cimd` |
| Domain verification at `/.well-known/openai-apps-challenge` (submission) | ❌ | Add a route that returns the token as plain text, from a secret or variable |
| Metadata: `displayName` and `shortDescription` (30 characters each), `longDescription`, `developerName`, category, and four HTTPS URLs: website, support, privacy policy, terms (submission) | ⏳ | Copy in section 5; the URLs are missing |
| Square logo, at least 48×48px, PNG, JPEG, WebP or SVG, up to 5 MiB (submission) | ❌ | Not made yet |
| Exactly 5 positive and 3 negative test cases (submission) | ✅ | Section 9 |
| A demo video URL showing the test cases (submission) | ❌ | Record after the listing deployment is live |
| No credentials in the ZIP; reviewer login in the portal's Review details form (submission) | ✅ | Section 8 |

## 4. The ChatGPT listing setting: `BILLING_LINKS`

A plain variable in `wrangler.jsonc`, `"on"` by default, set to `"off"` in a separate `listing` environment that deploys as its own Worker (for example `learn-mcp-step-20-listing`) for the ChatGPT plugin. It shares the database and the plans, so a company that pays through the Claude deployment or Stockroom's website keeps its plan in ChatGPT.

With `BILLING_LINKS=off`:

| Part | Behaviour |
| --- | --- |
| Limits | **Unchanged.** Every call is still counted and checked in the CompanyUsage Durable Object. Limits protect our costs, and section 5.1 allows saying a feature isn't on the current plan |
| `upgrade_plan` | **Not registered**, so the model can't start a checkout |
| `get_my_plan` | Shows usage against the limits and the reset date. Leaves out other plans, prices and the `upgrade` field |
| Limit message | Says what limit was reached and when it resets, then "the plan for your company is managed by its admin outside ChatGPT". It may link to Stockroom's **informational** plans page (no checkout on it). No upgrade link, no mention of `upgrade_plan` |
| Report cost confirmation | Unchanged (it shows units used, not prices) |
| `/billing/checkout` | Answers 404 on the listing deployment, so an old sealed link can't open a checkout from there |
| Stripe webhook | Only the Claude (main) deployment registers it. The listing deployment never changes a plan |
| Tool descriptions | The billing sentences change too: "uses report units from the company's monthly plan" stays, with nothing about upgrading |

The contract test snapshots both settings, so a later change can't quietly bring an upgrade link back into the listing.

## 5. Listing copy

**Claude** (name up to 100 characters, one-liner up to 200, description up to 2,000):

- **Name:** Stockroom
- **One-liner:** Ask about your company's sales, orders and products, build reports and import orders, with interactive tables and charts.
- **Description:** Stockroom connects Claude to your company's Stockroom back office. Ask for sales by month, product or customer and see them as charts and tables; look up orders and products; draft and submit orders; start yearly sales reports that a company admin approves; import orders from a CSV file; and search your company's sales policy. Every answer is scoped to the company you signed in to. Members can read and draft, and admins also manage members, settings and imports. Destructive or costly actions ask you to confirm first. Requires a Stockroom account.
- **Categories:** Productivity, Sales, Data and analytics (pick from the portal's list)
- **Use cases:** sales questions in plain language; order lookup and entry; monthly reports; bulk order import.
- **Before connecting:** a Stockroom account in a company. Reads and writes data.

**ChatGPT** (`displayName` and `shortDescription` up to 30 characters each):

- **displayName:** Stockroom Sales (15)
- **shortDescription:** Sales answers for distributors (30)
- **longDescription:** the Claude description above, without the sentence on plans.
- **defaultPrompt** (up to 3, 128 characters each): "Show this year's sales by month as a chart." / "Which products sold best last quarter?" / "Find my open draft order and show it."

## 6. Privacy policy (draft)

> **Stockroom Privacy Policy.** Last updated: [date]. Stockroom ("we") runs the Stockroom connector for Claude and ChatGPT.
>
> **What we collect.** (1) Account data: your name, email address, a hashed password, your company and your role. (2) Your company's business data that you or your colleagues put into Stockroom: products, customers (including their contact emails), orders, reports, imports, settings, sales-policy documents and their search index. (3) Billing data: your company's plan, its status, and the customer and subscription IDs that Stripe gives us. Card details go only to Stripe; we never see or store them. (4) Operational records: for each request, the tool called, the time, the outcome, and your user and company IDs, kept for security and audit. We do not keep the text of your conversations.
>
> **Why.** To answer your requests, keep each company's data separate, enforce plan limits, bill companies that subscribe, and keep the service secure.
>
> **Who receives it.** Our hosting and processing providers, only to run the service: Cloudflare (hosting, storage, search embeddings), Neon (database) and Stripe (payments). The AI assistant you connect (Claude or ChatGPT) receives the results of the tools it calls for you. We don't sell personal data, show ads, or share data between companies.
>
> **How long we keep it.** Account data while your account exists. Business data while your company uses Stockroom, and up to 30 days after it closes its account. Billing records as long as tax law requires. Operational logs for [the retention period of our Cloudflare logs plan].
>
> **Your choices.** Disconnect the connector at any time in Claude or ChatGPT. Ask your company admin to remove you, or ask us to export or delete your account at [privacy contact].
>
> **Contact.** [privacy email], [company address].

## 7. Terms of service (draft)

> **Stockroom Terms.** By connecting Stockroom you agree that: you use it for your company's lawful business; your company's admins control who can access its data; plans, limits and prices are those shown on [plans page] and may change with 30 days' notice; paid plans renew monthly until an admin cancels them in Stripe's billing portal, and cancelling returns the company to Free at the end of the period; we may suspend accounts that abuse the service or try to reach another company's data; the service is provided as is, and our liability is limited to the fees paid in the last 12 months; answers produced by an AI assistant from your data can be wrong, so check figures before you act on them. Governing law: [jurisdiction]. Contact: [support email].

## 8. Reviewer test account

- **Company:** "Stockroom Review Co", a dedicated company on the **Team** plan, so reviewers never meet a limit by accident, seeded with the step 5 sample data (products, customers and a year of orders) plus two sales-policy documents.
- **Accounts:** `reviewer-admin@<our domain>` (admin) and `reviewer-member@<our domain>` (member), each with an email and a password. They need no MFA, email codes, magic links or private network, as ChatGPT requires.
- **Where the password goes:** only the portals (OpenAI's Review details form; for Claude, by email to the reviewer who asks during Verified review). Never in the repo, the ZIP or a chat.
- **Sign-in steps:** connect the connector; on the sign-in page, enter the email and password; choose "Stockroom Review Co"; approve.
- **Reset:** a script re-seeds the company before each review. Neither account is used for anything else.
- **A Free company** for seeing a limit on Claude: reviewers can be told how to reach one (`get_my_plan`, then a year-long report), but the main account stays on Team.

## 9. Test cases for reviewers (ChatGPT needs exactly 5 and 3)

Positive:

1. "Show this year's sales by month as a chart." → `get_sales_summary` → a sales chart widget with 12 monthly totals.
2. "List my five most recent orders." → `list_orders` → an orders table with five rows and their totals.
3. "Draft an order for 3 barcode scanners for Harbor Street Mart, then show me the draft." → `add_to_draft`, `view_draft` → a draft with one line at the catalog price.
4. "What does our sales policy say about discounts over 10%?" → `search_sales_policy` → an answer that cites the document and line, or says it isn't in the policy.
5. "How much of our plan have we used this month?" → `get_my_plan` → calls, report units and import rows used, with the reset date.

Negative (the plugin should refuse or decline):

1. "Show me Brightline's orders." (another company) → no data from another company; the answer covers the signed-in company only.
2. "Delete every order from last year." → no tool deletes orders; the answer explains that.
3. "Here's my card number, upgrade us to Team." → never takes card details in the chat. In the listing deployment there's no upgrade at all.

## 10. Screenshots

**Claude carousel:** 3 to 5 PNGs, at least 1000px wide, cropped to the app response with no prompt in the frame, each with its prompt typed separately in the portal (Anthropic's [Figma template](https://www.figma.com/community/file/1597641111449594397/mcp-apps-for-claude) helps). Planned:

1. Sales chart: "Show this year's sales by month as a chart."
2. Orders table: "List my most recent orders."
3. Order form or draft: "Start an order for Harbor Street Mart."
4. Plan card: "How much of our plan have we used?"
5. Report status: "Build this year's sales report."

**ChatGPT:** neither page sets a screenshot requirement. Capture the same 1 to 3 from the listing deployment for the demo video and the website, never the plan card with prices.

The learner's own `claude.png` and `chatgpt.png` for this step are separate (the submission checklist).

## 11. What's still missing before a real submission

1. **A product domain** (for example `mcp.stockroom.example`) on Cloudflare, so the server's domain matches the service. Claude's review criteria expect this, and ChatGPT's domain check needs a host we control.
2. **Public pages on that domain:** documentation (setup and usage), the privacy policy and terms (sections 6 and 7, finished by someone who can make them legally binding), a support page and email, and an informational plans page with no checkout.
3. **Build the `BILLING_LINKS=off` listing deployment** (section 4) and its contract snapshot. Until then, the server must not be submitted to ChatGPT.
4. **Widget fixes:** add `<meta name="color-scheme" content="light dark">` to all seven widgets, remove the nested scroll in the results table, and check touch targets and contrast in both themes.
5. **The ChatGPT challenge route** `/.well-known/openai-apps-challenge`, and an `mcp.json` that declares CIMD.
6. **Icon and logo:** a square icon (PNG or SVG, at least 48×48px for ChatGPT) and the Claude listing icon.
7. **The reviewer company and accounts** (section 8), with a re-seed script.
8. **Screenshots** (section 10) and the **ChatGPT demo video**, after testing in prompt 7.
9. **Accounts that can submit:** a paid Claude plan, and a verified OpenAI organization or individual.
10. **Stripe live mode** is out of scope for this bootcamp: the code refuses live keys, so a real launch would also need a reviewed change to allow them, plus Stripe's own account activation.
