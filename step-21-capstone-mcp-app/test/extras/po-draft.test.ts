import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeCompanyInventory, seedCompanyInventory } from "../helpers/inventory";
import { callConfirmed, callTool, type ToolResponse } from "../helpers/mcp";
import { signIn, type SignedIn } from "../helpers/sign-in";

/**
 * NOTES.md extra 1: the PO draft in each user's own Durable Object
 * (org:<orgId>:user:<userId>), built over several calls, then submitted once.
 */
const ownerUrl = env.TEST_OWNER_DATABASE_URL;
const text = (r: ToolResponse) => r.result?.content?.[0]?.text ?? "";
const data = (r: ToolResponse) => r.result?.structuredContent as Record<string, unknown>;
type Line = { sku: string; quantity: number; line_total: number };

describe.skipIf(!ownerUrl)("PO draft (Durable Object)", () => {
  let manager: SignedIn;
  let staff: SignedIn;
  let outsider: SignedIn;

  beforeAll(async () => {
    manager = await signIn("Draft Manager");
    [staff, outsider] = await Promise.all([signIn("Draft Staff", { joinOrgId: manager.orgId }), signIn("Draft Outsider")]);
    await seedCompanyInventory(ownerUrl, manager.orgId, "a", manager.userId);
    await seedCompanyInventory(ownerUrl, outsider.orgId, "b", outsider.userId);
  }, 90_000);

  afterAll(async () => {
    if (manager) await removeCompanyInventory(ownerUrl, manager.orgId);
    if (outsider) await removeCompanyInventory(ownerUrl, outsider.orgId);
  });

  it("builds a draft over several calls: quantities are totals, 0 or remove takes a line off", async () => {
    await callTool(staff.token, "add_to_po_draft", { supplier: "packright paper co", lines: [{ sku: "cup-12oz", quantity: 60 }, { sku: "NAPKIN-500", quantity: 20 }] });
    // The same call again (a retry) changes nothing.
    await callTool(staff.token, "add_to_po_draft", { lines: [{ sku: "CUP-12OZ", quantity: 60 }] });
    await callTool(staff.token, "add_to_po_draft", { lines: [{ sku: "LID-12OZ", quantity: 30 }] });
    const removed = data(await callTool(staff.token, "remove_from_po_draft", { skus: ["napkin-500"] }));
    expect(removed.supplier).toBe("PackRight Paper Co");
    expect((removed.lines as Line[]).map((l) => [l.sku, l.quantity])).toEqual([["CUP-12OZ", 60], ["LID-12OZ", 30]]);
    expect(removed.total).toBe(60 * 6.9 + 30 * 4.2);
  });

  it("keeps each user's draft to themselves, even in the same company", async () => {
    expect(data(await callTool(manager.token, "view_po_draft")).has_draft).toBe(false);
    expect(data(await callTool(outsider.token, "view_po_draft")).has_draft).toBe(false);
  });

  it("refuses another company's SKU or supplier, and a second supplier on a non-empty draft", async () => {
    expect(text(await callTool(outsider.token, "add_to_po_draft", { lines: [{ sku: "CUP-12OZ", quantity: 1 }] }))).toMatch(/No product with SKU CUP-12OZ/);
    expect(text(await callTool(outsider.token, "add_to_po_draft", { supplier: "PackRight Paper Co" }))).toMatch(/No supplier named/);
    const other = await callTool(staff.token, "add_to_po_draft", { supplier: "Oakfield Dairy", lines: [{ sku: "OAT-MILK-1L", quantity: 1 }] });
    expect(text(other)).toMatch(/is for PackRight Paper Co/);
    expect(data(await callTool(staff.token, "view_po_draft")).supplier).toBe("PackRight Paper Co");
  });

  it("submits the draft as one PO at catalog costs, clears it, and doesn't submit it twice", async () => {
    const submitted = data(await callTool(staff.token, "submit_po_draft"));
    expect(submitted).toEqual(expect.objectContaining({ status: "submitted", supplier: "PackRight Paper Co", total: 60 * 6.9 + 30 * 4.2, already_submitted: false }));
    expect(data(await callTool(staff.token, "view_po_draft")).has_draft).toBe(false);
    const again = await callTool(staff.token, "submit_po_draft");
    expect(again.result?.isError).toBe(true);
    expect(text(again)).toMatch(/no PO draft to submit/);
    const pos = data(await callTool(staff.token, "list_purchase_orders", { status: "submitted" })).purchase_orders as { po: string }[];
    expect(pos.filter((p) => p.po === submitted.po)).toHaveLength(1);
  });

  it("asks before discarding a draft, then discards it", async () => {
    await callTool(staff.token, "add_to_po_draft", { supplier: "Oakfield Dairy", lines: [{ sku: "OAT-MILK-1L", quantity: 96 }] });
    const ask = await callTool(staff.token, "clear_po_draft");
    expect(text(ask)).toMatch(/^Confirmation needed/);
    expect(data(await callTool(staff.token, "view_po_draft")).has_draft).toBe(true);
    expect(data(await callConfirmed(staff.token, "clear_po_draft"))).toEqual({ cleared: true });
    expect(data(await callTool(staff.token, "view_po_draft")).has_draft).toBe(false);
  });
});
