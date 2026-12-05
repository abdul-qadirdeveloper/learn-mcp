import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import { dollars, money, readSettings } from "../inventory/store";
import { confirmationInput, splitConfirmation, type Confirmations } from "../security/confirmations";
import type { TenantContext } from "../tenant";
import { managerOnly, withErrorHandling } from "./errors";

const outputSchema = z.object({
  approval_limit: z.number().describe("US dollars. Staff may approve a PO whose total is at or below it; above it, only a manager."),
  is_default: z.boolean(),
});

export function registerGetInventorySettings(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "get_inventory_settings",
    {
      title: "Inventory settings",
      description:
        "Show the signed-in company's PO approval limit: staff may approve a PO at or below it, and only a manager above it. Use it when someone asks who can approve a PO, or why an approval was refused.",
      inputSchema: z.object({}),
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    withErrorHandling("get_inventory_settings", async () => {
      const s = await forTenant({ tenant, databaseUrl }, (db) => readSettings(db, tenant.orgId), { readOnly: true });
      return {
        content: [{ type: "text", text: `The PO approval limit is ${money(s.approval_limit_cents)}${s.is_default ? " (the default)" : ""}. Staff can approve POs up to it; above it, only a manager can.` }],
        structuredContent: { approval_limit: dollars(s.approval_limit_cents), is_default: s.is_default },
      };
    }, { tenant }),
  );
}

const setInput = z.object({
  approval_limit: z.number().min(0).max(1_000_000).multipleOf(0.01, "Give the limit in dollars with at most two decimals.").describe("The new limit in US dollars, 0 to 1,000,000. 0 means every PO needs a manager."),
}).extend(confirmationInput);

export function registerSetApprovalLimit(server: McpServer, databaseUrl: string, tenant: TenantContext, confirmations: Confirmations): void {
  server.registerTool(
    "set_approval_limit",
    {
      title: "Change the PO approval limit (managers only)",
      description:
        "Change the signed-in company's PO approval limit, in US dollars. Staff may approve POs at or below it; above it, only a manager. Only managers may change it, and the user is asked to confirm by typing the new amount; if this answers \"Confirmation needed\", follow its instructions. The new limit applies to every approval from then on, including POs already submitted.",
      inputSchema: setInput,
      outputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge: needs(SCOPE.admin),
    },
    withErrorHandling("set_approval_limit", async (input: z.infer<typeof setInput>, ctx?: ServerContext) => {
      const { args, answer } = splitConfirmation(input);
      const refused = managerOnly(tenant, "change the PO approval limit");
      if (refused) return refused;
      const cents = Math.round(args.approval_limit * 100);
      const current = await forTenant({ tenant, databaseUrl }, (db) => readSettings(db, tenant.orgId), { readOnly: true });
      const typed = (cents / 100).toFixed(2);
      const gate = await confirmations.confirm(ctx, {
        tool: "set_approval_limit",
        args,
        summary: `This changes ${tenant.orgName}'s PO approval limit from ${money(current.approval_limit_cents)} to ${money(cents)}. Staff will be able to approve POs up to the new limit.`,
        expect: typed,
        expectLabel: `the new limit, ${typed}`,
        answer,
        irreversible: false,
      });
      if (gate) return gate;
      await forTenant({ tenant, databaseUrl }, (db) =>
        db.query(
          `insert into inv_settings (org_id, approval_limit_cents, updated_by) values ($1, $2, $3)
           on conflict (org_id) do update set approval_limit_cents = excluded.approval_limit_cents, updated_by = excluded.updated_by, updated_at = now()`,
          [tenant.orgId, cents, tenant.userId],
        ),
      );
      console.log(JSON.stringify({ event: "approval_limit_changed", org_id: tenant.orgId, user_id: tenant.userId, request_id: tenant.requestId, from_cents: current.approval_limit_cents, to_cents: cents }));
      return {
        content: [{ type: "text", text: `The PO approval limit is now ${money(cents)} (was ${money(current.approval_limit_cents)}).` }],
        structuredContent: { approval_limit: dollars(cents), is_default: false },
      };
    }, { writes: true, scope: SCOPE.admin, tenant, checkWith: "get_inventory_settings" }),
  );
}
