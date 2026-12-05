/**
 * Where a company's data lives. Stockroom Inventory has one tier (NOTES.md:
 * the enterprise tier is left out), so every company's rows are in the shared
 * Neon database, in the same `inv_` tables, kept apart by row-level security
 * (forTenant sets the company per transaction).
 *
 * Tools get only this connection string and never choose a database, so if a
 * dedicated tier is ever added, only this file changes (book lesson 19.7).
 */
export function databaseUrlFor(env: Pick<Env, "HYPERDRIVE">): string {
  return env.HYPERDRIVE.connectionString;
}
