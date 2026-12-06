import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import { poLabel, readPurchaseOrder, type PoDetail } from "../inventory/store";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { toolError, withErrorHandling } from "./errors";
import { poNumberInput } from "./get-purchase-order";
import { describePo, poDetailSchema, toPoDetail } from "./purchase-order-shape";

const inputSchema = z.object({ po_number: poNumberInput });

// The PO after the change, or the refusal (nothing changed).
type Outcome = { po: PoDetail; already: boolean } | { refused: CallToolResult };

export function registerReceiveDelivery(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "receive_delivery",
    {
      title: "Receive a PO's delivery",
      description:
        "Record that a sent purchase order's delivery arrived in full: adds every line's quantity to stock (as 'receive' movements linked to the PO) and marks the PO received. Calling it again for a PO already received adds nothing. The result shows as a PO CARD (in apps that show widgets). For a short or damaged delivery, receive it and then record an 'adjust' with record_stock_movement.",
      inputSchema,
      outputSchema: poDetailSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.poCard.uri } },
      scopeChallenge: needs(SCOPE.write),
    },
    withErrorHandling("receive_delivery", async ({ po_number }: z.infer<typeof inputSchema>) => {
      const result = await forTenant({ tenant, databaseUrl }, async (db): Promise<Outcome> => {
        const po = await readPurchaseOrder(db, tenant.orgId, po_number, { lock: true });
        if (po.status === "received") return { po, already: true };
        if (po.status !== "sent") {
          return { refused: toolError(`${poLabel(po_number)} is ${po.status}; only a PO marked sent can be received.${po.status === "approved" ? " Call mark_po_sent first." : ""} Nothing was changed.`) };
        }
        for (const line of po.lines) {
          // One key per PO line: even if the status check were bypassed, a line can't be received twice.
          await db.query(
            `insert into inv_stock_movements (org_id, product_id, quantity, kind, po_id, note, created_by, idempotency_key)
             values ($1, $2, $3, 'receive', $4, $5, $6, $7) on conflict (org_id, idempotency_key) do nothing`,
            [tenant.orgId, line.product_id, line.quantity, po.po_id, `Delivery of ${poLabel(po_number)}`, tenant.userId, `po:${po.po_id}:line:${line.product_id}`],
          );
        }
        await db.query(
          "update inv_purchase_orders set status = 'received', received_at = now(), overdue = false where org_id = $1 and po_id = $2 and status = 'sent'",
          [tenant.orgId, po.po_id],
        );
        return { po: await readPurchaseOrder(db, tenant.orgId, po_number), already: false };
      });
      if ("refused" in result) return result.refused;
      return {
        content: [{ type: "text", text: describePo(result.po, result.already ? "Already received earlier, nothing added: " : "Received and added to stock. ") }],
        structuredContent: toPoDetail(result.po),
      };
    }, { writes: true, scope: SCOPE.write, tenant, checkWith: "get_purchase_order" }),
  );
}
