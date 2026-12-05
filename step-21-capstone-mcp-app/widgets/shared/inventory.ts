/**
 * The inventory tools' structuredContent, as the widgets read it. These
 * mirror the tools' outputSchemas (src/tools/find-products.ts and
 * src/tools/purchase-order-shape.ts); widgets can't import server code,
 * because they are bundled on their own into a sandboxed page.
 */
export type Product = {
  sku: string;
  name: string;
  unit: string;
  unit_cost: number;
  on_hand: number;
  reorder_point: number;
  reorder_qty: number;
  low_stock: boolean;
  supplier: string | null;
};

export type PoStatus = "submitted" | "approved" | "sent" | "received" | "cancelled";

export type PoDetail = {
  po: string;
  po_number: number;
  supplier: string;
  status: PoStatus;
  total: number;
  lines: number;
  created_at: string;
  expected_at: string | null;
  overdue: boolean;
  reminders_sent: number;
  notes: string;
  approved_at: string | null;
  sent_at: string | null;
  received_at: string | null;
  cancelled_at: string | null;
  last_reminded_at: string | null;
  items: { sku: string; name: string; unit: string; quantity: number; unit_cost: number; line_total: number }[];
};

/** view_po_draft's and add_to_po_draft's structuredContent: the user's PO draft, not yet a PO. */
export type DraftView = {
  has_draft: boolean;
  supplier: string | null;
  lines: { sku: string; name: string; unit: string; quantity: number; unit_cost: number; line_total: number }[];
  total: number;
  updated_at: string | null;
};
export const isDraft = (v: unknown): v is DraftView => typeof v === "object" && v !== null && "has_draft" in v;

/** The answer a tool gives when the user must confirm first (src/security/confirmations.ts), or null. */
export function confirmationIn(text: string | null): { token: string } | null {
  if (!text?.startsWith("Confirmation needed")) return null;
  const token = /confirmation_token: (\S+)/.exec(text)?.[1];
  return token ? { token } : null;
}
