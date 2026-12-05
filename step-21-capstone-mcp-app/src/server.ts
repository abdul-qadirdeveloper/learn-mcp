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

  // The inventory tools (prompt 4) get only this connection string and run
  // every query through forTenant, so only the caller's company is visible.
  const databaseUrl = databaseUrlFor(env);
  void databaseUrl;

  // MCP Apps widgets, served as ui:// resources (src/widgets/), from prompt 5.
  registerWidgetResources(server);

  return server;
}
