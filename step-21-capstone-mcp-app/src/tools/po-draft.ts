import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { needs, SCOPE } from "../auth/scopes";
import { forTenant } from "../db/tenant";
import { createPurchaseOrder, dollars, money, poLabel, productsBySku, supplierByName } from "../inventory/store";
import { confirmationInput, splitConfirmation, type Confirmations } from "../security/confirmations";
import { userStateFor } from "../state";
import { MAX_DRAFT_LINES, type Draft } from "../state/user-state";
import type { TenantContext } from "../tenant";
import { WIDGETS } from "../widgets";
import { InputProblem, toolError, withErrorHandling } from "./errors";
import { describePo, poDetailSchema, toPoDetail } from "./purchase-order-shape";

/**
 * NOTES.md extra 1: a PO draft built over several messages ("add 20 oat
 * milk", "make that 30", "drop the napkins"), then submitted once.
 *
 * The draft lives in the user's own UserState Durable Object, named
 * org:<orgId>:user:<userId> from the verified token, which runs one change
 * at a time, so no line is lost or doubled between two quick messages. It is
 * not in Neon until it is submitted, so half-built POs never show in the
 * KPIs. SKUs and the supplier are checked against Neon as they are added, so
 * a typo shows at once; costs are taken from the catalog when the PO is saved.
 */

const draftLine = z.object({ sku: z.string(), name: z.string(), unit: z.string(), quantity: z.number().int(), unit_cost: z.number(), line_total: z.number() });
const draftView = z.object({
  has_draft: z.boolean(),
  supplier: z.string().nullable(),
  lines: z.array(draftLine),
  total: z.number().describe("US dollars at today's catalog costs; the PO takes the costs at the moment it is submitted."),
  updated_at: z.string().nullable(),
});
type DraftView = z.infer<typeof draftView>;

const EMPTY: DraftView = { has_draft: false, supplier: null, lines: [], total: 0, updated_at: null };

/** The draft with names and today's costs from the catalog (read-only, this company only). */
async function toView(draft: Draft | null, databaseUrl: string, tenant: TenantContext): Promise<DraftView> {
  if (!draft) return EMPTY;
  const products = draft.lines.length
    ? await forTenant({ tenant, databaseUrl }, (db) => productsBySku(db, tenant.orgId, draft.lines.map((l) => l.sku)), { readOnly: true })
    : new Map();
  const lines = draft.lines.map((l) => {
    const p = products.get(l.sku)!;
    return { sku: p.sku, name: p.name, unit: p.unit, quantity: l.quantity, unit_cost: dollars(p.unit_cost_cents), line_total: dollars(p.unit_cost_cents * l.quantity) };
  });
  return {
    has_draft: true,
    supplier: draft.supplier,
    lines,
    total: dollars(Math.round(lines.reduce((s, l) => s + l.line_total * 100, 0))),
    updated_at: new Date(draft.updatedAt).toISOString(),
  };
}

function describeDraft(view: DraftView): string {
  if (!view.has_draft) return "There is no PO draft. Start one with add_to_po_draft or open_reorder_form.";
  return [
    `PO draft for ${view.supplier ?? "(no supplier yet)"}, about ${money(view.total * 100)} at today's costs:`,
    ...(view.lines.length ? view.lines.map((l) => `  ${l.quantity} ${l.unit} ${l.name} (${l.sku})`) : ["  (no lines yet)"]),
    "Nothing is ordered until it is submitted (submit_po_draft) and the PO is approved.",
  ].join("\n");
}

const BUSY =
  "This PO draft is being submitted right now, so it can't change. Wait a few seconds, then call view_po_draft: if the draft is gone, the PO was saved (list_purchase_orders shows it).";
const TOO_LARGE = `A PO draft can hold at most ${MAX_DRAFT_LINES} products. Nothing was changed. Submit this draft first, or remove some lines.`;

const skuInput = z.string().trim().min(2).max(40).describe("A product's SKU, from find_products or get_stock_levels.");

const addInput = z
  .object({
    supplier: z.string().trim().min(2).max(120).optional().describe("The supplier to order from, by exact name (list_suppliers). Leave out to keep the draft's supplier."),
    lines: z
      .array(z.object({
        sku: skuInput,
        quantity: z.number().int().min(0).max(100_000).describe("The line's TOTAL quantity in the draft, replacing any earlier one: if it has 20 and the user says 'add 10 more', send 30. 0 removes the line."),
      }))
      .min(1)
      .max(MAX_DRAFT_LINES)
      .refine((ls) => new Set(ls.map((l) => l.sku.toUpperCase())).size === ls.length, { message: "Each SKU may appear only once per call." })
      .optional(),
  })
  .refine((v) => v.supplier !== undefined || v.lines !== undefined, { message: "Give a supplier, lines, or both." });

