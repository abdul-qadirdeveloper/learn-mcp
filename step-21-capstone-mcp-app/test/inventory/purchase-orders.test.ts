import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeCompanyInventory, seedCompanyInventory } from "../helpers/inventory";
import { callConfirmed, callTool, confirmationTokenIn, type ToolResponse } from "../helpers/mcp";
import { signIn, type SignedIn } from "../helpers/sign-in";

/**
 * Prompt 4: the core inventory tools in one company (sample set a, Harbor
 * Coffee Supply). PO-4 totals $1,320 (above the default $1,000 limit) and
 * PO-5 totals $196; PO-3 is approved and PO-2 is sent.
 */
const ownerUrl = env.TEST_OWNER_DATABASE_URL;
const text = (r: ToolResponse) => r.result?.content?.[0]?.text ?? "";
const data = (r: ToolResponse) => r.result?.structuredContent as Record<string, unknown>;
const onHand = async (token: string, sku: string) =>
  ((data(await callTool(token, "find_products", { search: sku })).products as { sku: string; on_hand: number }[]).find((p) => p.sku === sku))!.on_hand;

describe.skipIf(!ownerUrl)("inventory: stock and purchase orders", () => {
  let manager: SignedIn;
  let staff: SignedIn;

  beforeAll(async () => {
    manager = await signIn("PO Manager");
    staff = await signIn("PO Staff", { joinOrgId: manager.orgId });
    await seedCompanyInventory(ownerUrl, manager.orgId, "a", manager.userId);
  }, 90_000);

  afterAll(async () => {
    if (manager) await removeCompanyInventory(ownerUrl, manager.orgId);
  });

  it("shows seeded stock, low-stock flags and KPIs", async () => {
    const low = data(await callTool(staff.token, "get_stock_levels", { low_only: true })).products as { sku: string; on_hand: number; low_stock: boolean }[];
    expect(low.every((p) => p.low_stock)).toBe(true);
    expect(low.map((p) => p.sku)).toContain("ESP-BEANS-1KG"); // 60 counted - 45 sold = 15, reorder point 20
    const kpis = data(await callTool(staff.token, "get_inventory_kpis"));
    expect(kpis).toEqual(expect.objectContaining({ products: 8, open_pos: 4, awaiting_approval: 2 }));
  });

  it("records each stock change once per idempotency key, and a count as the difference", async () => {
    const before = await onHand(staff.token, "NAPKIN-500"); // 25 - 6 = 19
    const sale = { sku: "NAPKIN-500", kind: "sale", quantity: 4, idempotency_key: "napkin-sale-0001" };
    expect(data(await callTool(staff.token, "record_stock_movement", sale))).toEqual(expect.objectContaining({ change: -4, on_hand: before - 4, already_recorded: false }));
    expect(data(await callTool(staff.token, "record_stock_movement", sale))).toEqual(expect.objectContaining({ change: -4, on_hand: before - 4, already_recorded: true }));
    const count = await callTool(staff.token, "record_stock_movement", { sku: "NAPKIN-500", kind: "count", quantity: 30, idempotency_key: "napkin-count-0001" });
    expect(data(count)).toEqual(expect.objectContaining({ change: 30 - (before - 4), on_hand: 30 }));
    // Reusing a key for a different change is refused, not silently ignored.
    const reused = await callTool(staff.token, "record_stock_movement", { sku: "CUP-12OZ", kind: "sale", quantity: 1, idempotency_key: "napkin-sale-0001" });
    expect(reused.result?.isError).toBe(true);
  });

  it("asks before approving, and a wrong confirmation changes nothing", async () => {
    const first = await callTool(staff.token, "approve_purchase_order", { po_number: 5 });
    const token = confirmationTokenIn(first);
    expect(token, text(first)).toBeTruthy();
    expect(text(first)).toMatch(/PO-5 .*\$196\.00/);
    const wrong = await callTool(staff.token, "approve_purchase_order", { po_number: 5, confirmation_token: token, confirm_text: "PO-4" });
    expect(wrong.result?.isError).toBe(true);
    expect(data(await callTool(staff.token, "get_purchase_order", { po_number: 5 })).status).toBe("submitted");
    // An already-approved PO (PO-3, from the seed) asks nothing and changes nothing.
    expect(text(await callTool(staff.token, "approve_purchase_order", { po_number: 3 }))).toMatch(/Already approved/);
  });

  it("re-checks the limit at approval time: a limit lowered while staff confirm wins", async () => {
    const first = await callTool(staff.token, "approve_purchase_order", { po_number: 5 });
    const token = confirmationTokenIn(first);
    expect(token).toBeTruthy();
    expect(data(await callConfirmed(manager.token, "set_approval_limit", { approval_limit: 100 }))).toEqual({ approval_limit: 100, is_default: false });
    const late = await callTool(staff.token, "approve_purchase_order", { po_number: 5, confirmation_token: token, confirm_text: "PO-5" });
    expect(late.result?.isError).toBe(true);
    expect(text(late)).toMatch(/only a manager can approve it/);
    expect(data(await callTool(staff.token, "get_purchase_order", { po_number: 5 })).status).toBe("submitted");
    // Only a manager may change the limit; put it back to $1,000.
    expect(text(await callTool(staff.token, "set_approval_limit", { approval_limit: 5000 }))).toMatch(/Forbidden \(403\)/);
    await callConfirmed(manager.token, "set_approval_limit", { approval_limit: 1000 });
  });

  it("lets staff approve a PO up to the limit, but only a manager above it", async () => {
    const above = await callConfirmed(staff.token, "approve_purchase_order", { po_number: 4 });
    expect(above.result?.isError).toBe(true);
    expect(text(above)).toMatch(/only a manager can approve it/);
    const below = await callConfirmed(staff.token, "approve_purchase_order", { po_number: 5 });
    expect(data(below).status).toBe("approved");
    const byManager = await callConfirmed(manager.token, "approve_purchase_order", { po_number: 4 });
    expect(data(byManager).status).toBe("approved");
  });

  it("sends, receives once into stock, and won't cancel a received PO", async () => {
    const beforeEsp = await onHand(staff.token, "ESP-BEANS-1KG");
    const sent = await callTool(staff.token, "mark_po_sent", { po_number: 3 });
    expect(data(sent)).toEqual(expect.objectContaining({ status: "sent", expected_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
    expect(text(await callTool(staff.token, "mark_po_sent", { po_number: 3 }))).toMatch(/Already sent/);
    const received = await callTool(staff.token, "receive_delivery", { po_number: 3 });
    expect(data(received).status).toBe("received");
    expect(text(await callTool(staff.token, "receive_delivery", { po_number: 3 }))).toMatch(/Already received/);
    expect(await onHand(staff.token, "ESP-BEANS-1KG")).toBe(beforeEsp + 40); // once, not twice
    const cancel = await callConfirmed(manager.token, "cancel_purchase_order", { po_number: 3 });
    expect(cancel.result?.isError).toBe(true);
  });

  it("only managers cancel, add suppliers and add products", async () => {
    expect(text(await callConfirmed(staff.token, "cancel_purchase_order", { po_number: 2 }))).toMatch(/Forbidden \(403\)/);
    expect(text(await callTool(staff.token, "add_supplier", { name: "Staff Supplier" }))).toMatch(/Forbidden \(403\)/);
    expect(text(await callTool(staff.token, "add_product", { sku: "STAFF-1", name: "Staff product", unit_cost: 1 }))).toMatch(/Forbidden \(403\)/);
    const cancelled = await callConfirmed(manager.token, "cancel_purchase_order", { po_number: 2 });
    expect(data(cancelled).status).toBe("cancelled");
    const supplier = await callTool(manager.token, "add_supplier", { name: "Harbor Ice Co", lead_time_days: 3 });
    expect(data(supplier)).toEqual(expect.objectContaining({ name: "Harbor Ice Co", lead_time_days: 3 }));
    expect((await callTool(manager.token, "add_supplier", { name: "harbor ice co" })).result?.isError).toBe(true);
    const product = await callTool(manager.token, "add_product", { sku: "ice-bag-5kg", name: "Ice bag 5 kg", unit_cost: 3.5, reorder_point: 10, reorder_qty: 20, supplier: "Harbor Ice Co" });
    expect(data(product)).toEqual(expect.objectContaining({ sku: "ICE-BAG-5KG", on_hand: 0, low_stock: true, supplier: "Harbor Ice Co" }));
  });
});
