Live MCP server: https://learn-mcp-step-20.aqma.workers.dev/mcp

# Step 20 notes: billing and distribution

## Branch and commits

Branch `claude/project-thread-2vtc6f`, from main at 755b157: prompt 1 (copy) 5add89c, design (`BILLING.md`) 1557c59, the Stripe secrets architecture rule 6115a55, Stripe Checkout and the webhook 58c288b, plan limits and the plan tools 70ad564, the billing attack tests 75b0170, `DISTRIBUTION.md` 577ae3b, and these notes after that.

## What I built

- **Three plans** (`BILLING.md`, `src/billing/plans.ts`): Free ($0: 300 tool calls, 4 report units, 200 imported rows a month), Pro ($29: 10,000 / 40 / 10,000) and Team ($99: 50,000 / 200 / 100,000). The prices live in Stripe (test mode), found by lookup key, so no price id is in the code.
- **The plan in Neon** (migration 0017): `company_plans`, `billing_checkout_sessions` and `billing_events`, all with forced row-level security. The webhook finds a company only through one narrow `SECURITY DEFINER` lookup, from the Checkout session or subscription the server itself recorded. It never trusts the metadata in Stripe's event.
- **Stripe's signed webhook** (`/stripe/webhook`): the only thing that changes a plan. It verifies the signature, applies each event once (keyed by event id), skips an event older than the last change, and serializes changes per company with an advisory lock.
- **Limits on every tool call**: a CompanyUsage Durable Object per company (`org:<orgId>`) counts calls, report units and imported rows atomically, all or nothing. The check runs in `withErrorHandling` after the scope check. A refusal says what was reached, when it resets, and the way out: an upgrade link for an admin, "ask an admin" for a member.
- **`get_my_plan`** (with a plan card widget) shows usage against the limits. **`upgrade_plan`** opens Stripe Checkout outside the chat through URL-mode elicitation, or returns a sealed 24-hour link when the client can't open pages. No card details are ever asked for in the chat.
- **Costly actions confirm first**: a report that uses a quarter or more of the month's report units asks the user to type RUN, and says how many units it uses.
- **Work that runs later re-checks the plan**: a queued import or report stops if a cancellation leaves the month over the plan the company now has.
- **`DISTRIBUTION.md`**: the Claude and ChatGPT directory checklists, listing copy, draft privacy policy and terms, a reviewer account plan, test cases, a screenshot plan, and what is still missing. ChatGPT's guidelines (5.1) don't allow a listed plugin to sell a digital subscription, so the plan is a separate `BILLING_LINKS=off` listing deployment (not built yet).
- **Tests**: 403 pass, with the typecheck and the architecture check. They include the seven billing attack tests in `test/billing/attacks.test.ts` and the cross-tenant suite.

## Deploy

- Migration 0017 applied to the shared Neon Production branch on 5 December 2026. It only adds tables and one function, so steps 04 to 19 are unaffected.
- Production: version 4349032d, deployed 5 December 2026 with `npm run deploy:production -- --secrets-file .dev.vars.production`, then redeployed the same day as version 0c4db394, so the checkout's Thank you page tells you to close the tab and go back to the chat. It uses the shared sign-in database and secret, the shared Neon Production branch through the shared Hyperdrive configs, and step 20's own queues and Workflow.
- Stripe is in test mode only (the code refuses live keys). The webhook endpoint points at `https://learn-mcp-step-20.aqma.workers.dev/stripe/webhook`.
- The 5-minute outbox cron isn't attached, because my Cloudflare Free account is at its limit of 5 cron triggers, the same as step 19.

## Testing in Claude and ChatGPT

<!-- Fill in after the walk-through: what you saw at each step. -->

| Check | Claude | ChatGPT |
| --- | --- | --- |
| `get_my_plan` on Free shows usage and limits |y|y|
| Year-long report asks to type RUN (Free) |y|y|
| A limit is reached: "Plan limit reached" with the reset date and upgrade link |y|y|
| Upgrade: Checkout opens outside the chat (URL elicitation or link) |y|y|
| Test-mode payment with card 4242 4242 4242 4242 |y|y|
| `get_my_plan` after paying shows Pro |y|y|

## Submission checklist

- [x] All code for this step is in `step-20-billing-and-distribution/`
- [x] No secrets are committed (`.dev.vars.example` only, and no Stripe keys)
- [x] The server is deployed and the `/mcp` URL works
- [x] Stripe runs in test mode only, and the webhook verifies signatures
- [x] Billing tests pass (`test/billing/attacks.test.ts`)
- [x] An upgrade from the chat goes through URL-mode elicitation to Stripe Checkout (or the link fallback), and a costly action asks for confirmation first
- [x] DISTRIBUTION.md has the directory checklist and submission materials
- [x] Tenant isolation: plans and usage are per company (one Durable Object and one `company_plans` row per company); the cross-tenant suite passes
- [x] It works in Claude
- [x] It works in ChatGPT
- [x] Screenshots `claude.png` and `chatgpt.png`: a usage limit being reached, and get_my_plan after a test-mode upgrade
- [ ] Reflection (below)
- [ ] Tagged `step-20-done`, pushed, and the form updated

## Reflection

**What I learned:**
I learned how to turn an MCP server into a paid product by putting all plan and usage checks strictly on the server rather than trusting the AI model or UI widgets. I also learned how to keep payment details completely out of the chat by using URL-mode elicitation to send users to [Stripe Checkout](https://docs.stripe.com/payments/checkout), syncing plans safely with [Stripe webhooks](https://docs.stripe.com/webhooks), and preparing the compliance checklists, privacy policies, and platform-specific rules needed to list a server in [Claude's Connectors Directory](https://claude.com/docs/connectors/building/submission) and [ChatGPT's plugin directory](https://developers.openai.com/plugins/deploy/submission).

**What was hard, and how I got past it:**
The trickiest part was making sure billing couldn't be bypassed or broken by edge cases—like race conditions from simultaneous tool calls, duplicate or out-of-order webhooks, and row-level security hiding company records when an unauthenticated webhook arrives. I got past this by metering usage inside a single Durable Object per company ID so calls are counted sequentially, storing processed Stripe event IDs and timestamps for idempotency, and resolving tenants securely through a narrow lookup of the server-recorded Checkout session ID rather than trusting client metadata.

**What I will learn next on my own:**
Next, I want to explore how alternative Merchant-of-Record platforms like Paddle or Lemon Squeezy compare to Stripe for handling global taxes on MCP server subscriptions, and dive deeper into designing pricing tiers around real-world token and compute costs.