import { env } from "cloudflare:workers";
import { createExecutionContext, createMessageBatch, getQueueResult, introspectWorkflowInstance } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../../src/db/client";
import { handleImportBatch, IMPORTS_QUEUE } from "../../src/imports/consumer";
import type { ImportMessage } from "../../src/imports/messages";
import { REPORT_PARAMS_VERSION, type ReportParams, type RunOutcome } from "../../src/reports";
import { companyUsageFor, takeUsage } from "../../src/billing/usage";
import { callTool, postMcp, readBody } from "../helpers/mcp";
import { removeCompany } from "../helpers/seed";
import { signIn, type SignedIn } from "../helpers/sign-in";
import { checkoutCompleted, planOf, postWebhook, recordSession, stripeId, subscriptionEvent } from "../helpers/stripe";

// Step 20, prompt 5: billing that can't be tricked. Each test plays one
// attack or accident against the real webhook, /mcp, Durable Object, queue
// consumer and Workflow, on your Neon dev branch. Skipped without .env.
const ownerUrl = env.TEST_OWNER_DATABASE_URL;
const now = () => Math.floor(Date.now() / 1000);

/** Upgrades a company through the webhook, as a real purchase would; returns the Stripe ids. */
async function buy(user: SignedIn, plan: "pro" | "team") {
  const sessionId = await recordSession(user.orgId, user.userId, plan);
  const subscriptionId = stripeId("sub");
  const customerId = stripeId("cus");
  const res = await postWebhook(checkoutCompleted({ sessionId, subscriptionId, customerId }));
  expect(await res.json()).toEqual({ received: true, outcome: "applied" });
  return { subscriptionId, customerId };
}

const outcome = async (res: Response) => ((await res.json()) as { outcome: string }).outcome;

describe.skipIf(!ownerUrl)("billing attacks", () => {
  let a: SignedIn;
  let b: SignedIn;
  let member: SignedIn;

  beforeAll(async () => {
    [a, b] = await Promise.all([signIn("Billing Attack A", { plan: "free" }), signIn("Billing Attack B", { plan: "free" })]);
    member = await signIn("Billing Attack Member", { joinOrgId: a.orgId });
  });
  afterAll(async () => {
    if (a) await removeCompany(ownerUrl, a.orgId);
    if (b) await removeCompany(ownerUrl, b.orgId);
  });

  it("refuses a member who isn't an owner or admin trying to upgrade the company", async () => {
    const res = await postMcp(member.token, "tools/call", { name: "upgrade_plan", arguments: { plan: "team" } }, "upgrade_plan");
    // Refused either at the door (the token has no admin scope: HTTP 403) or
    // by the tool (the member's role, checked in the database). Never a link.
    if (res.status === 200) {
      const body = await readBody(res);
      expect(body.result?.isError).toBe(true);
      expect(body.result?.content?.[0]?.text).toMatch(/Forbidden|admin/);
      expect(JSON.stringify(body)).not.toContain("/billing/checkout");
    } else {
      expect(res.status).toBe(403);
    }
    expect(await planOf(a.orgId)).toBeNull();
  });

  it("changes only the company the Checkout session was recorded for, even when its metadata names another", async () => {
    const sessionId = await recordSession(a.orgId, a.userId, "pro");
    const res = await postWebhook(checkoutCompleted({ sessionId, subscriptionId: stripeId("sub"), customerId: stripeId("cus"), metadataOrg: b.orgId }));
    expect(await outcome(res)).toBe("applied");
    expect(await planOf(a.orgId)).toMatchObject({ plan: "pro", status: "active" });
    expect(await planOf(b.orgId)).toBeNull(); // B never paid, and still hasn't
  });

  it("applies the same event delivered twice only once", async () => {
    const { subscriptionId, customerId } = await buy(b, "pro");
    const t = now() + 10;
    const toTeam = subscriptionEvent({ type: "updated", subscriptionId, customerId, lookupKey: "stockroom_team_monthly", status: "active", created: t });
    const backToPro = subscriptionEvent({ type: "updated", subscriptionId, customerId, lookupKey: "stockroom_pro_monthly", status: "active", created: t + 1 });
    expect(await outcome(await postWebhook(toTeam))).toBe("applied");
    expect(await outcome(await postWebhook(backToPro))).toBe("applied");
    // Stripe retries the first event: it is recognised and changes nothing.
    expect(await outcome(await postWebhook(toTeam))).toBe("duplicate");
    expect(await planOf(b.orgId)).toMatchObject({ plan: "pro" });
    const { rows } = await withDb(ownerUrl, (db) => db.query<{ n: number }>("select count(*)::int as n from billing_events where event_id = $1", [toTeam.id]));
    expect(rows[0]).toEqual({ n: 1 });
  });

  it("doesn't let an older event that arrives late undo a newer one", async () => {
    const before = await planOf(b.orgId);
    const customerId = (await withDb(ownerUrl, (db) => db.query<{ c: string }>("select stripe_customer_id as c from company_plans where org_id = $1", [b.orgId]))).rows[0]!.c;
    const t = now() + 100;
    const newer = subscriptionEvent({ type: "updated", subscriptionId: before!.stripe_subscription_id, customerId, lookupKey: "stockroom_team_monthly", status: "active", created: t });
    const older = subscriptionEvent({ type: "deleted", subscriptionId: before!.stripe_subscription_id, customerId, lookupKey: "stockroom_pro_monthly", status: "canceled", created: t - 50 });
    expect(await outcome(await postWebhook(newer))).toBe("applied");
    expect(await outcome(await postWebhook(older))).toBe("stale");
    expect(await planOf(b.orgId)).toMatchObject({ plan: "team", status: "active" });
  });
});

