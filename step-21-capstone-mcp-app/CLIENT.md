# CLIENT.md: validating Stockroom Inventory with a client

Step 21, prompt 9. The client is a classmate playing a small business owner. Their answers, their feedback, the acceptance tests in their words and my judgment are filled in by me during and after the sessions; the structure and questions were drafted with Claude.

**Client (role-played):** `________` (classmate's name) playing `________` (business name), a `________` (what they sell) with `__` staff.
**Dates:** interview `________` · demo `________` · acceptance `________`

## 1. Discovery interview (30 minutes)

Ask, listen, and write their words, not a summary of what I hoped to hear. Ask "can you show me?" or "tell me about the last time" instead of "would you use…?".

| # | Question | Their answer (their words) |
| --- | --- | --- |
| 1 | Walk me through how you know what's in stock today. Where is it written down? | |
| 2 | Tell me about the last time you ran out of something. What happened, and what did it cost you? | |
| 3 | Who decides when to reorder, and how do they decide how much? | |
| 4 | How do you place an order with a supplier today (email, phone, WhatsApp, a portal)? | |
| 5 | Who is allowed to spend money on stock? Is there an amount above which someone else must agree? | |
| 6 | What happens when a delivery is late? How do you find out, and who chases it? | |
| 7 | Have you ever ordered the same thing twice, or received something nobody ordered? | |
| 8 | When a delivery arrives, how is it checked and recorded? | |
| 9 | Which AI apps do you or your staff already use (ChatGPT, Claude, none)? On a phone or a computer? | |
| 10 | How many products and suppliers do you have, roughly? One location or several? | |
| 11 | What tool or spreadsheet have you tried for this, and why did you stop? | |
| 12 | If this worked perfectly, what would be different at the end of a normal week? | |
| 13 | What would stop you from using something like this (price, trust, staff, data)? | |
| 14 | What do you pay today for software or time spent on stock, roughly a month? | |

**What I learned (my words, after the interview):**

- The biggest pain: `________`
- What they do NOT need: `________`
- Surprises (things I assumed wrong): `________`
- Fit with what Inventory does today (good fit / partial / poor), and why: `________`

## 2. One-page proposal

**For:** `________` · **From:** Stockroom (me, as FDE) · **Date:** `________`

**The problem, in your words:** `________` (from the interview).

**What we'll deliver.** Stockroom Inventory, used from the AI app your team already has (Claude or ChatGPT), with no new app to install:

- **Stock at a glance:** ask what's running low and see a stock table, low items first.
- **Recording stock:** sales, adjustments, counts and deliveries by chat, each recorded once even if repeated.
- **Purchase orders:** build an order over a few messages or from a pre-filled reorder form, submit it, approve it within your approval limit (staff up to `$____`, a manager above), mark it sent, receive it into stock, cancel if needed. Approvals and cancellations need the person to type the PO number.
- **Late deliveries:** after the expected date, three reminders two days apart, then the PO is flagged overdue.
- **Dashboard:** stock value, low stock, open POs, awaiting approval, overdue.
- **Your data stays yours:** each company sees only its own data; staff and manager roles decide who can do what.
- **Onboarding:** we load your suppliers, products and opening stock counts.

**Out of scope (not in this proposal):**

- Sending orders or emails to suppliers (you send the PO; the app records that it was sent).
- More than one stockroom location.
- Importing large files, or syncing with accounting or point-of-sale systems.
- Barcode scanning, and a separate mobile app.
- Anything that needs your AI subscription to be paid by us (each user uses their own Claude or ChatGPT).
- Other items they asked for in the interview that we won't do now: `________`

**Timeline:** onboarding in `__` days after you send your product and supplier list; acceptance tests together on `________`.

**Price:** see section 3.

## 3. Price, with the costs behind it

| | Monthly | Notes |
| --- | --- | --- |
| Cloudflare Workers Paid (whole account) | $5 | Shared by all customer companies; includes 10 million requests ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)) |
| Neon Postgres compute and storage | about $7 to $15 | Usage-based, shared by all companies ([pricing](https://neon.tech/pricing)) |
| Durable Objects and Workflows | $0 at this size | Inside the included allowances |
| AI model | $0 | The client's own Claude or ChatGPT subscription |
| **Infrastructure per company** (at 20 companies) | **under $1** | |
| Support time per company (my estimate) | `________` | e.g. 1 hour a month at $____/hour |

Starting point (NOTES.md): **$39 per company per month** for up to 10 users, plus **$300 one-time onboarding**.

**My price for this client:** `$____` a month, plus `$____` onboarding.
**Why (my judgment, after the interview):** `________`
**What they said when they heard it:** `________`

## 4. Live demo

Follow the three-minute script in NOTES.md, then let them drive. Reset the data first (`npm run db:seed -- --org=<id> --set=a --reset`), or seed their own few products.

| Checked | Before the demo |
| --- | --- |
| [ ] | Staging (or production) connected in the app they use, signed in as staff in one chat and manager in another |
| [ ] | Sample data reset; dashboard shows low stock and POs awaiting approval |
| [ ] | They have their own account, invited as staff, for the hands-on part |

**Notes from the demo (what they did, said and where they got stuck):**

| Moment | What happened | Their words |
| --- | --- | --- |
| | | |
| | | |
| | | |

**Their feedback, in priority order (theirs):**

1. `________`
2. `________`
3. `________`

**What I'll change, and what I won't (my judgment):** `________`

## 5. Acceptance tests, in their words

Write each test as they say it ("When I…, I should…"). They try it themselves in the app, and mark it.

| # | Test (their words) | Tried in | Passed or failed | If failed: what happened |
| --- | --- | --- | --- | --- |
| A1 | | | | |
| A2 | | | | |
| A3 | | | | |
| A4 | | | | |
| A5 | | | | |

**Result:** `__` of 5 passed. **Next step agreed with the client:** `________`
