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
// This is a plain Node script, not Worker code: it runs on your machine.
import pg from "pg";
import { directUrl, ownerDatabaseUrl, production } from "./owner-env.mjs";
import { SEED_SETS, seedInventory } from "../db/seed/inventory.ts";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const orgId = arg("org");
const setName = arg("set") ?? "a";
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
  // Who "created" the sample rows: a marker, not a real user.
  await seedInventory(client, orgId, SEED_SETS[setName], "seed:sample-data");
  await client.query("commit");
  console.log(`Seeded set ${setName} (${SEED_SETS[setName].company}) into company ${orgId}${production ? " on Production" : " on the dev branch"}.`);
} catch (error) {
  await client.query("rollback").catch(() => {});
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.end();
}
