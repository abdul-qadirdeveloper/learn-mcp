import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import { money, poLabel, readPurchaseOrder } from "../inventory/store";
import { confirmationInput, splitConfirmation, type Confirmations } from "../security/confirmations";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { managerOnly, toolError, withErrorHandling } from "./errors";
import { poNumberInput } from "./get-purchase-order";
import { describePo, poDetailSchema, toPoDetail } from "./purchase-order-shape";

const inputSchema = z.object({
  po_number: poNumberInput,
}).extend(confirmationInput);

const CANCELLABLE = ["submitted", "approved", "sent"];

export function registerCancelPurchaseOrder(server: McpServer, databaseUrl: string, tenant: TenantContext, confirmations: Confirmations): void {
  server.registerTool(
    "cancel_purchase_order",
    {
      title: "Cancel a purchase order (managers only)",
      description:
        "Cancel one of the signed-in company's purchase orders that has not been received yet. Only managers may cancel, and the user is asked to confirm by typing the PO's number (e.g. PO-12); if this answers \"Confirmation needed\", follow its instructions. The result shows as a PO CARD (in apps that show widgets). A cancelled PO can't be reopened: a new PO is needed. If it was already sent, the manager must also tell the supplier.",
      inputSchema,
      outputSchema: poDetailSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.poCard.uri } },
      scopeChallenge: needs(SCOPE.admin),
    },
    withErrorHandling("cancel_purchase_order", async (input: z.infer<typeof inputSchema>, ctx?: ServerContext) => {
      const { args, answer } = splitConfirmation(input);
      const refused = managerOnly(tenant, "cancel a purchase order");
      if (refused) return refused;
      const label = poLabel(args.po_number);
      const po = await forTenant({ tenant, databaseUrl }, (db) => readPurchaseOrder(db, tenant.orgId, args.po_number), { readOnly: true });
      if (po.status === "cancelled") return { content: [{ type: "text", text: describePo(po, "Already cancelled earlier, nothing changed: ") }], structuredContent: toPoDetail(po) };
      if (!CANCELLABLE.includes(po.status)) return toolError(`${label} was already received and can't be cancelled. Nothing was changed. To correct stock, use record_stock_movement.`);

      const gate = await confirmations.confirm(ctx, {
        tool: "cancel_purchase_order",
        args,
        summary: `This cancels ${label} to ${po.supplier} (${po.status}, ${money(po.total_cents)}).${po.status === "sent" ? " It was already sent: tell the supplier too." : ""}`,
        expect: label,
        expectLabel: `the PO number, ${label}`,
        answer,
      });
      if (gate) return gate;

      const result = await forTenant({ tenant, databaseUrl }, async (db) => {
        const locked = await readPurchaseOrder(db, tenant.orgId, args.po_number, { lock: true });
        if (!CANCELLABLE.includes(locked.status)) return locked; // received or cancelled meanwhile: leave it
        await db.query(
          "update inv_purchase_orders set status = 'cancelled', cancelled_by = $3, cancelled_at = now() where org_id = $1 and po_id = $2",
          [tenant.orgId, locked.po_id, tenant.userId],
        );
        return readPurchaseOrder(db, tenant.orgId, args.po_number);
      });
      if (result.status !== "cancelled") return toolError(`${label} was received while you were confirming, so it was not cancelled. Nothing was changed.`);
      console.log(JSON.stringify({ event: "po_cancelled", org_id: tenant.orgId, user_id: tenant.userId, request_id: tenant.requestId, po_number: result.po_number }));
      return { content: [{ type: "text", text: describePo(result, "Cancelled. ") }], structuredContent: toPoDetail(result) };
    }, { writes: true, scope: SCOPE.admin, tenant, checkWith: "get_purchase_order" }),
  );
}
