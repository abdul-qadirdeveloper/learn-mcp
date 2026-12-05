import { DurableObject } from "cloudflare:workers";
import { effectivePlan, type PlanId, type PlanLimits, type PlanStatus } from "../billing/plans";

/**
 * Step 20: one CompanyUsage object per company, named `org:<orgId>`
 * (tenantObjectName(ctx, "org")) from the verified company id, never from
 * input. It counts the company's usage this month and keeps a copy of the
 * company's plan, so the check at the start of every tool call is ONE call to
 * ONE object (BILLING.md section 3).
 *
 * Why a Durable Object: it handles one request at a time, and take() reads,
 * compares and writes with no await in between, so twenty calls arriving at
 * once are counted one after another and none can slip past the limit.
 * Workers KV can be a minute stale and a count in Neon can race; neither
 * could promise that.
 *
 * Neon stays the source of truth for the plan. This object's copy is
 * refreshed from Neon by the caller when it is missing or older than
 * PLAN_MAX_AGE_MS, and pushed here by the Stripe webhook right after a change
 * commits. A push older than the copy (by Stripe's event time) is ignored.
 *
 * Storage is the object's own SQLite (ctx.storage.sql). Rows: one per month,
 * so a new month starts at zero by itself, and old months stay for get_my_plan
 * history (pruned after a year).
 */

/** How long the plan copy is trusted before the caller re-reads it from Neon. */
export const PLAN_MAX_AGE_MS = 10 * 60 * 1000;

export type Usage = { calls: number; reportUnits: number; importRows: number };
export type Meter = keyof Usage;
export type PlanCopy = { plan: PlanId; status: PlanStatus; lastEventAt: number };

export type TakeResult =
  /** The copy of the plan is missing or old: read it from Neon, setPlan(), and take() again. */
  | { kind: "needs_plan" }
  | { kind: "ok"; month: string; usage: Usage; limits: PlanLimits; plan: PlanCopy }
  /** Nothing was counted: `meter` would pass its limit. */
  | { kind: "limit"; month: string; meter: Meter; usage: Usage; limits: PlanLimits; plan: PlanCopy };

/** The calendar month in UTC, "2026-12". Limits reset when it changes. */
export function monthOf(now: number): string {
  return new Date(now).toISOString().slice(0, 7);
}

export class CompanyUsage extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      create table if not exists plan (
        id            integer primary key check (id = 1),
        plan          text    not null,
        status        text    not null,
        last_event_at integer not null,
        refreshed_at  integer not null
      );
      create table if not exists usage (
        month        text    primary key,
        calls        integer not null default 0,
        report_units integer not null default 0,
        import_rows  integer not null default 0
      );
    `);
  }

  /**
   * Counts `amount` against this month's limits, all or nothing. If any meter
   * would pass its limit, nothing is counted and the result says which.
   * `now` is passed in only by tests (to cross a month); callers leave it out.
   */
  take(amount: Partial<Usage>, now: number = Date.now()): TakeResult {
    const plan = this.planCopy(now);
    if (!plan) return { kind: "needs_plan" };
    const limits = effectivePlan(plan.plan, plan.status).limits;
    const month = monthOf(now);
    const usage = this.usageOf(month);
    for (const meter of ["calls", "reportUnits", "importRows"] as const) {
      const add = amount[meter] ?? 0;
      if (add < 0 || !Number.isInteger(add)) throw new Error(`take(): ${meter} must be a whole number of 0 or more.`);
      if (add > 0 && usage[meter] + add > limits[meter]) return { kind: "limit", month, meter, usage, limits, plan };
    }
    this.sql.exec(
      `insert into usage (month, calls, report_units, import_rows) values (?, ?, ?, ?)
       on conflict (month) do update set calls = calls + excluded.calls,
         report_units = report_units + excluded.report_units, import_rows = import_rows + excluded.import_rows`,
      month,
      amount.calls ?? 0,
      amount.reportUnits ?? 0,
      amount.importRows ?? 0,
    );
    return { kind: "ok", month, usage: this.usageOf(month), limits, plan };
  }

  /** Gives back what take() counted, when the work it was for didn't happen (say, Stripe or the queue was down). */
  giveBack(amount: Partial<Usage>, month: string): void {
    this.sql.exec(
      `update usage set calls = max(0, calls - ?), report_units = max(0, report_units - ?), import_rows = max(0, import_rows - ?) where month = ?`,
      amount.calls ?? 0,
      amount.reportUnits ?? 0,
      amount.importRows ?? 0,
      month,
    );
  }

  /** This month's usage and the plan, for get_my_plan. needs_plan as in take(). */
  snapshot(now: number = Date.now()): { kind: "needs_plan" } | { kind: "ok"; month: string; usage: Usage; limits: PlanLimits; plan: PlanCopy } {
    const plan = this.planCopy(now);
    if (!plan) return { kind: "needs_plan" };
    const month = monthOf(now);
    return { kind: "ok", month, usage: this.usageOf(month), limits: effectivePlan(plan.plan, plan.status).limits, plan };
  }

  /**
   * Stores the plan copy. `fromNeon` (a fresh read) always replaces it; a push
   * from the webhook replaces it only if it isn't older than what is stored,
   * so two pushes arriving out of order can't leave the older plan in place.
   */
  setPlan(copy: PlanCopy, now: number = Date.now()): void {
    const current = this.sql.exec<{ last_event_at: number }>("select last_event_at from plan where id = 1").toArray()[0];
    if (current && copy.lastEventAt < current.last_event_at) {
      // Older than what we have: only mark the copy fresh again.
      this.sql.exec("update plan set refreshed_at = ? where id = 1", now);
      return;
    }
    this.sql.exec(
      `insert into plan (id, plan, status, last_event_at, refreshed_at) values (1, ?, ?, ?, ?)
       on conflict (id) do update set plan = excluded.plan, status = excluded.status,
         last_event_at = excluded.last_event_at, refreshed_at = excluded.refreshed_at`,
      copy.plan,
      copy.status,
      copy.lastEventAt,
      now,
    );
    // Keep a year of months; older ones are no use to anyone.
    this.sql.exec("delete from usage where month < ?", monthOf(now - 366 * 24 * 3600 * 1000));
  }

  private planCopy(now: number): PlanCopy | null {
    const row = this.sql.exec<{ plan: string; status: string; last_event_at: number; refreshed_at: number }>(
      "select plan, status, last_event_at, refreshed_at from plan where id = 1",
    ).toArray()[0];
    if (!row || now - row.refreshed_at > PLAN_MAX_AGE_MS) return null;
    return { plan: row.plan as PlanId, status: row.status as PlanStatus, lastEventAt: row.last_event_at };
  }

  private usageOf(month: string): Usage {
    const row = this.sql.exec<{ calls: number; report_units: number; import_rows: number }>(
      "select calls, report_units, import_rows from usage where month = ?",
      month,
    ).toArray()[0];
    return { calls: row?.calls ?? 0, reportUnits: row?.report_units ?? 0, importRows: row?.import_rows ?? 0 };
  }
}
