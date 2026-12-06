// Seeds Stockroom Inventory's sample data (db/seed/inventory.ts) into ONE
// company you signed up, as the owner role, in one transaction:
//
//   npm run db:seed -- --org=<companyId> --set=a              your dev branch (.env)
//   npm run db:seed:production -- --org=<companyId> --set=b   the Production branch
//
// <companyId> is the id get_current_user shows for your connection. Set a is a
// coffee-shop supplies distributor, set b a neighbourhood grocer. A company
// that already has inventory rows is refused, so running it twice is safe.
//
//   npm run db:seed -- --org=<companyId> --set=a --reset      dev branch only
//
// --reset first deletes that ONE company's inventory rows (every inv_ table,
// children first), then seeds again, in the same transaction: the company is
// back to the sample data, as before an evaluation run. It is refused with
// --production, so real data can never be wiped by it. Drafts in Durable
// Objects and finished delivery runs are not touched (a run whose PO is gone
// simply ends).
//
// This is a plain Node script, not Worker code: it runs on your machine.
import pg from "pg";
import { directUrl, ownerDatabaseUrl, production } from "./owner-env.mjs";
import { INVENTORY_TABLES, SEED_SETS, seedInventory } from "../db/seed/inventory.ts";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const orgId = arg("org");
const setName = arg("set") ?? "a";
const reset = process.argv.includes("--reset");
if (reset && production) {
  console.error("--reset only works on the dev branch. Production data is never wiped by this script.");
  process.exit(1);
}
if (!orgId || !/^[A-Za-z0-9_-]{8,64}$/.test(orgId)) {
  console.error("Give the company id: npm run db:seed -- --org=<companyId> --set=a (get_current_user shows it).");
  process.exit(1);
}
if (!(setName in SEED_SETS)) {
  console.error(`--set must be a or b, not ${setName}.`);
  process.exit(1);
}

const client = new pg.Client({ connectionString: directUrl(ownerDatabaseUrl()).toString() });
await client.connect();
try {
  await client.query("begin");
  if (reset) {
    for (const table of INVENTORY_TABLES) await client.query(`delete from ${table} where org_id = $1`, [orgId]);
  }
  // Who "created" the sample rows: a marker, not a real user.
  await seedInventory(client, orgId, SEED_SETS[setName], "seed:sample-data");
  await client.query("commit");
  console.log(`${reset ? "Reset and seeded" : "Seeded"} set ${setName} (${SEED_SETS[setName].company}) into company ${orgId}${production ? " on Production" : " on the dev branch"}.`);
} catch (error) {
  await client.query("rollback").catch(() => {});
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.end();
}
