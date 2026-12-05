import { withDb } from "../../src/db/client";
import { INVENTORY_TABLES, SEED_SETS, seedInventory } from "../../db/seed/inventory";

// Test setup and cleanup run as the OWNER role (env.TEST_OWNER_DATABASE_URL),
// the same way `npm run db:seed` does: row-level security doesn't apply to it.
// The tools under test never use this connection.

export type InventoryTable = (typeof INVENTORY_TABLES)[number];

/** Seeds `orgId` with sample set a (Harbor Coffee Supply) or b (Northside Grocers), in one transaction. */
export function seedCompanyInventory(ownerUrl: string, orgId: string, set: "a" | "b", userId: string): Promise<void> {
  return withDb(ownerUrl, async (db) => {
    await db.query("begin");
    try {
      await seedInventory(db, orgId, SEED_SETS[set], userId);
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  });
}

/** Deletes every inventory row of `orgId` (children first). DELETE, never TRUNCATE: neither role may truncate. */
export function removeCompanyInventory(ownerUrl: string, orgId: string): Promise<void> {
  return withDb(ownerUrl, async (db) => {
    for (const table of INVENTORY_TABLES) await db.query(`delete from ${table} where org_id = $1`, [orgId]);
  });
}

/** How many rows `orgId` has in each inventory table, counted by the owner (the ground truth). */
export function inventoryCounts(ownerUrl: string, orgId: string): Promise<Record<InventoryTable, number>> {
  return withDb(ownerUrl, async (db) => {
    const counts = {} as Record<InventoryTable, number>;
    for (const table of INVENTORY_TABLES) {
      const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${table} where org_id = $1`, [orgId]);
      counts[table] = rows[0]!.n;
    }
    return counts;
  });
}
