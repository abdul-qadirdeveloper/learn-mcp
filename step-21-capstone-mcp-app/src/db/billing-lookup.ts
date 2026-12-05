import { withDb } from "./client";
import { databaseUrlFor, placementOf } from "./router";

/**
 * Step 20: which company a Stripe Checkout session (or the subscription it
 * started) belongs to, for the webhook, which has no signed-in user.
 *
 * Forced row-level security hides every billing row when no company is set,
 * so this calls the ONE narrow lookup, billing_company_for() (migration 0017),
 * which returns the company id for that session or subscription and nothing
 * else. It runs outside forTenant on purpose: it is how we learn which
 * company to set. Everything after it runs inside forTenant.
 *
 * A dedicated (enterprise) company keeps its billing rows in its own
 * database, so each database is asked in turn. The answer is then checked
 * against the tenant router: a company is only believed from the database the
 * router says it lives in, so a row in the wrong database can't claim it.
 *
 * Pass exactly one of the two ids, taken from an event whose signature was verified.
 */
export async function billingCompanyFor(env: Env, ids: { sessionId: string } | { subscriptionId: string }): Promise<{ orgId: string; databaseUrl: string } | null> {
  const sessionId = "sessionId" in ids ? ids.sessionId : null;
  const subscriptionId = "subscriptionId" in ids ? ids.subscriptionId : null;
  for (const binding of ["HYPERDRIVE", "HYPERDRIVE_ENTERPRISE"] as const) {
    const databaseUrl = databaseUrlFor(env, { databaseBinding: binding });
    const orgId = await withDb(databaseUrl, async (db) =>
      (await db.query<{ org_id: string | null }>("select billing_company_for($1, $2) as org_id", [sessionId, subscriptionId])).rows[0]?.org_id ?? null,
    );
    if (!orgId) continue;
    const placement = await placementOf(env, orgId);
    if (placement.databaseBinding !== binding) {
      console.warn(JSON.stringify({ event: "billing_lookup_wrong_database", org_id: orgId, found_in: binding }));
      continue;
    }
    return { orgId, databaseUrl };
  }
  return null;
}
