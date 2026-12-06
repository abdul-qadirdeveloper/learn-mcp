import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../../src/db/client";
import { deliveryRunId, remindersStartAt, type DeliveryOutcome, type DeliveryParams } from "../../src/inventory/delivery-workflow";
import { removeCompanyInventory, seedCompanyInventory } from "../helpers/inventory";
import { callTool } from "../helpers/mcp";
import { signIn, type SignedIn } from "../helpers/sign-in";

/**
 * NOTES.md extra 2: the PO delivery Workflow. Sleeps are switched off, so a
 * run that would take days finishes in the test; everything else is real
 * (the Workflow runtime, Neon dev branch, row-level security).
 */
const ownerUrl = env.TEST_OWNER_DATABASE_URL;

type PoRow = { po_id: number; status: string; reminders_sent: number; overdue: boolean; last_reminded_at: Date | null };
const poRow = (orgId: string, poNumber: number) =>
  withDb(ownerUrl, async (db) =>
    (await db.query<PoRow>("select po_id, status, reminders_sent, overdue, last_reminded_at from inv_purchase_orders where org_id = $1 and po_number = $2", [orgId, poNumber])).rows[0]!,
  );

/** Runs one delivery Workflow instance to the end with sleeps off; `start` creates it. */
async function runToEnd(id: string, start: () => Promise<unknown>): Promise<DeliveryOutcome> {
  const instance = await introspectWorkflowInstance(env.DELIVERIES, id);
  try {
    await instance.modify(async (m) => {
      await m.disableSleeps();
      await m.disableRetryDelays();
    });
    await start();
    await instance.waitForStatus("complete");
    return (await instance.getOutput()) as DeliveryOutcome;
  } finally {
    await instance.dispose();
  }
}

describe("delivery dates", () => {
  it("starts reminding the day after the expected date, in UTC", () => {
    expect(remindersStartAt("2026-12-10").toISOString()).toBe("2026-12-11T00:00:00.000Z");
  });
});

describe.skipIf(!ownerUrl)("delivery Workflow", () => {
  let a: SignedIn;
  let b: SignedIn;

  beforeAll(async () => {
    [a, b] = await Promise.all([signIn("Delivery A"), signIn("Delivery B")]);
    await seedCompanyInventory(ownerUrl, a.orgId, "a", a.userId);
    await seedCompanyInventory(ownerUrl, b.orgId, "b", b.userId);
  }, 90_000);

  afterAll(async () => {
    if (a) await removeCompanyInventory(ownerUrl, a.orgId);
    if (b) await removeCompanyInventory(ownerUrl, b.orgId);
  });

  it("mark_po_sent starts the run; with no delivery it records 3 reminders, then flags the PO overdue", async () => {
    // Set a's PO-3 is approved, from Bluebird Roasters (5-day lead time).
    const { po_id } = await poRow(a.orgId, 3);
    const output = await runToEnd(deliveryRunId(a.orgId, po_id), async () => {
      const sent = await callTool(a.token, "mark_po_sent", { po_number: 3 });
      expect(sent.result?.structuredContent?.status).toBe("sent");
    });
    expect(output).toEqual({ status: "overdue", poNumber: 3, reminders: 3 });
    expect(await poRow(a.orgId, 3)).toEqual(expect.objectContaining({ status: "sent", reminders_sent: 3, overdue: true, last_reminded_at: expect.any(Date) }));
    // The overdue PO now shows in the tools.
    const overdue = (await callTool(a.token, "list_purchase_orders", { overdue_only: true })).result?.structuredContent?.purchase_orders as { po: string }[];
    expect(overdue.map((p) => p.po)).toContain("PO-3");
    // Receiving it clears the flag.
    expect((await callTool(a.token, "receive_delivery", { po_number: 3 })).result?.structuredContent).toEqual(expect.objectContaining({ status: "received", overdue: false }));
  });

  it("ends without a reminder when the PO was received before the expected date", async () => {
    // Set a's PO-2 is sent; receive it, then run its Workflow.
    await callTool(a.token, "receive_delivery", { po_number: 2 });
    const { po_id } = await poRow(a.orgId, 2);
    const params: DeliveryParams = { tenant: { orgId: a.orgId, userId: a.userId, requestId: "test" }, poId: po_id, poNumber: 2, expectedAt: "2026-12-01" };
    const id = `test-received-${crypto.randomUUID()}`;
    const output = await runToEnd(id, () => env.DELIVERIES.create({ id, params }));
    expect(output).toEqual({ status: "closed", poNumber: 2, reminders: 0 });
    expect(await poRow(a.orgId, 2)).toEqual(expect.objectContaining({ status: "received", reminders_sent: 0, overdue: false }));
  });

  it("can't touch another company's PO: a run for company B naming A's PO finds nothing", async () => {
    // A's PO-4 is submitted; make a sent copy of the situation by naming its id under B's envelope.
    const target = await poRow(a.orgId, 4);
    const params: DeliveryParams = { tenant: { orgId: b.orgId, userId: b.userId, requestId: "test" }, poId: target.po_id, poNumber: 4, expectedAt: "2026-12-01" };
    const id = `test-cross-${crypto.randomUUID()}`;
    const output = await runToEnd(id, () => env.DELIVERIES.create({ id, params }));
    expect(output).toEqual({ status: "closed", poNumber: 4, reminders: 0 });
    expect(await poRow(a.orgId, 4)).toEqual(target);
  });
});
