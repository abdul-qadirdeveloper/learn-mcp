import { env } from "cloudflare:workers";
import { introspectWorkflowInstance, type WorkflowInstanceModifier } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../../src/db/client";
import { forTenant } from "../../src/db/tenant";
import { REPORT_PARAMS_VERSION, type ReportParams } from "../../src/reports";
import type { SalesReport } from "../../src/reports/aggregate";
import { saveResult } from "../../src/reports/store";
import { removeCompany, seedCompany } from "../helpers/seed";
import { signIn, type SignedIn } from "../helpers/sign-in";

// Step 13: the SalesReportWorkflow, run for real in the Workers runtime against
// your Neon dev branch, with the Vitest plugin's Workflow introspection to
// fail steps on purpose and skip retry delays. Without .env these are skipped.
const url = env.TEST_OWNER_DATABASE_URL;

type Row = { status: string; stage: string; pages_read: number; result: SalesReport | null; status_reason: string | null };
const reportRow = (orgId: string, reportId: string) =>
  withDb(url, async (db) =>
    (await db.query<Row>("select status, stage, pages_read, result, status_reason from reports where org_id = $1 and report_id = $2", [orgId, reportId])).rows[0]!,
  );

/** The year of the company's sales that ends on its latest order. */
async function latestYear(orgId: string): Promise<{ from: string; to: string }> {
  return withDb(url, async (db) => {
    const { rows: [r] } = await db.query<{ from: string; to: string }>(
      "select (max(order_date) - 364)::text as from, max(order_date)::text as to from orders where org_id = $1",
      [orgId],
    );
    return r!;
  });
}

/** What the report must say, straight from SQL as the owner: the ground truth. */
async function truth(orgId: string, period: { from: string; to: string }) {
  return withDb(url, async (db) => {
    const { rows: [r] } = await db.query<{ orders: number; units: number; revenue: number }>(
      `select count(distinct o.order_number)::int as orders,
              coalesce(sum(oi.quantity), 0)::int as units,
              coalesce(round(sum(oi.quantity * oi.unit_price), 2), 0)::float8 as revenue
       from orders o left join order_items oi on oi.org_id = o.org_id and oi.order_number = o.order_number
       where o.org_id = $1 and o.order_date between $2::date and $3::date`,
      [orgId, period.from, period.to],
    );
    return r!;
  });
}

/** Records a report as start_sales_report does, then runs the Workflow to its end. */
async function runReport(user: SignedIn, modify?: (m: WorkflowInstanceModifier) => Promise<void>, before?: () => Promise<void>) {
  const reportId = crypto.randomUUID();
  const period = await latestYear(user.orgId);
  await withDb(url, (db) =>
    db.query("insert into reports (org_id, report_id, started_by, request_id, period_from, period_to) values ($1, $2, $3, 'test-request', $4, $5)", [user.orgId, reportId, user.userId, period.from, period.to]),
  );
  const params: ReportParams = { v: REPORT_PARAMS_VERSION, tenant: { orgId: user.orgId, userId: user.userId, requestId: "test-request" }, reportId, ...period };

  const instance = await introspectWorkflowInstance(env.SALES_REPORTS, reportId);
  try {
    await instance.modify(async (m) => {
      await m.disableRetryDelays();
      await modify?.(m);
    });
    await before?.();
    await env.SALES_REPORTS.create({ id: reportId, params });
    return { reportId, period, instance, done: (status: "complete" | "errored") => instance.waitForStatus(status) };
  } catch (error) {
    await instance.dispose();
    throw error;
  }
}

describe.skipIf(!url)("SalesReportWorkflow", () => {
  let owner: SignedIn;
  let removed: SignedIn;

  beforeAll(async () => {
    [owner, removed] = await Promise.all([signIn("Report Owner"), signIn("Report Leaver")]);
    await Promise.all([seedCompany(url, owner.orgId), seedCompany(url, removed.orgId)]);
  });

  afterAll(async () => {
    if (owner) await removeCompany(url, owner.orgId);
    if (removed) await removeCompany(url, removed.orgId);
  });

  it("reads the year page by page, adds it up exactly, and saves it for approval", async () => {
    const run = await runReport(owner);
    try {
      await run.done("complete");
      expect(await run.instance.getOutput()).toEqual({ status: "awaiting_approval", reportId: run.reportId });
    } finally {
      await run.instance.dispose();
    }
    const row = await reportRow(owner.orgId, run.reportId);
    expect(row).toMatchObject({ status: "awaiting_approval", stage: "awaiting_approval", status_reason: null });
    expect(row.pages_read).toBeGreaterThanOrEqual(1);
    expect(row.result!.totals).toEqual(await truth(owner.orgId, run.period));
    expect(row.result!.by_month).toHaveLength(12 + (run.period.from.slice(8) === "01" ? 0 : 1));
  });

  it("retries a page that fails, and still gets the same totals", async () => {
    const run = await runReport(owner, (m) => m.mockStepError({ name: "read-orders-page-1" }, new Error("Neon is waking up"), 2));
    try {
      await run.done("complete");
    } finally {
      await run.instance.dispose();
    }
    const row = await reportRow(owner.orgId, run.reportId);
    expect(row.status).toBe("awaiting_approval");
    expect(row.result!.totals).toEqual(await truth(owner.orgId, run.period));
  });

  it("marks the report failed, with a reason, when a step keeps failing after every retry", async () => {
    const run = await runReport(owner, (m) => m.mockStepError({ name: "read-orders-page-1" }, new Error("Neon is down"), 6));
    try {
      await run.done("errored");
    } finally {
      await run.instance.dispose();
    }
    expect(await reportRow(owner.orgId, run.reportId)).toMatchObject({ status: "failed", stage: "done", result: null, status_reason: expect.stringMatching(/kept failing/) });
  });

  it("refuses the report, reading nothing, if the starter was removed from the company before it ran", async () => {
    const run = await runReport(removed, undefined, async () => {
      await env.DB.prepare(`delete from "member" where "userId" = ? and "organizationId" = ?`).bind(removed.userId, removed.orgId).run();
    });
    try {
      await run.done("complete");
      expect(await run.instance.getOutput()).toEqual({ status: "refused", reportId: run.reportId });
    } finally {
      await run.instance.dispose();
    }
    expect(await reportRow(removed.orgId, run.reportId)).toMatchObject({ status: "refused", pages_read: 0, result: null, status_reason: expect.stringMatching(/no longer a member/) });
  });

  it("saving a report twice writes it once (save-report is safe to repeat)", async () => {
    const run = await runReport(owner);
    try {
      await run.done("complete");
    } finally {
      await run.instance.dispose();
    }
    const first = await reportRow(owner.orgId, run.reportId);
    const changed = { ...first.result!, totals: { orders: -1, units: -1, revenue: -1 } };
    await forTenant({ tenant: owner, databaseUrl: env.HYPERDRIVE.connectionString }, (db) => saveResult(db, owner.orgId, run.reportId, changed));
    expect(await reportRow(owner.orgId, run.reportId)).toEqual(first);
  });
});
