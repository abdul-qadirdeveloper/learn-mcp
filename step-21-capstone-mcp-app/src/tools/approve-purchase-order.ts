import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import { money, poLabel, readPurchaseOrder, readSettings, type PoDetail } from "../inventory/store";
import { confirmationInput, splitConfirmation, type Confirmations } from "../security/confirmations";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { toolError, withErrorHandling } from "./errors";
import { poNumberInput } from "./get-purchase-order";
import { describePo, poDetailSchema, toPoDetail } from "./purchase-order-shape";

const inputSchema = z.object({ po_number: poNumberInput }).extend(confirmationInput);

/**
 * Who may approve this PO (NOTES.md, interview answer 1): staff up to the
 * company's limit, a manager above it. Returns the refusal, or null.
 */
function approvalRefusal(po: PoDetail, tenant: TenantContext, limitCents: number) {
  if (po.status !== "submitted") {
    return po.status === "approved" || po.status === "sent" || po.status === "received"
      ? null // already approved: the caller answers "already approved", not an error
      : toolError(`${poLabel(po.po_number)} is ${po.status} and can't be approved. Nothing was changed.`);
  }
  if (po.total_cents > limitCents && tenant.role !== "manager") {
    return toolError(`${poLabel(po.po_number)} totals ${money(po.total_cents)}, above this company's approval limit of ${money(limitCents)}, so only a manager can approve it. Nothing was changed. Ask a manager to approve it.`,
    );
  }
  return null;
}

export function registerApprovePurchaseOrder(server: McpServer, databaseUrl: string, tenant: TenantContext, confirmations: Confirmations): void {
  server.registerTool(
    "approve_purchase_order",
    {
      title: "Approve a purchase order",
      description:
        "Approve one of the signed-in company's submitted purchase orders, which commits the company to spending its total. Staff may approve a PO at or below the company's approval limit (get_inventory_settings); above it, only a manager. The user is asked to confirm by typing the PO's number (e.g. PO-12); if this answers \"Confirmation needed\", follow its instructions. The result shows as a PO CARD (in apps that show widgets). After approval, someone sends the PO to the supplier and calls mark_po_sent.",
      inputSchema,
      outputSchema: poDetailSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.poCard.uri } },
      scopeChallenge: needs(SCOPE.write),
    },
    withErrorHandling("approve_purchase_order", async (input: z.infer<typeof inputSchema>, ctx?: ServerContext) => {
      const { args, answer } = splitConfirmation(input);
      const label = poLabel(args.po_number);

      // A first look, so nobody is asked to confirm something they can't do.
      const { po, settings } = await forTenant({ tenant, databaseUrl }, async (db) => ({
        po: await readPurchaseOrder(db, tenant.orgId, args.po_number),
        settings: await readSettings(db, tenant.orgId),
      }), { readOnly: true });
      const early = approvalRefusal(po, tenant, settings.approval_limit_cents);
      if (early) return early;
      if (po.status !== "submitted") {
        return { content: [{ type: "text", text: describePo(po, "Already approved earlier, nothing changed: ") }], structuredContent: toPoDetail(po) };
      }

      const gate = await confirmations.confirm(ctx, {
        tool: "approve_purchase_order",
        // The total is bound too: if the PO somehow changed, the confirmation no longer matches.
        args: { ...args, total_cents: po.total_cents },
        summary: `This approves ${label} to ${po.supplier} for ${money(po.total_cents)} (${po.line_count} line${po.line_count === 1 ? "" : "s"}), committing ${tenant.orgName} to that spend.`,
        expect: label,
        expectLabel: `the PO number, ${label}`,
        answer,
        irreversible: false,
      });
      if (gate) return gate;

      // Re-check everything at the moment of approval, with the PO locked: the
      // limit or the user's role may have changed while they were confirming.
      const result = await forTenant({ tenant, databaseUrl }, async (db): Promise<{ po: PoDetail; already: boolean } | { refused: CallToolResult }> => {
        const locked = await readPurchaseOrder(db, tenant.orgId, args.po_number, { lock: true });
        const now = await readSettings(db, tenant.orgId);
        const refused = approvalRefusal(locked, tenant, now.approval_limit_cents);
        if (refused) return { refused };
        if (locked.status !== "submitted") return { po: locked, already: true };
        if (locked.total_cents !== po.total_cents) {
          return { refused: toolError(`${label} changed while you were confirming. Nothing was changed. Show it again and ask again.`) };
        }
        await db.query(
          "update inv_purchase_orders set status = 'approved', approved_by = $3, approved_at = now() where org_id = $1 and po_id = $2 and status = 'submitted'",
          [tenant.orgId, locked.po_id, tenant.userId],
        );
        return { po: await readPurchaseOrder(db, tenant.orgId, args.po_number), already: false };
      });
      if ("refused" in result) return result.refused;
      const approved = result.po;
      console.log(JSON.stringify({ event: "po_approved", org_id: tenant.orgId, user_id: tenant.userId, request_id: tenant.requestId, po_number: approved.po_number, total_cents: approved.total_cents, role: tenant.role }));
      return {
        content: [{ type: "text", text: describePo(approved, result.already ? "Already approved earlier, nothing changed: " : "Approved. ") + "\nNext: send it to the supplier, then call mark_po_sent." }],
        structuredContent: toPoDetail(approved),
      };
    }, { writes: true, scope: SCOPE.write, tenant, checkWith: "get_purchase_order" }),
  );
}
