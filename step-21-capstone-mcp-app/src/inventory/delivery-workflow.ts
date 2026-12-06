import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep, type WorkflowStepConfig } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { z } from "zod";
import { databaseUrlFor } from "../db/router";
import { forTenant } from "../db/tenant";
import { withSpan } from "../observability/spans";
import { DELIVERY_REMINDERS } from "../security/service-identities";
import { isTenantEnvelope, tenantEnvelope, type TenantContext } from "../tenant";
import type { PoStatus } from "./store";

/**
 * NOTES.md extra 2: waiting for a PO's delivery, as a Cloudflare Workflow.
 *
 * mark_po_sent starts one run per PO. A tool call can't wait for days, and
 * every cron trigger on the account is used, so the run waits instead:
 *
 *   plan-wait                is the day after the expected date still ahead?
 *   wait-for-expected-date   if so, step.sleepUntil then
 *   reminder-1 .. reminder-3 if the PO is still sent, record a reminder on it;
 *                            if it was received or cancelled, the run ends
 *   wait-after-reminder-N    step.sleep 2 days between reminders
 *   flag-overdue             after the third, flag the PO overdue
 *
 * A sleeping run uses no CPU. Cloudflare saves each finished step, so a
 * restart replays from the top and skips what is done; step names never
 * change between replays, and every step is safe to run twice (each writes
 * an absolute value, guarded by status = 'sent').
 *
 * WHO THE RUN ACTS AS. The params carry the tenant envelope of the request
 * that marked the PO sent, so every query runs in forTenant for THAT company,
 * under row-level security. But the run acts days later, as its own service
 * identity (DELIVERY_REMINDERS), not as the person: it may change only the
 * reminder fields and the overdue flag of a PO that is still sent. That is
 * why it doesn't re-check the person's role: it never acts with their rights.
 */

export const REMINDER_GAP = "2 days";
export const MAX_REMINDERS = 3;

const DB_STEP: WorkflowStepConfig = {
  retries: { limit: 5, delay: "10 seconds", backoff: "exponential" },
  timeout: "1 minute",
};

export const deliveryParamsSchema = z.object({
  tenant: z.custom<{ orgId: string; userId: string; requestId: string }>(isTenantEnvelope, "Not a tenant envelope."),
  poId: z.number().int().positive(),
  poNumber: z.number().int().positive(),
  expectedAt: z.iso.date(),
});
export type DeliveryParams = z.infer<typeof deliveryParamsSchema>;

export type DeliveryOutcome = { status: "closed" | "overdue"; poNumber: number; reminders: number };

/** One run per PO, so starting it twice (a retried mark_po_sent) finds the same run. */
export function deliveryRunId(orgId: string, poId: number): string {
  return `${orgId}-po-${poId}`;
}

/** The moment reminders start: the start of the day after the expected date, in UTC. */
export function remindersStartAt(expectedAt: string): Date {
  return new Date(Date.parse(`${expectedAt}T00:00:00Z`) + 24 * 60 * 60 * 1000);
}

/**
 * Starts the run for a PO just marked sent. Called by mark_po_sent after the
 * status change is committed. Returns false if it couldn't be started (logged).
 */
export async function startDeliveryRun(
  workflow: Workflow<DeliveryParams>,
  tenant: Pick<TenantContext, "orgId" | "userId" | "requestId">,
  po: { poId: number; poNumber: number; expectedAt: string },
): Promise<boolean> {
  const id = deliveryRunId(tenant.orgId, po.poId);
  try {
    await workflow.create({ id, params: { tenant: tenantEnvelope(tenant), ...po } });
    return true;
  } catch (error) {
    // Already started (a retry of mark_po_sent): that run is the one we want.
    try {
      await workflow.get(id);
      return true;
    } catch {
      console.error(JSON.stringify({ event: "delivery_run_not_started", org_id: tenant.orgId, request_id: tenant.requestId, po_number: po.poNumber, error: error instanceof Error ? error.name : "unknown" }));
      return false;
    }
  }
}