const removeInput = z.object({ skus: z.array(skuInput).min(1).max(MAX_DRAFT_LINES).describe("The SKUs to take off the draft.") });

export function registerPoDraftTools(server: McpServer, databaseUrl: string, tenant: TenantContext, confirmations: Confirmations): void {
  // Every call reaches the same object for this user in this company, from any copy of the Worker.
  const state = () => userStateFor(tenant);

  server.registerTool(
    "add_to_po_draft",
    {
      title: "Add to the PO draft",
      description:
        "Build a purchase order over several messages without saving it yet: set the supplier and products with their quantities on the signed-in user's PO draft (creating it if needed). Each quantity is the line's new TOTAL, not an amount to add; 0 removes the line. SKUs and the supplier are checked against the company's catalog right away. A draft is for one supplier: to order from another, submit or clear this one first. Nothing is ordered until submit_po_draft. The reorder form (open_reorder_form) calls this when the user presses Add to PO draft.",
      inputSchema: addInput,
      outputSchema: draftView,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge: needs(SCOPE.write),
    },
    withErrorHandling("add_to_po_draft", async ({ supplier, lines }: z.infer<typeof addInput>): Promise<CallToolResult> => {
      // Check names against this company's data, and keep the catalog's own spelling.
      const checked = await forTenant({ tenant, databaseUrl }, async (db) => ({
        supplier: supplier === undefined ? undefined : (await supplierByName(db, tenant.orgId, supplier)).name,
        products: lines ? await productsBySku(db, tenant.orgId, lines.map((l) => l.sku)) : new Map(),
      }), { readOnly: true });

      const stub = state();
      const current = await stub.getDraft();
      if (checked.supplier && current?.supplier && current.lines.length && current.supplier !== checked.supplier) {
        return toolError(
          `Your PO draft is for ${current.supplier} and already has ${current.lines.length} line(s). Nothing was changed. A draft is for one supplier: submit it (submit_po_draft) or clear it (clear_po_draft) before starting one for ${checked.supplier}.`,
        );
      }
      const result = await stub.updateDraft({
        supplier: checked.supplier,
        lines: lines?.map((l) => ({ sku: checked.products.get(l.sku.toUpperCase())!.sku, quantity: l.quantity })),
      });
      if (!result.ok) return toolError(result.reason === "busy" ? BUSY : TOO_LARGE);
      const view = await toView(result.draft, databaseUrl, tenant);
      return { content: [{ type: "text", text: `PO draft updated.\n${describeDraft(view)}` }], structuredContent: view };
    }, { writes: true, scope: SCOPE.write, tenant, checkWith: "view_po_draft" }),
  );

  server.registerTool(
    "remove_from_po_draft",
    {
      title: "Remove lines from the PO draft",
      description: "Take products off the signed-in user's PO draft by SKU (SKUs not in the draft are ignored). The rest of the draft stays as it is.",
      inputSchema: removeInput,
      outputSchema: draftView,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge: needs(SCOPE.write),
    },
    withErrorHandling("remove_from_po_draft", async ({ skus }: z.infer<typeof removeInput>): Promise<CallToolResult> => {
      const stub = state();
      if (!(await stub.getDraft())) return { content: [{ type: "text", text: describeDraft(EMPTY) }], structuredContent: EMPTY };
      const result = await stub.updateDraft({ lines: skus.map((sku) => ({ sku: sku.toUpperCase(), quantity: 0 })) });
      if (!result.ok) return toolError(result.reason === "busy" ? BUSY : TOO_LARGE);
      const view = await toView(result.draft, databaseUrl, tenant);
      return { content: [{ type: "text", text: `PO draft updated.\n${describeDraft(view)}` }], structuredContent: view };
    }, { writes: true, scope: SCOPE.write, tenant, checkWith: "view_po_draft" }),
  );

  server.registerTool(
    "view_po_draft",
    {
      title: "View the PO draft",
      description:
        "Show the signed-in user's PO draft as a PO CARD (in apps that show widgets): supplier, products, quantities and an estimate at today's costs, with Submit and Discard buttons. Use before submit_po_draft to check the draft with the user, or when they ask what is in it.",
      inputSchema: z.object({}),
      outputSchema: draftView,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.poCard.uri } },
    },
    withErrorHandling("view_po_draft", async (): Promise<CallToolResult> => {
      const view = await toView(await state().getDraft(), databaseUrl, tenant);
      return { content: [{ type: "text", text: describeDraft(view) }], structuredContent: view };
    }, { tenant }),
  );

  server.registerTool(
    "clear_po_draft",
    {
      title: "Discard the PO draft",
      description:
        "Throw away the signed-in user's PO draft without saving it. Only when the user asks to discard or start over; it can't be undone, and saved POs are never affected. The user is asked to confirm by typing DISCARD; if this answers \"Confirmation needed\", follow its instructions.",
      inputSchema: z.object(confirmationInput),
      outputSchema: z.object({ cleared: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      scopeChallenge: needs(SCOPE.write),
    },
    withErrorHandling("clear_po_draft", async (input: z.infer<z.ZodObject<typeof confirmationInput>>, ctx?: ServerContext) => {
      const { answer } = splitConfirmation(input);
      const draft = await state().getDraft();
      if (!draft) return { content: [{ type: "text", text: "There was no PO draft to discard." }], structuredContent: { cleared: false } };
      // The user confirms THIS draft: a draft changed after they confirmed needs a new confirmation.
      const gate = await confirmations.confirm(ctx, {
        tool: "clear_po_draft",
        args: { draft_id: draft.draftId, updated_at: draft.updatedAt },
        summary: `This discards your PO draft for ${draft.supplier ?? "(no supplier yet)"} with ${draft.lines.length} line(s) (${draft.lines.map((l) => `${l.quantity} x ${l.sku}`).join(", ") || "none"}) without saving it.`,
        expect: "DISCARD",
        expectLabel: "the word DISCARD",
        answer,
      });
      if (gate) return gate;
      const result = await state().clearDraft();
      if (!result.ok) return toolError(BUSY);
      return { content: [{ type: "text", text: result.cleared ? "The PO draft was discarded." : "There was no PO draft to discard." }], structuredContent: { cleared: result.cleared } };
    }, { writes: true, scope: SCOPE.write, tenant, checkWith: "view_po_draft" }),
  );

  server.registerTool(
    "submit_po_draft",
    {
      title: "Submit the PO draft",
      description:
        "Save the signed-in user's PO draft as a purchase order (status submitted, each line at the product's current cost) and clear the draft, shown as a PO CARD (in apps that show widgets). Call it only when the user clearly asks to submit, after they have seen the draft (view_po_draft). The draft needs a supplier and at least one line. Safe to retry: a draft is never saved twice. Next, someone approves it (approve_purchase_order).",
      inputSchema: z.object({}),
      outputSchema: poDetailSchema.extend({ already_submitted: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge: needs(SCOPE.write),
      _meta: { ui: { resourceUri: WIDGETS.poCard.uri } },
    },
    withErrorHandling("submit_po_draft", async (): Promise<CallToolResult> => {
      const stub = state();
      const begun = await stub.beginSubmit();
      if (!begun.ok) {
        return begun.reason === "busy"
          ? toolError(BUSY)
          : toolError("There is no PO draft to submit (or it has no lines). Add lines with add_to_po_draft first, or check list_purchase_orders if you think it was already submitted.");
      }
      const { draft, token } = begun;
      let saved;
      try {
        if (!draft.supplier) throw new InputProblem("The PO draft has no supplier yet. Ask the user who to order from, set it with add_to_po_draft, then submit again.");
        // The draft's id is saved with the PO (unique per company), so a second
        // submit of this draft returns the PO already saved instead of a new one.
        saved = await forTenant({ tenant, databaseUrl }, (db) =>
          createPurchaseOrder(db, tenant.orgId, tenant.userId, { supplier: draft.supplier!, lines: draft.lines, draftId: draft.draftId }),
        );
      } catch (error) {
        await stub.abortSubmit(token); // not saved: keep the draft so the user can fix it
        throw error;
      }
      // Saved in Neon: only now clear the draft. If this fails, the next submit finds the same PO.
      try {
        await stub.finishSubmit(token);
      } catch {
        console.error(JSON.stringify({ event: "po_draft_not_cleared", org_id: tenant.orgId, user_id: tenant.userId, request_id: tenant.requestId }));
      }
      const lead = saved.already_submitted ? "This draft was already saved as " : "Submitted as ";
      return {
        content: [{ type: "text", text: describePo(saved.po, lead) + `\nNext: approve it with approve_purchase_order (${poLabel(saved.po.po_number)}).` }],
        structuredContent: { ...toPoDetail(saved.po), already_submitted: saved.already_submitted },
      };
    }, { writes: true, scope: SCOPE.write, tenant, checkWith: "list_purchase_orders and view_po_draft" }),
  );
}
