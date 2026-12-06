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

/**
 * Stockroom Inventory's one service identity: the PO delivery Workflow
 * (src/inventory/delivery-workflow.ts, NOTES.md extra 2). It acts long after
 * the person who marked the PO sent, so it acts as itself, not as them, and
 * it may change only a PO's reminder fields, never its status, lines or money.
 */
export const DELIVERY_REMINDERS: ServiceIdentity = {
  id: "service:delivery-reminders",
  may: [
    "read one sent PO's status, in that PO's company",
    "record a reminder on it (reminders_sent, last_reminded_at) while it is still sent",
    "flag it overdue after the third reminder, while it is still sent",
  ],
};
