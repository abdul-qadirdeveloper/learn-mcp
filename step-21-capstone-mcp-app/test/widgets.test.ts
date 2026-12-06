import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { WIDGETS } from "../src/widgets";
import { removeCompanyInventory, seedCompanyInventory } from "./helpers/inventory";
import { callTool, postMcp, readBody } from "./helpers/mcp";
import { signIn, type SignedIn } from "./helpers/sign-in";

// Prompt 5: the four screens are ui:// resources. These checks need no Neon.
let token = "";
beforeAll(async () => {
  ({ token } = await signIn());
});

type ResourceList = { resources: { uri: string; mimeType?: string }[] };
type ResourceRead = { contents: { uri: string; mimeType?: string; text?: string }[] };
type ToolList = { tools: { name: string; description?: string; _meta?: { ui?: { resourceUri?: string } } }[] };

// Which tool shows which screen. Every tool that changes a PO answers with the PO card.
const LINKS: Record<string, keyof typeof WIDGETS> = {
  get_stock_levels: "stockTable",
  open_reorder_form: "reorderForm",
  get_purchase_order: "poCard",
  approve_purchase_order: "poCard",
  mark_po_sent: "poCard",
  receive_delivery: "poCard",
  cancel_purchase_order: "poCard",
  get_inventory_kpis: "kpiDashboard",
  // NOTES.md extra 1: the PO draft shows in the PO card, and submitting it answers with the new PO.
  view_po_draft: "poCard",
  submit_po_draft: "poCard",
};

describe("tool to screen links", () => {
  it("each screen's tools point at its ui:// resource and name it in their description", async () => {
    const body = await readBody(await postMcp(token, "tools/list"));
    const { tools } = body.result as unknown as ToolList;
    for (const [name, key] of Object.entries(LINKS)) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?._meta?.ui?.resourceUri, name).toBe(WIDGETS[key].uri);
      expect(tool?.description, name).toContain(WIDGETS[key].kind);
    }
  });

  it("no other tool shows a screen", async () => {
    const body = await readBody(await postMcp(token, "tools/list"));
    const { tools } = body.result as unknown as ToolList;
    const withScreen = tools.filter((t) => t._meta?.ui?.resourceUri).map((t) => t.name).sort();
    expect(withScreen).toEqual(Object.keys(LINKS).sort());
  });
});

describe("widget resources", () => {
  it("lists every screen as an MCP App resource", async () => {
    const body = await readBody(await postMcp(token, "resources/list"));
    const { resources } = body.result as unknown as ResourceList;
    for (const widget of Object.values(WIDGETS)) {
      expect(resources).toContainEqual(expect.objectContaining({ uri: widget.uri, mimeType: RESOURCE_MIME_TYPE }));
    }
  });

  it("serves each screen as one self-contained HTML page", async () => {
    for (const widget of Object.values(WIDGETS)) {
      const body = await readBody(await postMcp(token, "resources/read", { uri: widget.uri }, widget.uri));
      const [content] = (body.result as unknown as ResourceRead).contents;
      expect(content?.mimeType).toBe(RESOURCE_MIME_TYPE);
      const html = content?.text ?? "";
      expect(html).toContain("<!doctype html>");
      // Everything is inlined: the sandbox's default CSP would block any
      // script or stylesheet loaded from another origin.
      expect(html).not.toMatch(/<script[^>]+src=/i);
      expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/i);
      // Payload budget: React and the MCP Apps bridge are about 450 KB; keep each screen under 600 KB.
      expect(html.length, widget.uri).toBeLessThan(600_000);
    }
  });
});

// The model picks a screen by its description, so every description follows one pattern.
describe("screen descriptions", () => {
  const widgets = Object.values(WIDGETS);

  it("has the four screens: stock table, reorder form, PO card and KPI dashboard", () => {
    expect(new Set(widgets.map((w) => w.kind))).toEqual(new Set(["STOCK TABLE", "REORDER FORM", "PO CARD", "KPI DASHBOARD"]));
  });

  it("starts each description with its name, says when to use it, and points to another screen", () => {
    for (const w of widgets) {
      expect(w.description.startsWith(w.kind), w.uri).toBe(true);
      expect(w.description, w.uri).toMatch(/\bUse (for|when)\b/);
      const others = widgets.filter((o) => o.kind !== w.kind).map((o) => o.kind);
      expect(others.some((kind) => w.description.slice(w.kind.length).includes(kind)), w.uri).toBe(true);
    }
  });

  it("gives each screen its own URI", () => {
    expect(new Set(widgets.map((w) => w.uri)).size).toBe(widgets.length);
  });
});

// The reorder form against the Neon dev branch (skipped without .env). A
// widget's callServerTool reaches /mcp with the user's own token, exactly like
// these calls, so it gets the same company checks.
const ownerUrl = env.TEST_OWNER_DATABASE_URL;
describe.skipIf(!ownerUrl)("reorder form", () => {
  let harbor: SignedIn;
  let other: SignedIn;
  beforeAll(async () => {
    [harbor, other] = await Promise.all([signIn("Reorder Harbor"), signIn("Reorder Other")]);
    await seedCompanyInventory(ownerUrl, harbor.orgId, "a", harbor.userId);
  }, 60_000);
  afterAll(async () => {
    if (harbor) await removeCompanyInventory(ownerUrl, harbor.orgId);
  });

  type Form = {
    suppliers: { name: string }[];
    products: { sku: string; low_stock: boolean }[];
    low_stock: { supplier: string | null; lines: { sku: string; quantity: number }[] }[];
    prefill: { supplier: string | null; lines: { sku: string; quantity: number }[] };
  };
  const form = async (t: string, args: Record<string, unknown> = {}) => (await callTool(t, "open_reorder_form", args)).result?.structuredContent as unknown as Form;

  it("pre-fills the supplier with the most low-stock products, at reorder quantities", async () => {
    const f = await form(harbor.token);
    // Set a: espresso (15 left, reorder at 20) is low, from Bluebird Roasters.
    expect(f.low_stock.flatMap((g) => g.lines)).toContainEqual({ sku: "ESP-BEANS-1KG", quantity: 40 });
    expect(f.prefill.supplier).toBe(f.low_stock[0]!.supplier);
    expect(f.prefill.lines).toEqual(f.low_stock[0]!.lines);
  });

  it("starts from the supplier and lines the user named", async () => {
    const f = await form(harbor.token, { supplier: "oakfield dairy", lines: [{ sku: "oat-milk-1l", quantity: 12 }] });
    expect(f.prefill).toEqual({ supplier: "Oakfield Dairy", lines: [{ sku: "OAT-MILK-1L", quantity: 12 }] });
  });

  it("shows another company nothing of this one's, even when it names its supplier", async () => {
    expect(await form(other.token)).toEqual({ suppliers: [], products: [], more_products: false, low_stock: [], prefill: { supplier: null, lines: [] } });
    const named = await callTool(other.token, "open_reorder_form", { supplier: "Oakfield Dairy" });
    expect(named.result?.isError).toBe(true);
  });
});
