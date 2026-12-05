import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
// Built by `npm run build:widgets` (scripts/build-widgets.mjs) into dist/,
// one self-contained HTML file per widget, imported here as text.
import kpiCardHtml from "../../dist/widgets/kpi-card.html";
import orderFormHtml from "../../dist/widgets/order-form.html";
import planCardHtml from "../../dist/widgets/plan-card.html";
import ordersTableHtml from "../../dist/widgets/orders-table.html";
import resultsTableHtml from "../../dist/widgets/results-table.html";
import salesChartHtml from "../../dist/widgets/sales-chart.html";
import taskStatusHtml from "../../dist/widgets/task-status.html";

/**
 * Step 19: the five kinds of widget in Stockroom's library (DASHBOARD.md).
 * Every widget is one of these, and its description starts with the kind in
 * capitals, the same word its tool's description uses ("as a CHART"), so the
 * model can match a question to a widget, and a widget to its tool.
 */
export type WidgetKind = "KPI CARD" | "CHART" | "TABLE" | "FORM" | "REPORT";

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
 * use it, and when another widget fits better. The URIs never change (steps 9
 * to 18 link to the same ones), so a connected client keeps working.
 */
export const WIDGETS = {
  kpiCard: {
    uri: "ui://stockroom/kpi-card.html",
    kind: "KPI CARD",
    title: "KPI card",
    description:
      "KPI CARD: the signed-in company's headline numbers for one period (revenue, orders, units, average order value), each with its change against the period before or a year earlier (get_sales_kpis). Use for 'how are we doing', 'how did last month go' or comparing two periods. For a trend over many months use the CHART; for individual rows use a TABLE.",
    html: kpiCardHtml,
  },
  salesChart: {
    uri: "ui://stockroom/sales-chart.html",
    kind: "CHART",
    title: "Sales chart",
    description:
      "CHART: the signed-in company's revenue as columns per month (a trend), or ranked bars per product or customer (best sellers, biggest customers), with the totals (get_sales_summary). The user can switch between the three views. Use for trends and rankings. For one period's headline numbers use the KPI CARD; to read exact amounts row by row use a TABLE.",
    html: salesChartHtml,
  },
  ordersTable: {
    uri: "ui://stockroom/orders-table.html",
    kind: "TABLE",
    title: "Orders table",
    description:
      "TABLE of the signed-in company's orders (list_orders): number, date, customer, lines, units and total, newest first, with Load more. Use when the user wants to see, check or browse individual orders. For totals or trends use the CHART or the KPI CARD instead.",
    html: ordersTableHtml,
  },
  resultsTable: {
    uri: "ui://stockroom/results-table.html",
    kind: "TABLE",
    title: "Results table",
    description:
      "TABLE of the answer to a fixed sales question (answer_business_question): revenue by category or city, a customer's order history, largest orders, products never sold, price changes, average order value. Use for short lists of exact values. For trends and top products or customers use the CHART.",
    html: resultsTableHtml,
  },
  orderForm: {
    uri: "ui://stockroom/order-form.html",
    kind: "FORM",
    title: "Order form",
    description:
      "FORM for entering a new order (open_order_form): the user picks the customer, products and quantities and presses Create order, which calls create_order. Use when the user wants to enter or place an order. Never for reading data (that is a TABLE or CHART), and the model never presses the button for the user.",
    html: orderFormHtml,
  },
  // Step 20: the company's plan and usage (get_my_plan). A KPI CARD of usage
  // against limits, with an upgrade button that opens a link outside the chat.
  planCard: {
    uri: "ui://stockroom/plan-card.html",
    kind: "KPI CARD",
    title: "Plan card",
    description:
      "KPI CARD of the signed-in company's Stockroom plan and this month's usage against its limits: tool calls, report units and imported rows, with the reset date (get_my_plan). Use for 'which plan are we on', 'how much have we used' or after a plan limit is reached. It has no checkout: an admin's upgrade button opens a page outside the chat. For sales numbers use the other KPI CARD (get_sales_kpis) or the CHART.",
    html: planCardHtml,
  },
  // Step 14: a report being built in the background (generate_sales_report,
  // and start_sales_report as the fallback). It follows the report with
  // get_report_status until it is built, then shows it.
  taskStatus: {
    uri: "ui://stockroom/task-status.html",
    kind: "REPORT",
    title: "Report status",
    description:
      "REPORT: progress of a sales report being built in the background (generate_sales_report), then the finished report: revenue, best month, top products and customers, and its approval status. Use for a full report over a long period or for someone else (a board, a manager). For a quick question that one query answers use the KPI CARD, CHART or a TABLE.",
    html: taskStatusHtml,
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