export class DeliveryWorkflow extends WorkflowEntrypoint<Env, unknown> {
  async run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep): Promise<DeliveryOutcome> {
    // Params that don't fit can't name a company we could safely write to.
    const parsed = deliveryParamsSchema.safeParse(event.payload);
    if (!parsed.success) {
      console.error(JSON.stringify({ event: "delivery_params_rejected", instance_id: event.instanceId }));
      throw new NonRetryableError("Malformed delivery params.");
    }
    const p = parsed.data;

    // Only sleep if that moment is still ahead: a run started late (or a PO
    // already past its date) starts reminding at once, since sleeping until a
    // time in the past is an error. Decided inside a step, so a replay makes
    // the same choice.
    const startAt = remindersStartAt(p.expectedAt);
    const ahead = await step.do("plan-wait", () => Promise.resolve(startAt.getTime() > Date.now()));
    if (ahead) await step.sleepUntil("wait-for-expected-date", startAt);
    for (let n = 1; n <= MAX_REMINDERS; n++) {
      const status = await step.do(`reminder-${n}`, DB_STEP, () => traced(`reminder-${n}`, p, () => this.remind(p, n)));
      if (status !== "sent") return { status: "closed", poNumber: p.poNumber, reminders: n - 1 };
      await step.sleep(`wait-after-reminder-${n}`, REMINDER_GAP);
    }
    const status = await step.do("flag-overdue", DB_STEP, () => traced("flag-overdue", p, () => this.flagOverdue(p)));
    return { status: status === "sent" ? "overdue" : "closed", poNumber: p.poNumber, reminders: MAX_REMINDERS };
  }

  /** Records reminder n if the PO is still sent, and returns its status. Safe to repeat. */
  private remind(p: DeliveryParams, n: number): Promise<PoStatus | "missing"> {
    return forTenant({ tenant: p.tenant, databaseUrl: databaseUrlFor(this.env) }, async (db) => {
      const { rows: [po] } = await db.query<{ status: PoStatus }>(
        `update inv_purchase_orders
            set reminders_sent = greatest(reminders_sent, $3),
                last_reminded_at = case when reminders_sent < $3 then now() else last_reminded_at end
          where org_id = $1 and po_id = $2 and status = 'sent'
          returning status`,
        [p.tenant.orgId, p.poId, n],
      );
      if (po) {
        log("delivery_reminder", p, { reminder: n });
        return po.status;
      }
      const { rows: [now] } = await db.query<{ status: PoStatus }>("select status from inv_purchase_orders where org_id = $1 and po_id = $2", [p.tenant.orgId, p.poId]);
      return now?.status ?? "missing";
    });
  }

  /** Flags the PO overdue if it is still sent. Safe to repeat. */
  private flagOverdue(p: DeliveryParams): Promise<PoStatus | "missing"> {
    return forTenant({ tenant: p.tenant, databaseUrl: databaseUrlFor(this.env) }, async (db) => {
      const { rows: [po] } = await db.query<{ status: PoStatus }>(
        "update inv_purchase_orders set overdue = true where org_id = $1 and po_id = $2 and status = 'sent' returning status",
        [p.tenant.orgId, p.poId],
      );
      if (po) log("delivery_overdue", p, {});
      return po?.status ?? "missing";
    });
  }
}

/**
 * One span per Workflow step that touches the database, so a trace shows
 * "workflow delivery reminder-2 > db.transaction" and how long each took.
 * Ids only, like every span (src/observability/spans.ts).
 */
function traced<T>(stepName: string, p: DeliveryParams, work: () => Promise<T>): Promise<T> {
  return withSpan(`workflow delivery ${stepName}`, { "stockroom.by": DELIVERY_REMINDERS.id, "stockroom.org_id": p.tenant.orgId, "stockroom.request_id": p.tenant.requestId, "stockroom.po_number": p.poNumber }, work);
}

/** Who and what, never the PO's contents; `by` says it was the service, not a person. */
function log(event: string, p: DeliveryParams, extra: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, by: DELIVERY_REMINDERS.id, org_id: p.tenant.orgId, started_by: p.tenant.userId, request_id: p.tenant.requestId, po_number: p.poNumber, ...extra }));
}
