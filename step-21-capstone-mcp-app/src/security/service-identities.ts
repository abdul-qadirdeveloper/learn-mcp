/**
 * Step 16 ("Authority at run time" in AGENTS.md, book lesson 20.14): work
 * with no person behind it runs under its own named service identity, with
 * the least it needs to do its job, and every log line it writes says which.
 *
 * Neither identity has special database rights. Each works through the same
 * connector role as every tool (no BYPASSRLS), one company at a time, inside
 * that company's own transaction under row-level security. Anything done FOR
 * a user is still
 * re-checked against that user's current membership and role by the handler
 * that does it.
 */
export type ServiceIdentity = {
  /** What its log lines carry in `by`. */
  id: `service:${string}`;
  /** Everything it may do. Nothing else is written by it. */
  may: readonly string[];
};

// Stockroom Inventory's one service identity, the PO delivery Workflow's
// reminders (NOTES.md extra 2), is added here with the Workflow (prompt 6).
