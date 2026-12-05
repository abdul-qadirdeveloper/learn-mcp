// Sample tool results for the widget preview: made-up data in the tools'
// output shapes (src/tools/*), never read from a database.
import type { CallToolResult } from "@modelcontextprotocol/client";

export const result = (structuredContent: Record<string, unknown>): CallToolResult => ({ content: [{ type: "text", text: "sample" }], structuredContent });
export const errorResult = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });

const product = (sku: string, name: string, unit: string, unit_cost: number, on_hand: number, reorder_point: number, reorder_qty: number, supplier: string) =>
  ({ sku, name, unit, unit_cost, on_hand, reorder_point, reorder_qty, low_stock: on_hand <= reorder_point, supplier });

export const products = [
  product("ESP-BEANS-1KG", "Espresso beans 1 kg", "bag", 18.5, 15, 20, 40, "Bluebird Roasters"),
  product("CUP-12OZ", "Paper cup 12 oz (sleeve of 50)", "sleeve", 6.9, 22, 30, 60, "PackRight Paper Co"),
  product("NAPKIN-500", "Napkins (pack of 500)", "pack", 9.8, 19, 10, 20, "PackRight Paper Co"),
  product("DECAF-BEANS-1KG", "Decaf beans 1 kg", "bag", 21, 8, 5, 10, "Bluebird Roasters"),
  product("LID-12OZ", "Cup lid 12 oz (sleeve of 50)", "sleeve", 4.2, 50, 30, 60, "PackRight Paper Co"),
  product("OAT-MILK-1L", "Oat milk 1 L", "carton", 2.45, 126, 48, 96, "Oakfield Dairy"),
  product("SYRUP-VANILLA", "Vanilla syrup 750 ml", "bottle", 7.6, 7, 6, 12, "Bluebird Roasters"),
  product("WHOLE-MILK-2L", "Whole milk 2 L", "bottle", 3.1, 115, 30, 60, "Oakfield Dairy"),
].sort((a, b) => Number(b.low_stock) - Number(a.low_stock) || a.name.localeCompare(b.name));

export const stockPage1 = { products: products.slice(0, 5), low_stock_shown: 2, next_cursor: "5" };
export const stockPage2 = { products: products.slice(5), low_stock_shown: 0, next_cursor: null };
export const stockLow = { products: products.filter((p) => p.low_stock), low_stock_shown: 2, next_cursor: null };

const suppliers = [
  { name: "Bluebird Roasters", lead_time_days: 5 },
  { name: "Oakfield Dairy", lead_time_days: 2 },
  { name: "PackRight Paper Co", lead_time_days: 10 },
];
export const reorderForm = {
  suppliers,
  products,
  more_products: false,
  low_stock: [
    { supplier: "PackRight Paper Co", lines: [{ sku: "CUP-12OZ", quantity: 60 }] },
    { supplier: "Bluebird Roasters", lines: [{ sku: "ESP-BEANS-1KG", quantity: 40 }] },
  ],
  prefill: { supplier: "PackRight Paper Co", lines: [{ sku: "CUP-12OZ", quantity: 60 }] },
};

/** add_to_po_draft's answer for the form's lines (the real tool comes with the PO draft). */
export function draftFor(args: Record<string, unknown>): CallToolResult {
  const lines = (args.lines as { sku: string; quantity: number }[]).map((l) => {
    const p = products.find((x) => x.sku === l.sku)!;
    return { sku: l.sku, name: p.name, quantity: l.quantity, line_total: Math.round(p.unit_cost * l.quantity * 100) / 100 };
  });
  return result({ supplier: args.supplier as string, lines, total: lines.reduce((s, l) => s + l.line_total, 0) });
}

export const poSubmitted = {
  po: "PO-4", po_number: 4, supplier: "Bluebird Roasters", status: "submitted", total: 1320, lines: 2,
  created_at: "2026-12-05T09:12:00.000Z", expected_at: null, overdue: false, reminders_sent: 0,
  notes: "Ask whether the Guatemala roast is back.", approved_at: null, sent_at: null, received_at: null, cancelled_at: null, last_reminded_at: null,
  items: [
    { sku: "DECAF-BEANS-1KG", name: "Decaf beans 1 kg", unit: "bag", quantity: 10, unit_cost: 21, line_total: 210 },
    { sku: "ESP-BEANS-1KG", name: "Espresso beans 1 kg", unit: "bag", quantity: 60, unit_cost: 18.5, line_total: 1110 },
  ],
};
export const poOverdue = {
  ...poSubmitted, po: "PO-2", po_number: 2, supplier: "PackRight Paper Co", status: "sent", total: 666, overdue: true, reminders_sent: 3,
  approved_at: "2026-11-19T11:00:00.000Z", sent_at: "2026-11-20T09:00:00.000Z", expected_at: "2026-11-30", last_reminded_at: "2026-12-04T09:00:00.000Z",
  notes: "Ask for the new compostable lids if in stock.",
  items: [
    { sku: "CUP-12OZ", name: "Paper cup 12 oz (sleeve of 50)", unit: "sleeve", quantity: 60, unit_cost: 6.9, line_total: 414 },
    { sku: "LID-12OZ", name: "Cup lid 12 oz (sleeve of 50)", unit: "sleeve", quantity: 60, unit_cost: 4.2, line_total: 252 },
  ],
};
export const confirmationNeeded = errorResult(
  "Confirmation needed: nothing has been done yet. This approves PO-4 to Bluebird Roasters for $1,320.00 (2 lines), committing Harbor Coffee Supply to that spend. " +
    "Show the user exactly this and ask them to type the PO number, PO-4 to confirm. (…)\n\nconfirmation_token: sample-token",
);

export const kpis = { stock_value: 2618.4, products: 8, low_stock: 2, open_pos: 4, open_po_value: 2716, awaiting_approval: 2, overdue_pos: 1, received_this_month: 421.2 };

export const draft = {
  has_draft: true, supplier: "PackRight Paper Co", total: 540, updated_at: "2026-12-06T08:30:00.000Z",
  lines: [
    { sku: "CUP-12OZ", name: "Paper cup 12 oz (sleeve of 50)", unit: "sleeve", quantity: 60, unit_cost: 6.9, line_total: 414 },
    { sku: "LID-12OZ", name: "Cup lid 12 oz (sleeve of 50)", unit: "sleeve", quantity: 30, unit_cost: 4.2, line_total: 126 },
  ],
};
export const submittedFromDraft = {
  ...poSubmitted, po: "PO-6", po_number: 6, supplier: "PackRight Paper Co", total: 540, lines: 2, notes: "", created_at: new Date().toISOString(),
  items: draft.lines, already_submitted: false,
};
export const discardNeeded = errorResult(
  "Confirmation needed: nothing has been done yet. This discards your PO draft for PackRight Paper Co with 2 line(s) (60 x CUP-12OZ, 30 x LID-12OZ) without saving it. This can't be undone. " +
    "Show the user exactly this and ask them to type the word DISCARD to confirm. (…)\n\nconfirmation_token: sample-token",
);
