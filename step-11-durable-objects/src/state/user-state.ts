import { DurableObject } from "cloudflare:workers";

/**
 * Step 11: one UserState object per signed-in user in one company, named
 * `org:<orgId>:user:<userId>` (see userStateFor in ./index.ts).
 *
 * Why a Durable Object: the Worker keeps nothing in memory between requests
 * (book lesson 17.4), Workers KV can be up to a minute out of date, and Neon is
 * the wrong place for short-lived drafts and counters. A Durable Object is one
 * named instance with its own storage, and Cloudflare runs every request for
 * that name through that one instance, one at a time. So a draft order built
 * over several tool calls, or a count of this minute's writes, is always exact.
 *
 * Storage is the object's own SQLite database (the `new_sqlite_classes`
 * migration in wrangler.jsonc), used here through its simple key-value API
 * (`ctx.storage.kv`). Nothing in this class is kept only in memory: Cloudflare
 * may evict an idle object at any time, and the next call rebuilds it from storage.
 *
 * This object is NOT a security boundary on its own: it trusts whoever can
 * reach it. Only code that already resolved the tenant context (a verified
 * token plus a membership check on this request) may call userStateFor, so the
 * name, and therefore the object, always belongs to the caller.
 *
 * Tools call it through RPC: plain method calls on the stub, no HTTP.
 */
export class UserState extends DurableObject<Env> {}
