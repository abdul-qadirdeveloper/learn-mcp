import { describe, expect, it } from "vitest";
import { deliveryRunId, deliveryParamsSchema, remindersStartAt } from "../../src/inventory/delivery-workflow";
import { dollars, money, poLabel, type PoDetail } from "../../src/inventory/store";
import { describePo, poDetailSchema, toPoDetail } from "../../src/tools/purchase-order-shape";
import { weeklyStockCheckText } from "../../src/tools/weekly-stock-check";

// Prompt 7: unit tests for Stockroom Inventory's pure logic. No database, no
// token: they run in milliseconds and catch a broken helper before the slower
// integration tests in test/inventory, test/extras and test/tenancy.

const po: PoDetail = {
  po_id: 7,
  po_number: 4,
  supplier: "Bluebird Roasters",
  status: "sent",
  total_cents: 132_000,
  line_count: 2,
  created_at: new Date("2026-12-01T09:00:00Z"),
  expected_at: "2026-12-08",
  overdue: true,
  reminders_sent: 3,
  notes: "Deliver to the back door.",
  supplier_id: 1,
  lead_time_days: 7,
  created_by: "user-1",
  approved_by: "user-2",
  approved_at: new Date("2026-12-01T10:00:00Z"),
  sent_at: new Date("2026-12-01T11:00:00Z"),
  received_at: null,
  cancelled_at: null,
  last_reminded_at: new Date("2026-12-13T00:00:00Z"),
  lines: [
    { product_id: 1, sku: "ESP-BEANS-1KG", name: "Espresso beans 1 kg", unit: "bag", quantity: 60, unit_cost_cents: 1_800 },
    { product_id: 2, sku: "DECAF-1KG", name: "Decaf beans 1 kg", unit: "bag", quantity: 12, unit_cost_cents: 2_000 },
  ],
};

describe("money and PO labels", () => {
  it("turns cents into dollars and a $ amount with two decimals and thousands separators", () => {
    expect(dollars(132_000)).toBe(1320);
    expect(dollars(19_999)).toBe(199.99);
    expect(money(132_000)).toBe("$1,320.00");
    expect(money(5)).toBe("$0.05");
    expect(poLabel(12)).toBe("PO-12");
  });
});

describe("the PO shape the model and the PO card read", () => {
  it("matches its own output schema, in dollars, with each line's total", () => {
    const shaped = toPoDetail(po);
    expect(poDetailSchema.safeParse(shaped).success).toBe(true);
    expect(shaped).toEqual(expect.objectContaining({ po: "PO-4", total: 1320, overdue: true, reminders_sent: 3, received_at: null }));
    expect(shaped.items[0]).toEqual({ sku: "ESP-BEANS-1KG", name: "Espresso beans 1 kg", unit: "bag", quantity: 60, unit_cost: 18, line_total: 1080 });
  });

  it("describes a PO in a few lines, flagging overdue and reminders", () => {
    const lines = describePo(po).split("\n");
    expect(lines[0]).toBe("PO-4 to Bluebird Roasters: sent, total $1,320.00, expected 2026-12-08, OVERDUE, 3 reminder(s) sent");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe("  60 bag Espresso beans 1 kg (ESP-BEANS-1KG) at $18.00");
  });
});

describe("delivery Workflow inputs", () => {
  it("names one run per company and PO, so a retried mark_po_sent finds the same run", () => {
    expect(deliveryRunId("org-a", 7)).toBe("org-a-po-7");
    expect(deliveryRunId("org-a", 7)).not.toBe(deliveryRunId("org-b", 7));
  });

  it("starts reminding the day after the expected date, also across a month end", () => {
    expect(remindersStartAt("2026-12-31").toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("refuses params without a tenant envelope or with a bad date", () => {
    const good = { tenant: { orgId: "org-a", userId: "user-1", requestId: "req-1" }, poId: 7, poNumber: 4, expectedAt: "2026-12-08" };
    expect(deliveryParamsSchema.safeParse(good).success).toBe(true);
    expect(deliveryParamsSchema.safeParse({ ...good, tenant: { orgId: "org-a" } }).success).toBe(false);
    expect(deliveryParamsSchema.safeParse({ ...good, expectedAt: "next week" }).success).toBe(false);
    expect(deliveryParamsSchema.safeParse({ ...good, poId: -1 }).success).toBe(false);
  });
});

describe("weekly_stock_check prompt text", () => {
  it("reads only and asks before any change, whatever the focus", () => {
    for (const focus of ["everything", "low_stock", "deliveries"] as const) {
      const prompt = weeklyStockCheckText(focus);
      expect(prompt.length).toBeGreaterThan(50);
      expect(prompt).not.toMatch(/\bcall (approve|cancel|receive)_/i);
    }
  });
});
