# CLIENT.md: validating Stockroom Inventory with a client

Step 21, prompt 9. The client is a classmate playing a small business owner. Their answers, their feedback, the acceptance tests in their words and my judgment are filled in by me during and after the sessions; the structure and questions were drafted with Claude.

**Client:** **Rizwana Bano** (classmate) playing **Corner Bean Supplies**, a café supplier of coffee, milk, cups and syrups, with **4** staff. Interview **06 Dec**, demo 06 Dec, acceptance 06 Dec.

## 1. Discovery interview (30 minutes)

Ask, listen, and write their words, not a summary of what I hoped to hear. Ask "can you show me?" or "tell me about the last time" instead of "would you use…?".

| # | Question | Their answer (their words) |
| --- | --- | --- |
| 1 | Walk me through how you know what's in stock today. Where is it written down? | There's a Google Sheet my son set up. Honestly, it's right maybe on Mondays, after Bilal counts the shelves. By Thursday nobody trusts it, so I walk to the back and look. |
| 2 | Tell me about the last time you ran out of something. What happened, and what did it cost you? | Three weeks ago we ran out of 12 oz cups on a Friday. Two cafés had to buy from the cash-and-carry and one of them said they'd look at another supplier. I'd say that cost me a good customer, maybe 400 dollars a month. |
| 3 | Who decides when to reorder, and how do they decide how much? | Me, mostly. When I see a shelf looking empty I message the supplier. How much? Whatever we ordered last time, unless it's December. |
| 4 | How do you place an order with a supplier today (email, phone, WhatsApp, a portal)? | WhatsApp for the roaster, email for PackRight, and the dairy has a portal I keep forgetting the password to. |
| 5 | Who is allowed to spend money on stock? Is there an amount above which someone else must agree? | Bilal can order anything small, cups, napkins. Anything over about a thousand dollars I want to see first. But that's not written anywhere, he just knows. |
| 6 | What happens when a delivery is late? How do you find out, and who chases it? | I find out when a café calls asking where their milk is. Then I scroll WhatsApp to see if I even ordered it. Nobody chases it unless it's urgent. |
| 7 | Have you ever ordered the same thing twice, or received something nobody ordered? | Yes. Last month Bilal and I both ordered vanilla syrup on the same day. We still have twelve bottles in the back. |
| 8 | When a delivery arrives, how is it checked and recorded? | Whoever's there signs the driver's paper. Sometimes someone updates the sheet, usually not. |
| 9 | Which AI apps do you or your staff already use (ChatGPT, Claude, none)? On a phone or a computer? | I use ChatGPT on my phone for emails. Bilal uses it too. The others, no. |
| 10 | How many products and suppliers do you have, roughly? One location or several? | About 60 products, maybe 8 suppliers. One warehouse, just the one. |
| 11 | What tool or spreadsheet have you tried for this, and why did you stop? | We tried an inventory app two years ago. Too many screens, the staff never opened it, and it wanted barcodes on everything. |
| 12 | If this worked perfectly, what would be different at the end of a normal week? | I'd know on Monday morning what to order without walking the shelves, and I'd stop paying twice for things. |
| 13 | What would stop you from using something like this (price, trust, staff, data)? | If the staff have to learn a new app, it won't happen. And I don't want my supplier prices visible to anyone else. |
| 14 | What do you pay today for software or time spent on stock, roughly a month? | Nothing for software. Maybe four or five hours a week of my time and Bilal's on counting and chasing. |

**What I learned (my words, after the interview):**

- **Biggest pain:** not knowing mid-week what's in stock, which leads to stockouts and double orders.
- **Not needed:** barcodes, several locations, accounting sync.
- **Surprise:** the $1,000 approval rule already exists, it's just unwritten.
- **Fit:** good. They already use ChatGPT and refuse a new app.


## 2. One-page proposal

**For:** `Rafiq Ahmed (Corner Bean Supplies) (played by Rizwana Bano)` · **From:** Stockroom, as FDE· **Date:** `06 Dec 2026`

**The problem, in your words:** `By Thursday nobody trusts the sheet, so I walk to the back and look.`.

**What we'll deliver.** Stockroom Inventory, used from the AI app your team already has (Claude or ChatGPT), with no new app to install:

