import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
// Built by `npm run build:widgets` (scripts/build-widgets.mjs) into dist/,
// one self-contained HTML file per widget, imported here as text.
import kpiDashboardHtml from "../../dist/widgets/kpi-dashboard.html";
import poCardHtml from "../../dist/widgets/po-card.html";
import reorderFormHtml from "../../dist/widgets/reorder-form.html";
import stockTableHtml from "../../dist/widgets/stock-table.html";

/**
 * Stockroom Inventory's four screens. Each widget's description starts with
 * its name in capitals, the same words its tools' descriptions use ("as a
 * STOCK TABLE"), so the model can match what the user wants to a screen, and
 * a screen to its tool.
 */
export type WidgetKind = "STOCK TABLE" | "REORDER FORM" | "PO CARD" | "KPI DASHBOARD";

type Widget = { uri: string; kind: WidgetKind; title: string; description: string; html: string };

/**
 * The widgets this server can show, by ui:// URI. A tool links to one with
 * `_meta.ui.resourceUri`; the host reads the resource and renders it in a
 * sandboxed iframe next to the tool's result.
 *
 * The HTML is the same for every company and holds no data: each widget gets
 * its data only from tool results, which are scoped to the caller's company.
 *
 * Descriptions are written for the model, in one pattern: what it is, when to
 * use it, and when another screen fits better. Keep the URIs unchanged once
 * deployed, so a connected client keeps working.
 */
export const WIDGETS = {
  stockTable: {
    uri: "ui://stockroom-inventory/stock-table.html",
    kind: "STOCK TABLE",
    title: "Stock table",
    description:
      "STOCK TABLE: the signed-in company's products with on-hand stock, reorder point, order quantity and supplier, low stock first and marked Low (get_stock_levels). The user can switch to low stock only and load more. Use for 'what's running low?' or 'show me stock'. For headline numbers use the KPI DASHBOARD; to order, the REORDER FORM.",
    html: stockTableHtml,
  },
  reorderForm: {
    uri: "ui://stockroom-inventory/reorder-form.html",
    kind: "REORDER FORM",
    title: "Reorder form",
    description:
      "REORDER FORM: pick a supplier, check the pre-filled low-stock products and quantities, and press Add to PO draft (open_reorder_form, then add_to_po_draft). Use when the user wants to reorder or start a PO. Never for reading stock (that is the STOCK TABLE), and the model never presses the button for the user.",
    html: reorderFormHtml,
  },
  poCard: {
    uri: "ui://stockroom-inventory/po-card.html",
    kind: "PO CARD",
    title: "Purchase order card",
    description:
      "PO CARD: one purchase order with its lines, total, status, dates, reminders and notes, and buttons for its next step: approve (typed confirmation), mark sent, receive delivery or cancel (get_purchase_order and every tool that changes a PO). It also shows the user's PO draft, not yet a PO, with Submit and Discard (view_po_draft, submit_po_draft). Use for one PO or the draft. For a list of POs answer in text from list_purchase_orders; for totals use the KPI DASHBOARD.",
    html: poCardHtml,
  },
  kpiDashboard: {
    uri: "ui://stockroom-inventory/kpi-dashboard.html",
    kind: "KPI DASHBOARD",
    title: "Stockroom dashboard",
    description:
      "KPI DASHBOARD: the stockroom's headline numbers (stock value, low-stock count, open POs and their value, POs awaiting approval, overdue deliveries, received this month), with buttons that ask for the rows behind them (get_inventory_kpis). Use for 'how is the stockroom doing?' or a morning check. For product rows use the STOCK TABLE; for one PO, the PO CARD.",
    html: kpiDashboardHtml,
  },
} as const satisfies Record<string, Widget>;

export function registerWidgetResources(server: McpServer): void {
  for (const widget of Object.values(WIDGETS)) {
    registerAppResource(
      server,
      widget.title,
      widget.uri,
      {
        description: widget.description,
        // No external origins: everything is inlined, so the host's default
        // block-all Content Security Policy is exactly what we want.
        _meta: { ui: { csp: {} } },
      },
      async () => ({
        contents: [{ uri: widget.uri, mimeType: RESOURCE_MIME_TYPE, text: widget.html }],
      }),
    );
  }
}
