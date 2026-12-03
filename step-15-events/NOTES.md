Live MCP server: https://learn-mcp-step-15.aqma.workers.dev/mcp (not deployed yet)

# Step 15 notes: Events

## What the server emits

- `order.created`: a new order from `create_order` or `submit_draft` (not one per row of a bulk import). Payload: order number, date, customer **name** (never the email), total in US dollars, number of products.
- `sales.threshold_reached`: the first order that takes a month's sales to the company's monthly target (`monthly_sales_target`, set by an admin with `update_company_settings`; 0 removes it). Sent once per company, month and target. Payload: month, total, target, the order that reached it.
- Both are defined in one place, `src/events/definitions.ts`: one Zod schema per payload gives the type, the runtime check and the JSON Schema that `events/list` sends. Neither event takes arguments: the company always comes from the token.

## How an event travels

1. **Outbox.** The order and its events are written in one transaction (`events` table, migration 0016). A rolled-back order leaves no event. A committed order always has one, even if the Worker stops right after COMMIT.
2. **Queue.** After COMMIT the tool puts a pointer (event ID, name, tenant envelope) on `learn-mcp-step-15-events`. If that send fails, it's logged and the tool still answers. A cron every 5 minutes (`scheduled()`) re-queues anything still unpublished.
3. **Consumer.** It reads the event back from its own company's outbox, asks the company's `CompanyEvents` object for that event's webhook subscribers, re-checks each subscriber's membership right then, skips anyone who already got this event, and POSTs a signed copy to each of the others. Once every subscriber is served (or suspended), it marks the event published.
4. **Poll.** A client calling `events/poll` reads the outbox directly with a cursor (the event's sequence number). Poll needs no subscription.

Duplicates: each event has one `eventId` (a uuid) for life. Webhook retries reuse `webhook-id: msg_<eventId>`, the `CompanyEvents` object remembers what it delivered to each subscription for 7 days, and a poll cursor never returns the same event twice.

## Where subscriptions live, and why

I put them in **one Durable Object per company** (`CompanyEvents`, named `org:<orgId>:company`), not in each user's `UserState` from step 11.

- **Per user (UserState).** Simple, and each user's subscriptions are naturally apart from everyone else's. But both events concern the whole company, so for every event the consumer would first have to list the company's members (from D1) and then call each member's object, even the many who subscribed to nothing.
- **Per company (CompanyEvents).** There is one place to ask "who wants `order.created` in this company?", so fan-out is a single call. The cost is that one object holds every member's subscriptions, so it has to keep them apart itself: each row records its user, only that user can refresh or remove it, a removed member's subscriptions are deleted the next time an event finds them, and there are caps (10 per user, 50 per company).

The "last threshold sent" state is **not** in a Durable Object. It is the `threshold_events` table in Neon, written in the same transaction as the order, because "send once" has to commit or roll back together with the order that triggers it.

## Webhooks: the checks I do myself

- At subscribe time and again before every send: https only, port 443, no user name or password in the URL, no `localhost` or `.local`/`.internal`-style names, and every address the host resolves to (DNS over HTTPS) must be outside the IANA special-purpose ranges (private, loopback, link-local, CGNAT, documentation, multicast, NAT64, 6to4 and so on).
- Redirects are never followed (`redirect: "manual"`), and a 3xx counts as a failure.
- Before the first send to a URL, the receiver must echo a verification challenge.
- Every POST is signed (`webhook-signature: v1,<HMAC-SHA256>`, the Standard Webhooks scheme the spec uses) with the secret the client chose.
- **Known limit:** Workers' `fetch()` resolves the host again by itself, so a host that changes its DNS answer between my check and the connection (DNS rebinding) could slip through. Closing that needs a way to connect to the checked IP, which Workers' fetch doesn't offer.

## Delivery modes and client support

- **Offered:** poll (`events/poll`) and webhook (`events/subscribe`, `events/unsubscribe`).
- **Not offered:** push (`events/stream` answers Unsupported). A stateless Worker would need a Durable Object to hold each open stream, and no client I test with uses push yet.
- **Client support** ([matrix](https://modelcontextprotocol.io/extensions/client-matrix), checked 2026-12-03): Claude (web, Desktop, Code) has an empty Events cell. ChatGPT lists **Webhook** only. The matrix shows no date, and says most implementations follow the draft spec.
- The SDK (`@modelcontextprotocol/server` 2.4.0) has no Events runtime and doesn't check the `Mcp-Name` header for `events/*`, so `src/events/protocol.ts` registers the methods by hand, as step 14 did for Tasks.

## Results

_To fill in after testing in Claude and ChatGPT._

## Reflection

### What I learned

### What was hard, and how I got past it

### What I will learn next on my own