- **Stock at a glance:** ask what's running low and see a stock table, low items first.
- **Recording stock:** sales, adjustments, counts and deliveries by chat, each recorded once even if repeated.
- **Purchase orders:** build an order over a few messages or from a pre-filled reorder form, submit it, approve it within your approval limit (staff up to `$1,000`, a manager above), mark it sent, receive it into stock, cancel if needed. Approvals and cancellations need the person to type the PO number.
- **Late deliveries:** after the expected date, three reminders two days apart, then the PO is flagged overdue.
- **Dashboard:** stock value, low stock, open POs, awaiting approval, overdue.
- **Your data stays yours:** each company sees only its own data; staff and manager roles decide who can do what.
- **Onboarding:** in 5 days. Acceptance tests on 06 Dec.

**Out of scope (not in this proposal):**

- Sending orders or emails to suppliers (you send the PO; the app records that it was sent).
- More than one stockroom location.
- Importing large files, or syncing with accounting or point-of-sale systems.
- Barcode scanning, and a separate mobile app.
- Anything that needs your AI subscription to be paid by us (each user uses their own Claude or ChatGPT).
- Other items they asked for in the interview that we won't do now: `"WhatsApp ordering to the roaster" (the app records the PO, Rafiq still sends it).`

**Timeline:** onboarding in `1 day` after you send your product and supplier list; acceptance tests together on `06 Dec`.

**Price:** see section 3

## 3. Price, with the costs behind it

| | Monthly | Notes |
| --- | --- | --- |
| Cloudflare Workers Paid (whole account) | $5 | Shared by all customer companies; includes 10 million requests ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)) |
| Neon Postgres compute and storage | about $7 to $15 | Usage-based, shared by all companies ([pricing](https://neon.tech/pricing)) |
| Durable Objects and Workflows | $0 at this size | Inside the included allowances |
| AI model | $0 | The client's own Claude or ChatGPT subscription |
| **Infrastructure per company** (at 20 companies) | **under $1** | |
| Support time per company (my estimate) | `$25` | e.g. 1 hour a month at $25/hour |

Starting point (NOTES.md): **$39 per company per month** for up to 10 users, plus **$300 one-time onboarding**.

**My price for this client:** `$39` a month, plus `$150` onboarding.
**Why (my judgment, after the interview):** `they lose about $400 a month from one unhappy café and spend 4 to 5 hours a week counting. A small catalog (60 products) means less onboarding work than the $300 default.`
**What they said when they heard it:** `$39 is less than one lost order. The setup fee I'd want split over two months.`

## 4. Live demo

Follow the three-minute script in NOTES.md, then let them drive. Reset the data first (`npm run db:seed -- --org=<id> --set=a --reset`), or seed their own few products.

| Checked | Before the demo |
| --- | --- |
| [ X ] | Staging (or production) connected in the app they use, signed in as staff in one chat and manager in another |
| [ X ] | Sample data reset; dashboard shows low stock and POs awaiting approval |
| [ X ] | They have their own account, invited as staff, for the hands-on part |

**Notes from the demo (what they did, said and where they got stuck):**

| Moment | What happened | Their words |
| --- | --- | --- |
| "What's running low?" | the stock table appeared. | "Oh, that's my Monday walk." |
| Approve PO-4 as staff | refused. | "Good, that's exactly Bilal's rule." |
| Reorder form | paused at the quantities. | "Can it remember December is busier?" |

**Their feedback, in priority order (theirs):**

1. `seasonal reorder amounts`
2. `a reminder when a delivery is late`
3. `the dashboard on a phone`

**What I'll change, and what I won't (my judgment):** `I'll show that late reminders already exist and confirm the dashboard works on their phone in ChatGPT. Seasonal reorder amounts are not for now: they go in the next proposal.`

## 5. Acceptance tests, in their words

Write each test as they say it ("When I…, I should…"). They try it themselves in the app, and mark it.

| # | Test (their words) | Tried in | Passed or failed | If failed: what happened |
| --- | --- | --- | --- | --- |
|A1 | "When I ask what's running low, I see cups before I run out." | ChatGPT | passed | |
|A2 | "When Bilal orders over $1,000, it stops and waits for me." | ChatGPT | passed | |
|A3 | "When a delivery comes in, the stock goes up once, even if two of us record it." | ChatGPT | passed | |
|A4 | "When I say we sold 3 syrups, the count is right after." | ChatGPT | passed | |
|A5 | "When a delivery is late, I find out before the café calls me." | ChatGPT | Failed | reminders only show when you ask, there's no message to the phone. |

**Result:** `4` of 5 passed. **Next step agreed with the client:** `a 30-day trial, and we look at push reminders for A5.`
