import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { databaseUrlFor } from "./db/router";
import type { TenantContext } from "./tenant";
import { Confirmations } from "./security/confirmations";
import { registerGetCurrentUser } from "./tools/get-current-user";
import { registerListCompanyMembers } from "./tools/list-company-members";
import { registerListMyCompanies } from "./tools/list-my-companies";
import { registerInviteMember, registerRemoveMember } from "./tools/members";
import { registerWidgetResources } from "./widgets";
import { registerAddProduct } from "./tools/add-product";
import { registerAddSupplier } from "./tools/add-supplier";
import { registerApprovePurchaseOrder } from "./tools/approve-purchase-order";
import { registerCancelPurchaseOrder } from "./tools/cancel-purchase-order";
import { registerFindProducts } from "./tools/find-products";
import { registerGetInventoryKpis } from "./tools/get-inventory-kpis";
import { registerGetPurchaseOrder } from "./tools/get-purchase-order";
import { registerGetStockLevels } from "./tools/get-stock-levels";
import { registerGetInventorySettings, registerSetApprovalLimit } from "./tools/inventory-settings";
import { registerListPurchaseOrders } from "./tools/list-purchase-orders";
import { registerListSuppliers } from "./tools/list-suppliers";
import { registerMarkPoSent } from "./tools/mark-po-sent";
import { registerOpenReorderForm } from "./tools/open-reorder-form";
import { registerPoDraftTools } from "./tools/po-draft";
import { registerInventoryResources } from "./tools/inventory-resources";
import { registerWeeklyStockCheckPrompt } from "./tools/weekly-stock-check";
import { registerReceiveDelivery } from "./tools/receive-delivery";
import { registerRecordStockMovement } from "./tools/record-stock-movement";

/** Step 16: the most array elements and object members one tool call's arguments may hold. */
export const MAX_TOOL_INPUT_ELEMENTS = 500;

/**
 * Builds a brand-new MCP server for Stockroom Inventory. createMcpHandler calls
 * this once per request, so no tool state can leak from one request (or one
 * user) to the next. Each tool lives in its own file under src/tools/ and
 * registers itself here.
 *
 * `tenant` is the tenant context for THIS request: company, user and role
 * (see tenant/context.ts). Tools receive it from here, never from their
 * arguments, so every query and tool is scoped to the signed-in user's company.
 *
 * Business data is in Neon (the `inv_` tables), reached through Hyperdrive as
 * the least-privilege stockroom_app role. Sign-in data stays in D1.
 */
export function createServer(tenant: TenantContext): McpServer {
  // Step 16: confirmations for destructive tools (src/security/confirmations.ts).
  // The SDK runs `verify` on every requestState that comes back, before the
  // tool runs, so a changed, expired or someone else's confirmation never reaches it.
  const confirmations = new Confirmations(tenant, env.CONFIRM_STATE_KEY);
  const server = new McpServer({ name: "learn-mcp-step-21", version: "0.21.0" }, {
    requestState: { verify: confirmations.verify },
    // Step 16 (SECURITY.md): a tool call's arguments may hold at most this many
    // array elements and object members in all.
    maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS,
  });

  // Who am I, and who else is in my company (both from D1).
  registerGetCurrentUser(server, tenant);
  registerListCompanyMembers(server, env.DB, tenant);
  // My companies, and (managers) adding and removing people.
  registerListMyCompanies(server, env.DB, tenant);
  registerInviteMember(server, env.DB, tenant);
  registerRemoveMember(server, env.DB, tenant, confirmations);

  // The inventory tools get only this connection string and run every query
  // through forTenant, so only the caller's company is visible.
  const databaseUrl = databaseUrlFor(env);
  // Reading: the catalog, stock, suppliers, POs and the headline numbers.
  registerFindProducts(server, databaseUrl, tenant);
  registerGetStockLevels(server, databaseUrl, tenant);
  registerListSuppliers(server, databaseUrl, tenant);
  registerListPurchaseOrders(server, databaseUrl, tenant);
  registerGetPurchaseOrder(server, databaseUrl, tenant);
  registerGetInventoryKpis(server, databaseUrl, tenant);
  registerGetInventorySettings(server, databaseUrl, tenant);
  // The reorder form: reading only; its button calls add_to_po_draft.
  registerOpenReorderForm(server, databaseUrl, tenant);
  // NOTES.md extra 1: the PO draft, in the user's own Durable Object, then submitted as a PO.
  registerPoDraftTools(server, databaseUrl, tenant, confirmations);
  // Stock changes and a PO's life: approve (confirmed), sent, received, cancelled (managers, confirmed).
  registerRecordStockMovement(server, databaseUrl, tenant);
  registerApprovePurchaseOrder(server, databaseUrl, tenant, confirmations);
  registerMarkPoSent(server, databaseUrl, tenant, env.DELIVERIES);
  registerReceiveDelivery(server, databaseUrl, tenant);
  registerCancelPurchaseOrder(server, databaseUrl, tenant, confirmations);
  // Managers only: the catalog, suppliers and the approval limit.
  registerAddSupplier(server, databaseUrl, tenant);
  registerAddProduct(server, databaseUrl, tenant);
  registerSetApprovalLimit(server, databaseUrl, tenant, confirmations);

  // NOTES.md extra 3: the catalog and supplier terms as resources, and the weekly stock check prompt.
  registerInventoryResources(server, databaseUrl, tenant);
  registerWeeklyStockCheckPrompt(server);

  // The four screens (MCP Apps widgets), served as ui:// resources (src/widgets/).
  registerWidgetResources(server);

  return server;
}
