import type { Client } from "pg";
import { forTenant } from "../db/tenant";
import type { TenantContext } from "../tenant";
import { effectivePlan, type PaidPlanId, type Plan, type PlanId, type PlanStatus } from "./plans";

/**
 * Step 20: the company's plan and its Stripe records, in Neon (migration
 * 0017). Every query here runs inside forTenant, so row-level security keeps
 * each company to its own rows, and every query also names org_id itself.
 */

type Db = { tenant: Pick<TenantContext, "orgId">; databaseUrl: string };

export type CompanyPlan = {
  plan: PlanId;
  status: PlanStatus;
  /** What the company actually gets now (a cancelled plan is Free). */
  effective: Plan;
  currentPeriodEnd: string | null;
  stripeCustomerId: string | null;
  /** When Stripe created the event behind the last change (epoch ms); 0 for a company that never paid. */
  lastEventAt: number;
};

const FREE: Omit<CompanyPlan, "effective"> = { plan: "free", status: "active", currentPeriodEnd: null, stripeCustomerId: null, lastEventAt: 0 };

type PlanRow = { plan: PlanId; status: PlanStatus; current_period_end: Date | null; stripe_customer_id: string | null; last_event_at: Date };

/** The company's plan. A company with no row has never paid, so it is on Free. */
export async function readCompanyPlan(db: Db): Promise<CompanyPlan> {
  const row = await forTenant(
    db,
    async (client) =>
      (await client.query<PlanRow>(
        "select plan, status, current_period_end, stripe_customer_id, last_event_at from company_plans where org_id = $1",
        [db.tenant.orgId],
      )).rows[0],
    { readOnly: true },
  );
  return row ? toCompanyPlan(row) : { ...FREE, effective: effectivePlan("free", "active") };
}

function toCompanyPlan(row: PlanRow): CompanyPlan {
  return {
    plan: row.plan,
    status: row.status,
    effective: effectivePlan(row.plan, row.status),
    currentPeriodEnd: row.current_period_end?.toISOString() ?? null,
    stripeCustomerId: row.stripe_customer_id,
    lastEventAt: row.last_event_at.getTime(),
  };
}

/** Records a Checkout session the server just created for this company, so the webhook can find the company later. */
export async function recordCheckoutSession(db: Db, session: { sessionId: string; plan: PaidPlanId; createdBy: string }): Promise<void> {
  await forTenant(db, (client) =>
    client.query("insert into billing_checkout_sessions (org_id, session_id, plan, created_by) values ($1, $2, $3, $4)", [
      db.tenant.orgId,
      session.sessionId,
      session.plan,
      session.createdBy,
    ]),
  );
}

// ---------------------------------------------------------------------------
// Applying a Stripe event: once, in order, for the company already looked up.
// ---------------------------------------------------------------------------

/** What an event asks to change, worked out by the webhook from the verified event. */
export type PlanChange =
  | {
      kind: "checkout_completed";
      sessionId: string;
      subscriptionId: string;
      customerId: string;
    }
  | {
      kind: "subscription";
      subscriptionId: string;
      customerId: string;
      plan: PaidPlanId;
      status: PlanStatus;
      currentPeriodEnd: Date | null;
    };

export type ApplyResult = "applied" | "duplicate" | "stale" | "unknown_session" | "subscription_mismatch";

export type StripeEventRef = { id: string; type: string; createdAt: Date };

/**
 * Applies one Stripe event to the company `db.tenant`, in ONE transaction:
 *   1. record the event id; if it is already there, this is a repeat: stop;
 *   2. if Stripe created it before the change we applied last, it is out of
 *      date: keep the record (applied = false) and change nothing;
 *   3. otherwise change the plan.
 * Because the record and the change commit together, a crash between them
 * can't leave a plan changed without its event recorded, or the other way round.
 * Concurrent copies of one event: the second insert waits on the first's
 * unique key and then does nothing.
 */