describe.skipIf(!ownerUrl)("twenty calls at once", () => {
  let admin: SignedIn;

  beforeAll(async () => {
    admin = await signIn("Billing Race Admin", { plan: "free" });
  });
  afterAll(async () => {
    if (admin) await removeCompany(ownerUrl, admin.orgId);
  });

  it("can't go past the month's limit: the Durable Object counts them one at a time", async () => {
    // Free allows 300 calls. Use all but 10 of them, then send 20 at once.
    const before = (await callTool(admin.token, "get_my_plan")).result?.structuredContent as { usage: { calls: { used: number } } };
    expect((await companyUsageFor(admin).take({ calls: 290 - before.usage.calls.used })).kind).toBe("ok");

    const answers = await Promise.all(Array.from({ length: 20 }, () => callTool(admin.token, "get_sales_summary", { group_by: "month" })));
    const limited = answers.filter((r) => (r.result?.content?.[0]?.text ?? "").startsWith("Plan limit reached"));
    expect(limited).toHaveLength(10);

    const after = (await callTool(admin.token, "get_my_plan")).result?.structuredContent as { usage: { calls: { used: number; limit: number } } };
    expect(after.usage.calls).toEqual({ used: 300, limit: 300 });
  });
});

describe.skipIf(!ownerUrl)("a cancellation while work is waiting", () => {
  let admin: SignedIn;
  let ids: { subscriptionId: string; customerId: string };

  beforeAll(async () => {
    // A Team company that has used more of this month than Free allows...
    admin = await signIn("Billing Cancel Admin", { plan: "free" });
    ids = await buy(admin, "team");
    const taken = await takeUsage({ orgId: admin.orgId, databaseBinding: "HYPERDRIVE" }, { reportUnits: 8, importRows: 500 });
    expect(taken.kind).toBe("ok");
    // ...then cancels while a report and an import are still queued.
    const res = await postWebhook(subscriptionEvent({ type: "deleted", ...ids, lookupKey: "stockroom_team_monthly", status: "canceled", created: now() + 5 }));
    expect(await outcome(res)).toBe("applied");
    expect(await planOf(admin.orgId)).toMatchObject({ plan: "free", status: "canceled" });
  });
  afterAll(async () => {
    if (admin) await removeCompany(ownerUrl, admin.orgId);
  });

  it("stops a queued import at its run-time check, writing no orders", async () => {
    const importId = crypto.randomUUID();
    await withDb(ownerUrl, (db) =>
      db.query("insert into imports (org_id, import_id, started_by, request_id, rows_total) values ($1, $2, $3, 'test-request', 1)", [admin.orgId, importId, admin.userId]),
    );
    const message: ImportMessage = {
      v: 1,
      tenant: { orgId: admin.orgId, userId: admin.userId, requestId: "test-request" },
      importId,
      batch: 1,
      rows: [{ row: 1, order_ref: "C1", order_date: "2026-11-01", customer_email: "buying@harborstreetmart.example", product: "Barcode Scanner", quantity: "1" }],
    };
    const batch = createMessageBatch(IMPORTS_QUEUE, [{ id: "cancel-1", timestamp: Date.now(), attempts: 1, body: message }]);
    const ctx = createExecutionContext();
    await handleImportBatch(batch, env);
    expect((await getQueueResult(batch, ctx)).explicitAcks).toHaveLength(1); // stopped, not retried

    const { rows } = await withDb(ownerUrl, (db) =>
      db.query<{ status: string; status_reason: string; orders: number }>(
        "select status, status_reason, (select count(*)::int from orders where org_id = $1 and import_id = $2) as orders from imports where org_id = $1 and import_id = $2",
        [admin.orgId, importId],
      ),
    );
    expect(rows[0]).toMatchObject({ status: "refused", orders: 0, status_reason: expect.stringMatching(/plan changed to Free/) });
  });

  it("stops a queued report at its run-time check, reading nothing", async () => {
    const reportId = crypto.randomUUID();
    const period = { from: "2025-01-01", to: "2025-12-31" };
    await withDb(ownerUrl, (db) =>
      db.query("insert into reports (org_id, report_id, started_by, request_id, period_from, period_to) values ($1, $2, $3, 'test-request', $4, $5)", [admin.orgId, reportId, admin.userId, period.from, period.to]),
    );
    const params: ReportParams = { v: REPORT_PARAMS_VERSION, tenant: { orgId: admin.orgId, userId: admin.userId, requestId: "test-request" }, reportId, ...period };
    const instance = await introspectWorkflowInstance(env.SALES_REPORTS, reportId);
    try {
      await instance.modify(async (m) => m.disableRetryDelays());
      await env.SALES_REPORTS.create({ id: reportId, params });
      await instance.waitForStatus("complete");
      expect(await instance.getOutput()).toEqual({ status: "refused", reportId } satisfies RunOutcome);
    } finally {
      await instance.dispose();
    }
    const { rows } = await withDb(ownerUrl, (db) =>
      db.query<{ status: string; pages_read: number; status_reason: string }>("select status, pages_read, status_reason from reports where org_id = $1 and report_id = $2", [admin.orgId, reportId]),
    );
    expect(rows[0]).toMatchObject({ status: "refused", pages_read: 0, status_reason: expect.stringMatching(/plan changed to Free/) });
  });
});
