import { env } from "cloudflare:workers";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { databaseUrlFor } from "../db/router";
import { errorCode } from "../security/redact";
import type { CompanyUsage, Meter, PlanCopy, TakeResult, Usage } from "../state/company-usage";
import { tenantObjectName, type TenantContext } from "../tenant";
import { upgradeLinkFor } from "./checkout";
import { PLANS, type PaidPlanId, type PlanId } from "./plans";
import { readCompanyPlan } from "./store";

/**
 * Step 20: the plan and usage check, as the Worker sees it (BILLING.md
 * section 4). The counting itself happens in the company's CompanyUsage
 * Durable Object (src/state/company-usage.ts); this file finds the object,
 * keeps its copy of the plan fresh from Neon, and turns a refusal into a
 * message the model can act on.
 */

/** Tools that never count and are never refused: a company over its limit must still see its plan and get out of it. */
export const PLAN_EXEMPT_TOOLS = new Set(["get_my_plan", "upgrade_plan"]);

type Who = Pick<TenantContext, "orgId" | "orgName" | "userId" | "role" | "databaseBinding">;

/** The company's CompanyUsage object, named from the verified company id only. */
export function companyUsageFor(tenant: Pick<TenantContext, "orgId">, namespace: DurableObjectNamespace<CompanyUsage> = env.COMPANY_USAGE): DurableObjectStub<CompanyUsage> {
  return namespace.getByName(tenantObjectName(tenant, "org"));
}

/** The plan copy for the Durable Object, read from Neon (the source of truth). */
async function planFromNeon(tenant: Pick<TenantContext, "orgId" | "databaseBinding">): Promise<PlanCopy> {
  const current = await readCompanyPlan({ tenant, databaseUrl: databaseUrlFor(env, tenant) });
  return { plan: current.plan, status: current.status, lastEventAt: current.lastEventAt };
}

type Settled = Exclude<TakeResult, { kind: "needs_plan" }>;

/** Counts `amount` for the company, refreshing the plan copy from Neon first if the object asks for it. */
export async function takeUsage(tenant: Pick<TenantContext, "orgId" | "databaseBinding">, amount: Partial<Usage>): Promise<Settled> {
  const usage = companyUsageFor(tenant);
  const first = await usage.take(amount);
  if (first.kind !== "needs_plan") return first;
  await usage.setPlan(await planFromNeon(tenant));
  const second = await usage.take(amount);
  if (second.kind === "needs_plan") throw new Error("CompanyUsage still has no plan after a refresh.");
  return second;
}

/** Gives back units counted for work that then didn't happen. */
export async function giveBackUsage(tenant: Pick<TenantContext, "orgId">, amount: Partial<Usage>, month: string): Promise<void> {
  await companyUsageFor(tenant).giveBack(amount, month);
}

/** This month's usage and the plan, for get_my_plan. */
export async function usageSnapshot(tenant: Pick<TenantContext, "orgId" | "databaseBinding">) {
  const usage = companyUsageFor(tenant);
  const first = await usage.snapshot();
  if (first.kind === "ok") return first;
  await usage.setPlan(await planFromNeon(tenant));
  const second = await usage.snapshot();
  if (second.kind !== "ok") throw new Error("CompanyUsage still has no plan after a refresh.");
  return second;
}

/**
 * Called by the Stripe webhook right after a plan change commits in Neon:
 * re-reads the plan from Neon and pushes it to the company's object, so the
 * next tool call already uses it. If this fails, the object's copy expires
 * within PLAN_MAX_AGE_MS and is re-read then; Neon is right all along.
 */
export async function pushPlanFromNeon(orgId: string, databaseUrl: string): Promise<void> {
  const current = await readCompanyPlan({ tenant: { orgId }, databaseUrl });
  await companyUsageFor({ orgId }).setPlan({ plan: current.plan, status: current.status, lastEventAt: current.lastEventAt });
}

/** The plan one step up, or null for the top plan. */
export function nextPlan(plan: PlanId): PaidPlanId | null {
  return plan === "free" ? "pro" : plan === "pro" ? "team" : null;
}

const METER_LABEL: Record<Meter, string> = { calls: "tool calls", reportUnits: "report units", importRows: "imported order rows" };

