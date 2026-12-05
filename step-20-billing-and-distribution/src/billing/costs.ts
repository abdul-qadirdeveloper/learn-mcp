import type { CallToolResult, ServerContext } from "@modelcontextprotocol/server";
import type { ConfirmRequest, Confirmations, Gate } from "../security/confirmations";
import type { Usage } from "../state/company-usage";
import type { TenantContext } from "../tenant";
import { limitMessage, takeExtra, usageSnapshot } from "./usage";

/**
 * Step 20: work that costs more than one call (BILLING.md section 6).
 *
 * A report's weight grows with its period: up to 3 months is 1 report unit, a
 * year is 4 (ceil(months / 3)). Before a report that uses a large share of
 * the month's units, the user confirms with a form-mode elicitation (step
 * 16's sealed requestState, with its two-call fallback) that says exactly how
 * much it uses. Then the units are counted, all at once, before the work starts.
 */

/** Whole months a period touches, counting both ends ("2026-01-01" to "2026-12-31" is 12). */
export function monthsIn(period: { from: string; to: string }): number {
  const [fy, fm] = period.from.split("-").map(Number) as [number, number];
  const [ty, tm] = period.to.split("-").map(Number) as [number, number];
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
}

export function reportUnitsFor(period: { from: string; to: string }): number {
  return Math.ceil(monthsIn(period) / 3);
}

/**
 * A "large share": a quarter or more of the plan's report units for the month.
 * On Free (4 units) that is any report, and a year-long report is all of
 * them; on Pro (40) a year is 10%, so it runs without asking.
 */
export function isLargeShare(units: number, limit: number): boolean {
  return units * 4 >= limit;
}

type Who = Pick<TenantContext, "orgId" | "orgName" | "userId" | "role" | "databaseBinding">;

/**
 * Refuses up front, with the usual limit message, when `amount` would pass a
 * limit, so the user isn't asked to confirm something that can't run. Not
 * the real check (that is takeExtra, atomic in the Durable Object): just a
 * kinder order of questions.
 */
export async function precheck(toolName: string, who: Who, amount: Partial<Usage>): Promise<CallToolResult | null> {
  const snap = await usageSnapshot(who);
  for (const meter of ["calls", "reportUnits", "importRows"] as const) {
    const add = amount[meter] ?? 0;
    if (add > 0 && snap.usage[meter] + add > snap.limits[meter]) {
      return { isError: true, content: [{ type: "text", text: await limitMessage(who, toolName, { kind: "limit", meter, month: snap.month, usage: snap.usage, limits: snap.limits, plan: snap.plan }) }] };
    }
  }
  return null;
}

/**
 * The cost gate for a report: refuse if it can't fit, ask the user to confirm
 * if it is a large share, then count its units. Returns what to answer
 * instead (a form, a confirmation request or a refusal), or the month the
 * units were counted in, to give them back if the report then fails to start.
 */
export async function reportCostGate(
  tool: string,
  who: Who,
  confirmations: Confirmations,
  ctx: ServerContext | undefined,
  request: { args: Record<string, unknown>; answer: ConfirmRequest["answer"]; period: { from: string; to: string } },
): Promise<{ gate: Gate & object } | { units: number; month: string }> {
  const units = reportUnitsFor(request.period);
  const refusal = await precheck(tool, who, { reportUnits: units });
  if (refusal) return { gate: refusal };

  const snap = await usageSnapshot(who);
  const limit = snap.limits.reportUnits;
  if (isLargeShare(units, limit)) {
    const used = snap.usage.reportUnits;
    const gate = await confirmations.confirm(ctx, {
      tool,
      args: request.args,
      summary:
        `This report covers ${monthsIn(request.period)} months (${request.period.from} to ${request.period.to}) and uses ${units} of ${who.orgName}'s ${limit} report units this month ` +
        `(${used} used so far, ${limit - used - units} left after it).`,
      expect: "RUN",
      expectLabel: "the word RUN",
      answer: request.answer,
      irreversible: false,
    });
    if (gate) return { gate };
  }

  const taken = await takeExtra(tool, who, { reportUnits: units });
  if (!taken.ok) return { gate: taken.refusal };
  return { units, month: taken.month };
}
