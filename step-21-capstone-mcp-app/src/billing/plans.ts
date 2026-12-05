/**
 * Step 20: Stockroom's three plans (BILLING.md section 2). The limits are per
 * company, per calendar month in UTC. The prices live in Stripe (test mode),
 * created by scripts/stripe-setup.mjs and found by their lookup keys, so no
 * Stripe price id is written into the code.
 */

export const PLAN_IDS = ["free", "pro", "team"] as const;
export type PlanId = (typeof PLAN_IDS)[number];
/** The plans a company can buy. Free is what it has without paying. */
export const PAID_PLAN_IDS = ["pro", "team"] as const;
export type PaidPlanId = (typeof PAID_PLAN_IDS)[number];

export type PlanLimits = {
  /** Tool calls a month (every tool except get_my_plan and upgrade_plan). */
  calls: number;
  /** Report units a month: a report covering up to 3 months is 1 unit, a year is 4. */
  reportUnits: number;
  /** Order rows imported with bulk_import_orders a month. */
  importRows: number;
};

export type Plan = {
  id: PlanId;
  name: string;
  /** US dollars a month. */
  priceUsd: number;
  limits: PlanLimits;
  /** The Stripe price's lookup key (paid plans only). */
  lookupKey?: string;
};

export const PLANS: Record<PlanId, Plan> = {
  free: { id: "free", name: "Free", priceUsd: 0, limits: { calls: 300, reportUnits: 4, importRows: 200 } },
  pro: { id: "pro", name: "Pro", priceUsd: 29, limits: { calls: 10_000, reportUnits: 40, importRows: 10_000 }, lookupKey: "stockroom_pro_monthly" },
  team: { id: "team", name: "Team", priceUsd: 99, limits: { calls: 50_000, reportUnits: 200, importRows: 100_000 }, lookupKey: "stockroom_team_monthly" },
};

export function isPaidPlan(value: string): value is PaidPlanId {
  return (PAID_PLAN_IDS as readonly string[]).includes(value);
}

/** Which plan a Stripe price is, from its lookup key; undefined for a price that isn't ours. */
export function planForLookupKey(lookupKey: string | null | undefined): PaidPlanId | undefined {
  return PAID_PLAN_IDS.find((id) => PLANS[id].lookupKey === lookupKey);
}

/** The status we keep, from Stripe's subscription status. */
export type PlanStatus = "active" | "past_due" | "canceled";

/**
 * Stripe has eight subscription statuses; we need three. `incomplete` (the
 * first payment hasn't gone through yet) returns undefined: nothing changes
 * until Stripe says the payment worked or failed.
 */
export function statusFromStripe(status: string): PlanStatus | undefined {
  switch (status) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
    case "paused":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default:
      return undefined;
  }
}

/**
 * The limits a company actually gets. A cancelled subscription is back on
 * Free. A past-due one keeps its plan while Stripe retries the card (Stripe's
 * own dunning decides when to give up and cancel), so one failed payment
 * doesn't stop a team mid-month.
 */
export function effectivePlan(plan: PlanId, status: PlanStatus): Plan {
  return status === "canceled" ? PLANS.free : PLANS[plan];
}
