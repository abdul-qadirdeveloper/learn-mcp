import { ResourceNotFoundError, ResourceTemplate, type McpServer } from "@modelcontextprotocol/server";
import { forTenant } from "../db/tenant";
import { listProducts, listSuppliers, money, type SupplierRow } from "../inventory/store";
import { untrustedNotice } from "../security/untrusted";
import type { TenantContext } from "../tenant";

/**
 * NOTES.md extra 3: resources, the data a user (or the app) chooses to attach
 * to a conversation, where a tool is what the model chooses to call.
 *
 *   inventory://catalog                         the company's product catalog
 *   inventory://suppliers/{supplierId}/terms    one supplier's lead time, terms and notes
 *
 * Both are read for THIS request's company only (forTenant), and every read
 * is marked private with no caching, so no shared cache can hand one
 * company's catalog or terms to another.
 */
const CACHE_HINT = { ttlMs: 0, cacheScope: "private" } as const;
const CATALOG_MAX = 200;

export const CATALOG_URI = "inventory://catalog";
export const supplierTermsUri = (supplierId: number) => `inventory://suppliers/${supplierId}/terms`;

/** A table cell: one line, no pipes, so a name can't break the Markdown table. */
const cell = (text: string) => text.replace(/[\r\n|]+/g, " ").trim();

function termsAsMarkdown(s: SupplierRow): string {
  return [
    `# ${cell(s.name)}: supplier terms`,
    "",
    `- Lead time: ${s.lead_time_days} days from sending a PO to delivery`,
    `- Payment terms: ${cell(s.payment_terms)}`,
    `- Email: ${s.email ?? "not given"}`,
    `- Phone: ${s.phone ?? "not given"}`,
    "",
    "## Notes",
    "",
    s.notes ? s.notes : "(none)",
    "",
    `> ${untrustedNotice("supplier names, contact details and notes, typed by the company's people (a supplier may have dictated them)")}`,
  ].join("\n");
}

export function registerInventoryResources(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerResource(
    "catalog",
    CATALOG_URI,
    {
      title: "Product catalog",
      description: `The signed-in company's product catalog as a Markdown table: SKU, name, unit, unit cost, on hand, reorder point and quantity, preferred supplier (at most ${CATALOG_MAX} products, low stock first).`,
      mimeType: "text/markdown",
      cacheHint: CACHE_HINT,
    },
    async (uri) => {
      const { rows, more } = await forTenant({ tenant, databaseUrl }, (db) => listProducts(db, tenant.orgId, { limit: CATALOG_MAX, offset: 0 }), { readOnly: true });
      const text = [
        `# ${cell(tenant.orgName)}: product catalog`,
        "",
        "| SKU | Product | Unit | Unit cost | On hand | Reorder at | Order qty | Supplier |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
        ...rows.map((p) => `| ${p.sku} | ${cell(p.name)} | ${cell(p.unit)} | ${money(p.unit_cost_cents)} | ${p.on_hand}${p.on_hand <= p.reorder_point ? " (low)" : ""} | ${p.reorder_point} | ${p.reorder_qty} | ${cell(p.supplier ?? "")} |`),
        ...(rows.length ? [] : ["", "(The catalog is empty.)"]),
        ...(more ? ["", `Only the first ${CATALOG_MAX} products are listed: use find_products for the rest.`] : []),
        "",
        `> ${untrustedNotice("product and supplier names, which the company's own people typed")}`,
      ].join("\n");
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "supplier-terms",
    new ResourceTemplate("inventory://suppliers/{supplierId}/terms", {
      // resources/list: one entry per supplier of THIS company.
      list: async () => {
        const suppliers = await forTenant({ tenant, databaseUrl }, (db) => listSuppliers(db, tenant.orgId), { readOnly: true });
        return {
          resources: suppliers.map((s) => ({
            uri: supplierTermsUri(s.supplier_id),
            name: `${s.name} terms`,
            title: `${s.name}: supplier terms`,
            description: `Lead time ${s.lead_time_days} days, ${s.payment_terms}`,
            mimeType: "text/markdown",
          })),
        };
      },
    }),
    {
      title: "Supplier terms",
      description: "One supplier's lead time, payment terms, contact details and notes, as Markdown. Pick a supplier from the list.",
      mimeType: "text/markdown",
      cacheHint: CACHE_HINT,
    },
    async (uri, { supplierId }) => {
      // Never trust the URI: it comes from the client. Another company's
      // supplier id finds nothing under row-level security, so it looks missing.
      const id = typeof supplierId === "string" && /^\d{1,9}$/.test(supplierId) ? Number(supplierId) : null;
      const supplier = id === null ? undefined : await forTenant({ tenant, databaseUrl }, async (db) => (await listSuppliers(db, tenant.orgId)).find((s) => s.supplier_id === id), { readOnly: true });
      if (!supplier) throw new ResourceNotFoundError(uri.href);
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: termsAsMarkdown(supplier) }] };
    },
  );
}
