import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import type { TenantContext } from "../tenant";
import { InputProblem, managerOnly, withErrorHandling } from "./errors";
import { supplierSchema } from "./list-suppliers";

const inputSchema = z.object({
  name: z.string().trim().min(2).max(120).describe("The supplier's business name, e.g. 'Valley Dairy Co'."),
  email: z.email().max(254).optional().describe("Who to send POs to, if known."),
  phone: z.string().trim().min(5).max(40).optional(),
  lead_time_days: z.number().int().min(1).max(365).default(7).describe("Days from sending a PO to delivery. 7 if unknown."),
  payment_terms: z.string().trim().min(1).max(200).default("Net 30"),
  notes: z.string().trim().max(2000).default(""),
});

export function registerAddSupplier(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  server.registerTool(
    "add_supplier",
    {
      title: "Add a supplier (managers only)",
      description:
        "Add a supplier to the signed-in company, with its contact details, lead time in days (7 if unknown) and payment terms. Only managers may add suppliers. Supplier names are unique in a company, whatever their case.",
      inputSchema,
      outputSchema: supplierSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      scopeChallenge: needs(SCOPE.admin),
    },
    withErrorHandling("add_supplier", async (input: z.infer<typeof inputSchema>) => {
      const refused = managerOnly(tenant, "add suppliers");
      if (refused) return refused;
      const supplier = await forTenant({ tenant, databaseUrl }, async (db) => {
        const { rows: [taken] } = await db.query("select 1 from inv_suppliers where org_id = $1 and lower(name) = lower($2)", [tenant.orgId, input.name]);
        if (taken) throw new InputProblem(`There is already a supplier named "${input.name}". Nothing was changed. Use list_suppliers to see it.`);
        const { rows: [row] } = await db.query<z.infer<typeof supplierSchema>>(
          `insert into inv_suppliers (org_id, name, email, phone, lead_time_days, payment_terms, notes)
           values ($1, $2, $3, $4, $5, $6, $7) returning name, email, phone, lead_time_days, payment_terms, notes`,
          [tenant.orgId, input.name, input.email ?? null, input.phone ?? null, input.lead_time_days, input.payment_terms, input.notes],
        );
        return row!;
      });
      return {
        content: [{ type: "text", text: `Added supplier ${supplier.name} (${supplier.lead_time_days}-day lead time, ${supplier.payment_terms}).` }],
        structuredContent: supplier,
      };
    }, { writes: true, scope: SCOPE.admin, tenant, checkWith: "list_suppliers" }),
  );
}
