import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import { startDeliveryRun, type DeliveryParams } from "../inventory/delivery-workflow";
import { poLabel, readPurchaseOrder, type PoDetail } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { toolError, withErrorHandling } from "./errors";
import { poNumberInput } from "./get-purchase-order";
import { describePo, poDetailSchema, toPoDetail } from "./purchase-order-shape";

const inputSchema = z.object({ po_number: poNumberInput });

// The PO after the change, or the refusal (nothing changed).
type Outcome = { po: PoDetail; already: boolean } | { refused: CallToolResult };

export function registerMarkPoSent(server: McpServer, databaseUrl: string, tenant: TenantContext, deliveries: Workflow<DeliveryParams>): void {
  server.registerTool(
    "mark_po_sent",
    {
      title: "Mark a PO as sent to the supplier",
      description:
        "Record that an approved purchase order was sent to its supplier (by email or phone, outside this app: the app sends nothing). Sets the expected delivery date to today plus the supplier's lead time, and starts watching for the delivery: if it hasn't been received by then, a reminder is recorded on the PO every 2 days, at most 3 times, and then it is flagged overdue. Calling it again for a PO already sent changes nothing. The result shows as a PO CARD (in apps that show widgets).",
      inputSchema,
      outputSchema: poDetailSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.poCard.uri } },
      scopeChallenge: needs(SCOPE.write),
    },
    withErrorHandling("mark_po_sent", async ({ po_number }: z.infer<typeof inputSchema>) => {
      const result = await forTenant({ tenant, databaseUrl }, async (db): Promise<Outcome> => {
        const po = await readPurchaseOrder(db, tenant.orgId, po_number, { lock: true });
        if (po.status === "sent" || po.status === "received") return { po, already: true };
        if (po.status !== "approved") {
          return { refused: toolError(`${poLabel(po_number)} is ${po.status}; only an approved PO can be marked sent.${po.status === "submitted" ? " Approve it first with approve_purchase_order." : ""} Nothing was changed.`) };
        }
        await db.query(
          `update inv_purchase_orders set status = 'sent', sent_at = now(), expected_at = current_date + $3::int
            where org_id = $1 and po_id = $2 and status = 'approved'`,
          [tenant.orgId, po.po_id, po.lead_time_days],
        );
        return { po: await readPurchaseOrder(db, tenant.orgId, po_number), already: false };
      });
      if ("refused" in result) return result.refused;
      // After the commit: start (or, on a retry, find) the PO's delivery run.
      // A sent PO whose run couldn't start still counts as sent; calling this again starts it.
      const watching = result.po.status === "sent" && result.po.expected_at
        ? await startDeliveryRun(deliveries, tenant, { poId: result.po.po_id, poNumber: result.po.po_number, expectedAt: result.po.expected_at })
        : true;
      const note = watching ? "" : "\nDelivery reminders couldn't be started just now; call mark_po_sent again for this PO in a minute to start them.";
      return {
        content: [{ type: "text", text: describePo(result.po, result.already ? "Already sent earlier, nothing changed: " : "Marked sent. ") + note }],
        structuredContent: toPoDetail(result.po),
      };
    }, { writes: true, scope: SCOPE.write, tenant, checkWith: "get_purchase_order" }),
  );
}
