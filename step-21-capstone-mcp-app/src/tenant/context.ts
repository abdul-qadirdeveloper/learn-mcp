import type { AuthInfo } from "@modelcontextprotocol/server";

/**
 * Stockroom Inventory's two roles (NOTES.md):
 *   - staff:   look up stock, record movements, build and submit POs, approve a
 *              PO up to the company's approval limit, mark POs sent, receive deliveries
 *   - manager: everything staff can do, plus approve above the limit, cancel
 *              POs, change the limit, add suppliers and products, manage people
 * Better Auth still stores the organization plugin's own role names in the
 * shared sign-in database ("admin", "member"; steps 04 to 20 read them too),
 * so toRole() maps them: admin -> manager, anything else -> staff.
 */
export type Role = "manager" | "staff";

/**
 * The tenant context: who is calling and for which company, resolved ONCE per
 * request, before any tool, resource or prompt runs (book lesson 18.10).
 *
 *   - orgId:     the company chosen when the app connected, from the token's
 *                `org_id` claim. A token speaks for one company for its whole
 *                life; to work in another company the user reconnects.
 *   - userId:    the token's `sub`, verified by its signature.
 *   - role:      read from the `member` table on THIS request, never from the
 *                token, so a demotion takes effect on the very next call.
 *   - requestId: one id per request, for log lines and, in later steps, the
 *                tenant envelope on background work.
 *
 * Membership decides WHICH company's data a call may touch (no membership, no
 * context at all). The role decides WHAT the call may do there.
 * No tool, resource or prompt ever takes a company or user ID as input.
 */
export type TenantContext = {
  readonly orgId: string;
  readonly orgName: string;
  readonly userId: string;
  readonly role: Role;
  readonly requestId: string;
};

/** What the verified token says. Both values come from requireMcpAuth, after the signature check. */
export type VerifiedIdentity = { userId: string; orgId: string };

/**
 * Builds the tenant context for one request. Returns null if the user is no
 * longer a member of the token's company: the token is still valid (it lives
 * up to its expiry), but it no longer speaks for anyone there (book lesson 18.14).
 */
export async function resolveTenant(
  db: D1Database,
  identity: VerifiedIdentity,
  requestId: string,
): Promise<TenantContext | null> {
  // Every company is on the shared tier (NOTES.md: no enterprise tier), so
  // membership is the only lookup: no tenants catalog, no router.
  const row = await db
    .prepare(
      `select m."role" as role, o."name" as orgName
         from "member" m join "organization" o on o."id" = m."organizationId"
        where m."organizationId" = ? and m."userId" = ?`,
    )
    .bind(identity.orgId, identity.userId)
    .first<{ role: string; orgName: string }>();
  if (!row) return null;
  return Object.freeze({
    orgId: identity.orgId,
    orgName: row.orgName,
    userId: identity.userId,
    role: toRole(row.role),
    requestId,
  });
}

/**
 * Better Auth stores roles as a comma-separated list (e.g. "admin" or "admin,member").
 * Only an explicit "admin" makes a manager; anything unexpected gets the
 * least privilege ("staff").
 */
export function toRole(stored: string): Role {
  return stored.split(",").map((r) => r.trim()).includes("admin") ? "manager" : "staff";
}

/**
 * The MCP SDK carries verified auth through a request as `AuthInfo`. index.ts
 * puts the tenant context in its `extra` field, and this reads it back.
 */
export function tenantFromAuthInfo(authInfo: AuthInfo | undefined): TenantContext {
  const tenant = authInfo?.extra?.tenant as TenantContext | undefined;
  // Only reachable if a request skipped the token check in index.ts, which must never happen.
  if (!tenant) throw new Error("No tenant context on this request.");
  return tenant;
}
