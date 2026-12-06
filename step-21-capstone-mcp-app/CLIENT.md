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

<details>
<summary><b>Example answers (a made-up café supplier, for practice only: delete this block once the real interview is in the table above)</b></summary>

These show the kind of answer worth writing down: specific, in the speaker's words, about something that really happened. They are invented. They are not evidence and must not be graded as the client's answers.

*"Rafiq, owner of Corner Bean Supplies, sells coffee, milk, cups and syrups to 30 cafés, 4 staff."*

| # | Example answer |
| --- | --- |
| 1 | "There's a Google Sheet my son set up. Honestly, it's right maybe on Mondays, after Bilal counts the shelves. By Thursday nobody trusts it, so I walk to the back and look." |
| 2 | "Three weeks ago we ran out of 12 oz cups on a Friday. Two cafés had to buy from the cash-and-carry and one of them said they'd look at another supplier. I'd say that cost me a good customer, maybe 400 dollars a month." |
| 3 | "Me, mostly. When I see a shelf looking empty I message the supplier. How much? Whatever we ordered last time, unless it's December." |
| 4 | "WhatsApp for the roaster, email for PackRight, and the dairy has a portal I keep forgetting the password to." |
| 5 | "Bilal can order anything small, cups, napkins. Anything over about a thousand dollars I want to see first. But that's not written anywhere, he just knows." |
| 6 | "I find out when a café calls asking where their milk is. Then I scroll WhatsApp to see if I even ordered it. Nobody chases it unless it's urgent." |
| 7 | "Yes. Last month Bilal and I both ordered vanilla syrup on the same day. We still have twelve bottles in the back." |
| 8 | "Whoever's there signs the driver's paper. Sometimes someone updates the sheet, usually not." |
| 9 | "I use ChatGPT on my phone for emails. Bilal uses it too. The others, no." |
| 10 | "About 60 products, maybe 8 suppliers. One warehouse, just the one." |
| 11 | "We tried an inventory app two years ago. Too many screens, the staff never opened it, and it wanted barcodes on everything." |
| 12 | "I'd know on Monday morning what to order without walking the shelves, and I'd stop paying twice for things." |
| 13 | "If the staff have to learn a new app, it won't happen. And I don't want my supplier prices visible to anyone else." |
| 14 | "Nothing for software. Maybe four or five hours a week of my time and Bilal's on counting and chasing." |

**Example of "What I learned":** the biggest pain is not knowing what's in stock mid-week, which leads to stockouts and double orders. They don't need barcodes or several locations. The surprise was that the approval rule already exists, just unwritten. Fit: good, because they already use ChatGPT and want no new app.

</details>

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