/** The first day of next month in UTC, when every limit resets. */
export function resetDate(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

/**
 * What to tell the model when a limit is reached: what happened, that nothing
 * was done, when it resets, and the one way out. An admin gets an upgrade link
 * that opens outside the chat (and can ask for upgrade_plan); a member is told
 * to ask an admin. The tool error starts with "Plan limit reached", which the
 * audit log records as plan_limited.
 */
export async function limitMessage(who: Who, toolName: string, refusal: Extract<TakeResult, { kind: "limit" }>): Promise<string> {
  const plan = PLANS[refusal.plan.status === "canceled" ? "free" : refusal.plan.plan];
  const limit = refusal.limits[refusal.meter];
  const used = refusal.usage[refusal.meter];
  const head =
    `Plan limit reached: ${who.orgName} is on the ${plan.name} plan, which includes ${limit.toLocaleString("en-US")} ${METER_LABEL[refusal.meter]} a month, ` +
    `and ${used.toLocaleString("en-US")} are used this month${refusal.meter === "calls" ? "" : " (this call needs more than what is left)"}. ` +
    `${toolName} was not run and nothing was changed. The limit resets on ${resetDate(refusal.month)} (UTC).`;
  const up = nextPlan(plan.id);
  if (!up) return `${head} ${plan.name} is the largest plan: tell the user to contact Stockroom for a custom plan. get_my_plan still works.`;
  const upPlan = PLANS[up];
  const offer = `${upPlan.name} (US$${upPlan.priceUsd} a month) includes ${upPlan.limits[refusal.meter].toLocaleString("en-US")} ${METER_LABEL[refusal.meter]} a month.`;
  if (who.role !== "admin") {
    return `${head} ${offer} Only an admin of ${who.orgName} can upgrade: tell the user to ask one. get_my_plan still works.`;
  }
  const link = await upgradeLinkFor(who, up);
  return (
    `${head} ${offer} To upgrade, call upgrade_plan with plan "${up}" (it opens Stripe's checkout page, outside the chat), ` +
    `or give the user this link to open in their browser: ${link} . Payment happens only on Stripe's page; never ask for card details in the chat. get_my_plan still works.`
  );
}

/**
 * The check at the start of every tool call (src/tools/errors.ts): one call
 * counted, or a recoverable tool error when the month's limit is reached.
 * Fails closed: if the company's usage can't be checked, the call is refused.
 */
export async function checkPlan(toolName: string, who: Who): Promise<CallToolResult | null> {
  let result: Settled;
  try {
    result = await takeUsage(who, { calls: 1 });
  } catch (error) {
    console.error(JSON.stringify({ event: "plan_check_unavailable", tool: toolName, org_id: who.orgId, user_id: who.userId, code: errorCode(error) }));
    return { isError: true, content: [{ type: "text", text: `${toolName} was not run, because the server couldn't check your company's plan just now. Nothing was changed. Try the same call again in a few seconds.` }] };
  }
  if (result.kind === "ok") return null;
  console.log(JSON.stringify({ event: "plan_limited", tool: toolName, org_id: who.orgId, user_id: who.userId, meter: result.meter, plan: result.plan.plan }));
  return { isError: true, content: [{ type: "text", text: await limitMessage(who, toolName, result) }] };
}

/**
 * For a tool whose cost is more than one call (a report's units, an import's
 * rows): counts it, or returns the limit message. Called inside the tool,
 * after the user confirmed and the input is known, before the work starts.
 */
export async function takeExtra(toolName: string, who: Who, amount: Partial<Usage>): Promise<{ ok: true; month: string } | { ok: false; refusal: CallToolResult }> {
  const result = await takeUsage(who, amount);
  if (result.kind === "ok") return { ok: true, month: result.month };
  console.log(JSON.stringify({ event: "plan_limited", tool: toolName, org_id: who.orgId, user_id: who.userId, meter: result.meter, plan: result.plan.plan }));
  return { ok: false, refusal: { isError: true, content: [{ type: "text", text: await limitMessage(who, toolName, result) }] } };
}

/**
 * Authority at run time, for the plan (BILLING.md section 7). Work counted
 * earlier (a queued import, a report waiting to run) checks the plan again
 * right before it writes: if the company's plan has changed since (a
 * cancellation back to Free, say) and this month's use of `meter` is now over
 * the plan it has, the work stops. Returns the reason to record, or null to
 * go on. Reads the plan from Neon, the source of truth, and refreshes the
 * company's CompanyUsage copy on the way.
 */
export async function planChangedReason(orgId: string, databaseUrl: string, meter: Meter, what: string): Promise<string | null> {
  const current = await readCompanyPlan({ tenant: { orgId }, databaseUrl });
  const usage = companyUsageFor({ orgId });
  await usage.setPlan({ plan: current.plan, status: current.status, lastEventAt: current.lastEventAt });
  const snap = await usage.snapshot();
  if (snap.kind !== "ok") throw new Error("CompanyUsage has no plan right after it was set.");
  const used = snap.usage[meter];
  const limit = current.effective.limits[meter];
  if (used <= limit) return null;
  return (
    `Stopped: the company's plan changed to ${current.effective.name} while this ${what} waited, and this month's ${METER_LABEL[meter]} (${used.toLocaleString("en-US")}) ` +
    `are over that plan's limit of ${limit.toLocaleString("en-US")}.`
  );
}
