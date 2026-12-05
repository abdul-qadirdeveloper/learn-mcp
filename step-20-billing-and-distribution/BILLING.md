# BILLING.md: plans, usage limits and payment for learn-mcp-step-20

Step 20, prompt 2: the design, written before any code. It follows book lesson 17.9 (the plan check goes on the server, on every call, after the key check, and payment happens on the payment provider's page, never in the chat) and lesson 20.15's "Where does the check of who has paid go?" (a widget's calls take the same path as the model's, so they get the same check, and a widget shows the limit message and link, never a checkout).

## 1. What a call costs us

Stockroom pays for every tool call. These are the list prices on 2026-12-05 for the paid plans a real client would run on (Workers Paid and Neon Launch); during the bootcamp everything runs on free plans, where going over a limit fails instead of billing.

| What | Paid list price | One tool call uses about | Cost per 1,000 calls |
| --- | --- | --- | --- |
| Worker request + CPU | $0.30 per 1M requests, $0.02 per 1M CPU ms (10M requests and 30M ms included in the $5 base) | 1 request, 10 to 30 ms CPU | $0.001 |
| Durable Objects | $0.15 per 1M requests, rows written $1.00 per 1M | 2 requests (usage check, write limit), 1 row written | $0.001 |
| Neon compute | $0.106 per CU-hour (scales to zero after 5 minutes idle) | keeps 0.25 CU awake; a busy company keeps it awake about an hour a day | about $0.03 per active hour; under $1 a month per company |
| Workers AI (bge-m3) | $0.012 per 1M input tokens, 10,000 neurons a day free | search tools only, about 50 tokens a query | negligible |
| Sales report (Workflow) | $0.80 per 100,000 steps beyond 500,000 | about 6 steps and a few seconds of Neon | under $0.001 a report, but it holds Neon awake |
| Bulk import (Queues) | $0.40 per 1M operations | 3 operations per 50 rows | $0.02 per 1,000 rows plus Neon writes |

So a plain call costs a fraction of a cent, and the cost that grows with a customer is **Neon kept awake** by many calls, long reports and big imports. The fixed floor is the Workers Paid base ($5 a month for the account) and Neon storage ($0.35 per GB-month). These are estimates from list prices; from step 17's logs (one `audit` line per call, with duration) we can measure the real numbers per company once there is traffic, and adjust the limits.

## 2. The three plans

Limits are per **company** (the tenant), per **calendar month in UTC**, and reset on the 1st.

| | Free | Pro | Team |
| --- | --- | --- | --- |
| Price (Stripe test mode) | $0 | $29 a month | $99 a month |
| Tool calls a month | 300 | 10,000 | 50,000 |
| Report units a month (a report covering up to 3 months = 1 unit, a year = 4) | 4 | 40 | 200 |
| Imported order rows a month | 200 | 10,000 | 100,000 |
| Who it is for | trying Stockroom with one person | a small distributor's sales team | a larger team that imports and reports daily |

Why these numbers:

- **Free** has to cost close to nothing: 300 calls is about a week of real use by one person and keeps Neon awake for minutes, not hours. It is enough to try the dashboard, one import and one year-long report (or four quarterly ones).
- **Pro** at 10,000 calls costs us about $10 at a generous estimate (Neon awake an hour a day, plus the Worker and DO share), so $29 leaves margin for support and the fixed base.
- **Team** is five times Pro for about 3.4 times the price, because the per-call cost falls as usage grows (Neon is already awake). Its worst case is still under $35 of infrastructure.
- **Reports and imports have their own limits**, because they are the calls that hold Neon awake. A report's weight grows with its period (`ceil(months / 3)`), so a year-long report uses 4 units.
- **Calls that never count:** `get_my_plan` and `upgrade_plan` (a company over its limit must still see its usage and get out of it), and resource and skill reads. Everything else counts, read or write, widget or model, because a widget's call is the same tool call.

## 3. Where the plan and usage live

| What | Where | Why |
| --- | --- | --- |
| The company's plan (source of truth) | Neon, new table `company_plans` (`org_id`, `plan`, `status`, `stripe_customer_id`, `stripe_subscription_id`, `current_period_end`, `last_event_at`), forced row-level security like every business table | Business records belong in Neon; Stripe's webhook writes here |
| Checkout sessions we created | Neon, `billing_checkout_sessions` (`session_id`, `org_id`, `plan`, `created_by`, `created_at`), forced row-level security | The webhook finds the company from this record, never from Stripe metadata |
| Stripe events already applied | Neon, `billing_events` (`event_id` primary key, `org_id`, `type`, `created_at`), forced row-level security | Each event is applied once: the insert and the plan change are one transaction |
| The narrow lookup for the webhook | Neon, a `SECURITY DEFINER` function `billing_org_for_stripe(session_id, subscription_id)` that returns only the `org_id` | The webhook has no signed-in user, so row-level security hides every row. This function returns one company id and nothing else; then the code sets that company with `forTenant` (step 6) and does everything else under row-level security |
| Monthly usage counters and a copy of the plan | A new Durable Object class `CompanyUsage`, one per company, named `org:<orgId>` by a new helper in `src/tenant/names.ts` | Strongly consistent and single-threaded: twenty calls at once are counted one at a time, so none can slip past the limit (KV could be stale; a Neon count could race) |

The migration (`0017_billing.sql`) only adds tables and a function, so it stays backward compatible with steps 04 to 19, which read the same Production branch. A company with no `company_plans` row is on Free.

`CompanyUsage` keeps a copy of the plan so the check is one Durable Object call, not a Neon query on every call. Neon stays the source of truth: the webhook commits the change in Neon first, then pushes it to the object; if the object has no plan yet (or its copy is more than 10 minutes old), the Worker reads Neon and refreshes it. If the push fails, the refresh fixes it within 10 minutes, and the row in Neon is right all along.

## 4. The check on every tool call

All 30 tools already go through `withErrorHandling` (`src/tools/errors.ts`). The plan check goes there, in `runTool`, after the scope check (the "key check") and before the step 11 write limit, so no tool can skip it:

1. Scope check (step 16), unchanged.
2. **Plan check (new):** `CompanyUsage.take({ month, calls: 1, reportUnits, importRows })` in one Durable Object call. It refreshes the plan if needed, refuses if any counter would pass the plan's limit, and otherwise adds the call. A refused call is not counted and changes nothing.
3. Write limit (step 11), unchanged.
4. The tool.

Reports reserve their units in step 2 (the period is in the arguments). An import reserves its rows inside the tool, after the CSV is parsed, with a second `take` before anything is queued. If the object can't be reached, the call is refused (fail closed), as the write limit already does.

When a limit is reached, the tool returns a normal tool error (not an HTTP error), so the model can pass it on, as lesson 17.9 recommends:

> Plan limit reached: Acme Supplies is on the Free plan, which includes 300 tool calls a month, and all 300 are used. get_sales_summary was not run. The limit resets on 1 January 2027 (UTC). An admin can upgrade at https://learn-mcp-step-20.aqma.workers.dev/billing, or ask me to upgrade the plan. get_my_plan still works.

`get_my_plan` returns the plan, each counter with its limit, the reset date and the upgrade link, with a small **plan widget** (on the step 19 widget library) that shows the same thing and opens the link outside the chat. The widget has no checkout, no card field and no buy button that charges anything.

## 5. Payment outside the chat

```
user: "upgrade us to Pro"
  └─ upgrade_plan (admins only)            Worker: creates a Stripe Checkout session for THIS company,
       │                                   records session_id -> org_id in Neon
       ├─ client supports URL elicitation → input_required, URL mode, Stripe's Checkout page
       └─ client doesn't                  → a plain message with the same link
  user pays on checkout.stripe.com (test card 4242 4242 4242 4242)
  Stripe ──POST /stripe/webhook──> Worker:  verify the signature
                                            → billing_org_for_stripe(session) → org_id
                                            → forTenant(org_id): insert event id (once),
                                              skip if older than last_event_at, update company_plans
                                            → push the plan to CompanyUsage
  get_my_plan now shows Pro. The plan changes ONLY here, never because a tool call said so.
```

- **Who can buy:** only the company's admins (the company's creator is its admin in this server). A member gets a Forbidden message telling them to ask an admin.
- **The fallback link** `/billing` is a page on this Worker. It needs the user signed in (the same Better Auth session as the sign-in pages); an admin picks a plan and is sent to Stripe Checkout, created on the server exactly like `upgrade_plan` does. A member sees the plans and "ask an admin".
- **Changing or cancelling** a paid plan goes through Stripe's customer portal, linked from `/billing`, also outside the chat.
- **Events handled:** `checkout.session.completed` (links the subscription and customer to the company, sets the plan), `customer.subscription.updated` (plan change, `past_due`, cancel at period end), `customer.subscription.deleted` (back to Free). Every event is checked for its signature, applied once by its event id, and ignored if it is older than `last_event_at`.
- **Prices** are created once in test mode by `scripts/stripe-setup.mjs` with lookup keys (`stockroom_pro_monthly`, `stockroom_team_monthly`), so no price id is hard-coded. The secret key and the webhook signing secret are Wrangler secrets (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`), read in one file, and the server refuses to start billing with a key that starts with `sk_live_`.
- **Architecture rule 4** (each secret read in one place) gets the two new secrets in its own commit, before the code that reads them.

## 6. Asking before a cost

- **A large report:** before `generate_sales_report` or `start_sales_report` uses a quarter or more of the month's report units (any report on Free, where a year-long report uses all 4), the server returns `input_required` with a **form-mode** elicitation: "This report covers 12 months (2025-12-01 to 2026-11-30) and uses 4 of Acme Supplies's 4 report units this month (0 used so far, 0 left after it). To confirm, type the word RUN below." It uses step 16's sealed `requestState` (bound to company, user, tool, arguments and expiry), with the plain two-call fallback for clients without elicitation.
- **Paying:** always **URL mode** to Stripe Checkout, never a form, so card details never pass through the chat.

## 7. Work that runs later

A report or an import queued before a cancellation must not finish on a plan the company no longer has. The report Workflow and the import consumer already re-check the user's membership and role before each consequential step (steps 12 to 16). They also re-check the company's plan there (`planChangedReason` in `src/billing/usage.ts`): it reads the plan from Neon, refreshes the company's CompanyUsage copy, and if this month's use of the meter the work counts against (report units or imported rows) is now over the plan the company has, the run stops. It records "Stopped: the company's plan changed to Free while this report waited ..." and changes nothing more. A company that cancels but is still within Free's limits keeps its queued work, because Free would have allowed it anyway. Tested in `test/billing/attacks.test.ts`.

## 8. ChatGPT

A ChatGPT plugin listed in the directory may not show plans, promote upgrades or link to checkout (OpenAI's guidelines, section 5.1). Prompt 6 adds a setting (`BILLING_LINKS=off`) for a ChatGPT listing that keeps every limit but drops the upgrade link and `upgrade_plan` from the answers. For this step's own testing in ChatGPT as a custom connector, it stays on.

## What this does not cover

Taxes and invoices (Stripe Tax and Stripe's own invoices would handle them), seat-based pricing, proration rules beyond Stripe's defaults, and the real cost per company, which needs a month of logs.
