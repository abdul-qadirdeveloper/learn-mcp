import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
// Built by `npm run build:widgets` (scripts/build-widgets.mjs) into dist/,
// one self-contained HTML file per widget, imported here as text.
// Stockroom Inventory's widgets (stock table, reorder form, PO card, KPI
// dashboard) are added in prompt 5.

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
} as const satisfies Record<string, Widget>;

export function registerWidgetResources(server: McpServer): void {
  for (const widget of Object.values(WIDGETS) as Widget[]) {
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
