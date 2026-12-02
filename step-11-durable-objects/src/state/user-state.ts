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

/** One line of a draft: a product's exact catalog name and how many units. */
export type DraftLine = { product: string; quantity: number };

/** The draft order, exactly as stored. */
export type Draft = {
  /** Random, saved with the order (migration 0012), so submitting twice can't create two orders. */
  draftId: string;
  /** The customer's email, once one is chosen. */
  customer: string | null;
  /** YYYY-MM-DD, or null for "the day it is submitted". */
  orderDate: string | null;
  lines: DraftLine[];
  createdAt: number;
  updatedAt: number;
};

/** What add_to_draft asks for. Every field is optional; only what's given changes. */
export type DraftChange = {
  customer?: string;
  orderDate?: string | null;
  /** Sets each product's quantity (replacing any earlier one). Quantity 0 removes the line. */
  lines?: DraftLine[];
};

/** A submit in progress: the draft is locked so a second submit_draft can't save it again. */
type SubmitLock = { token: string; since: number };

/** Why a change was refused: a submit is saving the draft, or it would grow past MAX_DRAFT_LINES. */
export type DraftRefusal = { ok: false; reason: "busy" | "too_large" };

export type BeginSubmit =
  | { ok: true; token: string; draft: Draft }
  | { ok: false; reason: "empty" | "busy" };

/** The answer to "may this user make another write call now?". */
export type WriteSlot =
  | { ok: true; remaining: number }
  | { ok: false; retryAfterSeconds: number; retryAt: string };

/** Step 11: at most WRITE_LIMIT write-tool calls per user in any WRITE_WINDOW_MS. */
export const WRITE_LIMIT = 20;
export const WRITE_WINDOW_MS = 60_000;

export const MAX_DRAFT_LINES = 50;
/** How long a submit may hold the draft before another submit may try again (the Worker may have died). */
const SUBMIT_LOCK_MS = 60_000;

const DRAFT = "draft";
const SUBMIT_LOCK = "submit-lock";
const WRITES = "writes";

export class UserState extends DurableObject<Env> {
  /**
   * The rate limit for write tools: a sliding window that keeps the time of
   * each of the user's last WRITE_LIMIT writes. A call is allowed if fewer than
   * WRITE_LIMIT of them are in the last minute, and is then counted.
   *
   * This is exact because the object runs one call at a time: two parallel
   * calls can't both read "19 so far" and both get through, which a counter
   * in Workers KV (up to a minute stale) or in a Worker's memory (one per copy)
   * could not promise. A sliding window also has no "burst at the minute
   * boundary": 20 calls at 12:00:59 and 20 more at 12:01:00 can't both pass.
   */
  takeWriteSlot(now = Date.now()): WriteSlot {
    const recent = (this.ctx.storage.kv.get<number[]>(WRITES) ?? []).filter((t) => now - t < WRITE_WINDOW_MS);
    if (recent.length >= WRITE_LIMIT) {
      // The oldest write in the window is the next to drop out of it.
      const freeAt = recent[0]! + WRITE_WINDOW_MS;
      this.ctx.storage.kv.put(WRITES, recent);
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((freeAt - now) / 1000)), retryAt: new Date(freeAt).toISOString() };
    }
    recent.push(now);
    this.ctx.storage.kv.put(WRITES, recent);
    return { ok: true, remaining: WRITE_LIMIT - recent.length };
  }

  /** The current draft, or null if there is none. */
  getDraft(): Draft | null {
    return this.ctx.storage.kv.get<Draft>(DRAFT) ?? null;
  }

  /**
   * Changes the draft (creating it if needed) and returns the result.
   * Lines are SET, not added: sending the same change twice gives the same
   * draft, so a retried add_to_draft never doubles a quantity.
   */
  updateDraft(change: DraftChange, now = Date.now()): { ok: true; draft: Draft } | DraftRefusal {
    if (this.lockHeld(now)) return { ok: false, reason: "busy" };
    const draft = this.getDraft() ?? { draftId: crypto.randomUUID(), customer: null, orderDate: null, lines: [], createdAt: now, updatedAt: now };

    if (change.customer !== undefined) draft.customer = change.customer;
    if (change.orderDate !== undefined) draft.orderDate = change.orderDate;
    for (const line of change.lines ?? []) {
      const at = draft.lines.findIndex((l) => l.product.toLowerCase() === line.product.toLowerCase());
      if (line.quantity === 0) {
        if (at >= 0) draft.lines.splice(at, 1);
      } else if (at >= 0) {
        draft.lines[at] = line;
      } else {
        draft.lines.push(line);
      }
    }
    // The tool's schema limits each call; this limits the whole draft, so many
    // small calls can't grow it past what an order may hold.
    if (draft.lines.length > MAX_DRAFT_LINES) return { ok: false, reason: "too_large" };

    draft.updatedAt = now;
    this.ctx.storage.kv.put(DRAFT, draft);
    return { ok: true, draft };
  }

  /** Deletes the draft. Returns whether there was one. */
  clearDraft(now = Date.now()): { ok: true; cleared: boolean } | DraftRefusal {
    if (this.lockHeld(now)) return { ok: false, reason: "busy" };
    return { ok: true, cleared: this.ctx.storage.kv.delete(DRAFT) };
  }

  /**
   * Starts a submit: hands back the draft and locks it, so a second
   * submit_draft (a retry, or the same request from another chat) waits
   * instead of saving it twice. The object runs one call at a time, so two
   * submits can never both get the lock.
   */
  beginSubmit(now = Date.now()): BeginSubmit {
    const draft = this.getDraft();
    if (!draft || draft.lines.length === 0) return { ok: false, reason: "empty" };
    if (this.lockHeld(now)) return { ok: false, reason: "busy" };
    const token = crypto.randomUUID();
    this.ctx.storage.kv.put<SubmitLock>(SUBMIT_LOCK, { token, since: now });
    return { ok: true, token, draft };
  }

  /** The order is saved in Neon: clear the draft. Only the submit holding the lock may. */
  finishSubmit(token: string): void {
    if (this.ctx.storage.kv.get<SubmitLock>(SUBMIT_LOCK)?.token !== token) return;
    this.ctx.storage.kv.delete(DRAFT);
    this.ctx.storage.kv.delete(SUBMIT_LOCK);
  }

  /** Saving failed: unlock the draft and keep it, so the user can fix it and try again. */
  abortSubmit(token: string): void {
    if (this.ctx.storage.kv.get<SubmitLock>(SUBMIT_LOCK)?.token !== token) return;
    this.ctx.storage.kv.delete(SUBMIT_LOCK);
  }

  private lockHeld(now: number): boolean {
    const lock = this.ctx.storage.kv.get<SubmitLock>(SUBMIT_LOCK);
    return lock !== undefined && now - lock.since < SUBMIT_LOCK_MS;
  }
}
