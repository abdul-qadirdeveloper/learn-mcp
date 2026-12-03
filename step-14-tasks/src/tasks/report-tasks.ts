import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "../db/tenant";
import type { SalesReport } from "../reports/aggregate";
import { isoUtc, ORDERS_PER_PAGE, type ReportStage, type ReportStatus } from "../reports/store";
import type { TenantContext } from "../tenant";
import { summarize } from "../tools/get-report-status";
import { getTaskParams, POLL_INTERVAL_MS, TASK_TTL_MS, TASKS_EXTENSION, taskNotFound, type CreateTaskResult, type DetailedTask, type Task } from "./protocol";

/**
 * Step 14: sales reports as MCP tasks.
 *
 * ONE TASK = ONE REPORT = ONE WORKFLOW RUN. The taskId is the report_id, which
 * is also the Workflow instance id (src/reports/start.ts). So any copy of this
 * stateless Worker can answer for any task: it reads the report's row in Neon,
 * the source of truth, which outlives the Workflow run (Cloudflare forgets a
 * finished run after a few days; the report stays).
 *
 * OWNERSHIP. A task belongs to the company AND the user who started it. The
 * lookup is "this company's report (org_id plus row-level security) that THIS
 * user started", so another company's taskId, a colleague's or a guessed one
 * all find nothing and get the same "Task not found". (Admins can still see
 * colleagues' reports with get_report_status; a task is its starter's.)
 *
 * WHEN THE TASK ENDS. The task is "build the report". It completes when the
 * report is built and saved, with the report's summary as its result.
 * Approving and publishing it is a separate step by an admin (approve_report),
 * which can come days later, so it isn't part of the task: once completed, a
 * task never changes again, as the spec requires.
 *
 *   report status (stage)          task status
 *   running                        working, with a statusMessage
 *   awaiting_approval, published   completed, the report as the result
 *   expired (after being built)    completed, the report as the result
 *   refused, failed (not built)    completed, isError: true with the reason
 *
 * Why not "failed" for a refused or failed report? In the Tasks spec "failed"
 * means a protocol (JSON-RPC) error. A report that couldn't be built is a tool
 * error the model should read and act on, so it is completed with isError.
 */

type Row = {
  report_id: string;
  period_from: string;
  period_to: string;
  status: ReportStatus;
  stage: ReportStage;
  pages_read: number;
  status_reason: string | null;
  result: SalesReport | null;
  created_at: string;
  last_updated_at: string;
};

/** Advertises the extension in server/discover and answers tasks/get for this request's caller. */
export function registerReportTasks(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  // An empty object means "supported, no settings". It is merged with the
  // other capabilities (the skills extension adds its own entry).
  server.server.registerCapabilities({ extensions: { [TASKS_EXTENSION]: {} } });

  // The SDK has no built-in tasks/get, so we register our own handler with a
  // Zod schema for its params (the "custom method" form of setRequestHandler).
  server.server.setRequestHandler("tasks/get", { params: getTaskParams }, async ({ taskId }) => {
    const task = await loadReportTask(databaseUrl, tenant, taskId);
    if (!task) throw taskNotFound();
    return task;
  });
}

/** This caller's task, or null if there is no such task for them (never a hint about whose it is). */
export async function loadReportTask(databaseUrl: string, tenant: TenantContext, taskId: string): Promise<DetailedTask | null> {
  // Not a UUID: it can't be one of ours. Checked here so Postgres never sees it.
  if (!z.uuid().safeParse(taskId).success) return null;
  const row = await forTenant(
    { tenant, databaseUrl },
    async (db) =>
      (
        await db.query<Row>(
          `select report_id::text, period_from::text, period_to::text, status, stage, pages_read, status_reason, result,
                  ${isoUtc("created_at")} as created_at,
                  ${isoUtc("greatest(created_at, approved_at, published_at, finished_at)")} as last_updated_at
           from reports
           where org_id = $1 and report_id = $2::uuid and started_by = $3`,
          [tenant.orgId, taskId, tenant.userId],
        )
      ).rows[0],
    { readOnly: true },
  );
  return row ? taskFromRow(row) : null;
}

/** The task handle a tools/call answers with, right after the report was recorded and its run started. */
export function createdTask(reportId: string, createdAt: string): CreateTaskResult {
  return {
    resultType: "task",
    taskId: reportId,
    status: "working",
    statusMessage: "Report started; it is usually built within a minute.",
    createdAt,
    lastUpdatedAt: createdAt,
    ttlMs: TASK_TTL_MS,
    pollIntervalMs: POLL_INTERVAL_MS,
  };
}

/** Maps a report row to its task (see the table at the top). Pure, so it is tested without a database. */
export function taskFromRow(r: Row): DetailedTask {
  const base: Omit<Task, "status"> = { taskId: r.report_id, createdAt: r.created_at, lastUpdatedAt: r.last_updated_at, ttlMs: TASK_TTL_MS };
  if (r.status === "running") {
    return { ...base, status: "working", statusMessage: progressMessage(r), pollIntervalMs: POLL_INTERVAL_MS };
  }
  if (r.result) return { ...base, status: "completed", statusMessage: "The report is built.", result: reportResult(r, r.result) };
  const reason = r.status_reason ?? "The report couldn't be built.";
  return {
    ...base,
    status: "completed",
    statusMessage: reason,
    result: { isError: true, content: [{ type: "text", text: `Sales report ${r.report_id} (${r.period_from} to ${r.period_to}) was not built. ${reason}` }] },
  };
}

/** Where a running report is, in words. */
function progressMessage(r: Row): string {
  switch (r.stage) {
    case "queued":
      return "Waiting to start.";
    case "checking":
      return "Checking that you may run this report.";
    case "reading":
      return `Reading orders: ${r.pages_read} page${r.pages_read === 1 ? "" : "s"} of ${ORDERS_PER_PAGE} orders done.`;
    default:
      return "Adding up the totals.";
  }
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The task's result: the same short summary get_report_status gives, as text
 * for the model and structuredContent for widgets. It says nothing about the
 * report's approval, which changes later, so the result stays the same once
 * the task has completed.
 */
function reportResult(r: Row, report: SalesReport): CallToolResult {
  const s = summarize(report);
  const text =
    `Sales report ${r.report_id} for ${r.period_from} to ${r.period_to} is built. ` +
    `Revenue ${money(s.totals.revenue)} from ${s.totals.orders} orders (${s.totals.units} units)` +
    (s.best_month ? `; best month ${s.best_month.month} (${money(s.best_month.revenue)})` : "") +
    (s.top_products.length ? `; top products ${s.top_products.map((p) => `${p.label} (${money(p.revenue)})`).join(", ")}` : "") +
    (s.top_customers.length ? `; top customers ${s.top_customers.map((c) => `${c.label} (${money(c.revenue)})`).join(", ")}` : "") +
    ". A company admin approves it with approve_report before it is published; get_report_status shows whether that has happened.";
  return {
    content: [{ type: "text", text }],
    structuredContent: { report_id: r.report_id, period: { from: r.period_from, to: r.period_to }, summary: s },
  };
}
