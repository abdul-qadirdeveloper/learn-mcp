import { z } from "zod";
import { isTenantEnvelope, type TenantEnvelope } from "../tenant";

/**
 * Step 13: the params of one SalesReportWorkflow run. start_sales_report
 * builds them, and the Workflow reads them back and checks them with this same
 * schema before trusting anything in them (Cloudflare doesn't check a
 * Workflow's params against its TypeScript type).
 *
 *   v         the params format's version, so a later change can't be misread
 *   tenant    the tenant envelope (company, user, request), from the verified
 *             token of the request that started the report, never from input
 *   reportId  the report's id, also the Workflow instance id
 *   from, to  the period, YYYY-MM-DD, both days included, at most a year
 */
export const REPORT_PARAMS_VERSION = 1;

export const reportParamsSchema = z
  .object({
    v: z.literal(REPORT_PARAMS_VERSION),
    tenant: z.custom<TenantEnvelope>(isTenantEnvelope, "a valid tenant envelope"),
    reportId: z.uuid(),
    from: z.iso.date(),
    to: z.iso.date(),
  })
  .refine((p) => p.from <= p.to && p.to < oneYearAfter(p.from), "the period must run forwards and cover at most a year");
export type ReportParams = z.infer<typeof reportParamsSchema>;

/**
 * The same date a year later (YYYY-MM-DD): a period of "at most a year" ends
 * BEFORE it, so 2025-01-01 to 2025-12-31 is fine and to 2026-01-01 is not.
 * Migration 0014 makes the same check in the database.
 */
export function oneYearAfter(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}