export function applyStripeEvent(db: Db, event: StripeEventRef, change: PlanChange): Promise<ApplyResult> {
  const orgId = db.tenant.orgId;
  return forTenant(db, async (client) => {
    // One change at a time per company, so "is this event newer?" and the
    // update can't interleave with another event for the same company.
    await client.query("select pg_advisory_xact_lock(hashtext('billing:' || $1))", [orgId]);

    const current = (await client.query<{ last_event_at: Date; stripe_subscription_id: string | null }>(
      "select last_event_at, stripe_subscription_id from company_plans where org_id = $1",
      [orgId],
    )).rows[0];
    const stale = current !== undefined && event.createdAt.getTime() < current.last_event_at.getTime();

    const inserted = await client.query(
      `insert into billing_events (org_id, event_id, type, stripe_created_at, applied)
       values ($1, $2, $3, $4, $5) on conflict (event_id) do nothing`,
      [orgId, event.id, event.type, event.createdAt, !stale],
    );
    if (inserted.rowCount === 0) return "duplicate";
    if (stale) return "stale";

    if (change.kind === "checkout_completed") return applyCheckoutCompleted(client, orgId, event, change);
    return applySubscription(client, orgId, event, change, current?.stripe_subscription_id ?? null);
  });
}

async function applyCheckoutCompleted(
  client: Client,
  orgId: string,
  event: StripeEventRef,
  change: Extract<PlanChange, { kind: "checkout_completed" }>,
): Promise<ApplyResult> {
  // The plan comes from OUR record of the session (what the admin chose when
  // the server created it), never from the session's metadata.
  const session = (await client.query<{ plan: PaidPlanId }>(
    `update billing_checkout_sessions set subscription_id = $3, completed_at = now()
     where org_id = $1 and session_id = $2 and completed_at is null
     returning plan`,
    [orgId, change.sessionId, change.subscriptionId],
  )).rows[0];
  if (!session) return "unknown_session";
  await upsertPlan(client, orgId, {
    plan: session.plan,
    status: "active",
    customerId: change.customerId,
    // A second purchase replaces the subscription on record (the old one is
    // then cancelled in Stripe's portal, and its deletion event no longer matches).
    subscriptionId: change.subscriptionId,
    currentPeriodEnd: null,
    eventAt: event.createdAt,
  });
  return "applied";
}

async function applySubscription(
  client: Client,
  orgId: string,
  event: StripeEventRef,
  change: Extract<PlanChange, { kind: "subscription" }>,
  currentSubscription: string | null,
): Promise<ApplyResult> {
  // Only the subscription this company is paying with may change its plan.
  // An event for an older, replaced subscription (say, its cancellation after
  // an upgrade) is recorded and ignored.
  if (currentSubscription !== null && currentSubscription !== change.subscriptionId) return "subscription_mismatch";
  await upsertPlan(client, orgId, {
    plan: change.status === "canceled" ? "free" : change.plan,
    status: change.status,
    customerId: change.customerId,
    subscriptionId: change.subscriptionId,
    currentPeriodEnd: change.currentPeriodEnd,
    eventAt: event.createdAt,
  });
  return "applied";
}

async function upsertPlan(
  client: Client,
  orgId: string,
  p: { plan: PlanId; status: PlanStatus; customerId: string; subscriptionId: string; currentPeriodEnd: Date | null; eventAt: Date },
): Promise<void> {
  await client.query(
    `insert into company_plans (org_id, plan, status, stripe_customer_id, stripe_subscription_id, current_period_end, last_event_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, now())
     on conflict (org_id) do update set
       plan = excluded.plan, status = excluded.status,
       stripe_customer_id = excluded.stripe_customer_id,
       stripe_subscription_id = excluded.stripe_subscription_id,
       current_period_end = coalesce(excluded.current_period_end, company_plans.current_period_end),
       last_event_at = excluded.last_event_at, updated_at = now()`,
    [orgId, p.plan, p.status, p.customerId, p.subscriptionId, p.currentPeriodEnd, p.eventAt],
  );
}
