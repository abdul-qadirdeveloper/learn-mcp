import { beforeAll, describe, expect, it } from "vitest";
import spec from "../evals/dashboard.json";
import { WIDGETS } from "../src/widgets";
import { postMcp, readBody } from "./helpers/mcp";
import { signIn } from "./helpers/sign-in";

// Step 19: the dashboard eval's expectations (evals/dashboard.json) checked
// against the server itself, so a renamed tool or a changed widget link
// breaks this test instead of quietly making the eval wrong. No Neon needed.

type Prompt = { id: string; prompt: string; expect: { tools: string[]; widgets: string[]; skill?: string }; also_ok?: string[] };
type ToolList = { tools: { name: string; _meta?: { ui?: { resourceUri?: string } } }[] };

const prompts = (spec as { prompts: Prompt[] }).prompts;
const kindOf = new Map<string, string>(Object.values(WIDGETS).map((w) => [w.uri, w.kind]));
let widgetOf = new Map<string, string>();

beforeAll(async () => {
  const { token } = await signIn();
  const body = await readBody(await postMcp(token, "tools/list"));
  const { tools } = body.result as unknown as ToolList;
  widgetOf = new Map(tools.map((t) => [t.name, kindOf.get(t._meta?.ui?.resourceUri ?? "") ?? "none"]));
});

describe("dashboard eval prompts", () => {
  it("has 20 prompts with unique ids, covering every widget kind and a no-widget answer", () => {
    expect(prompts).toHaveLength(20);
    expect(new Set(prompts.map((p) => p.id)).size).toBe(20);
    const kinds = new Set(prompts.flatMap((p) => p.expect.widgets));
    expect(kinds).toEqual(new Set(["KPI CARD", "CHART", "TABLE", "FORM", "REPORT", "none"]));
  });

  it("expects only tools the server lists", () => {
    for (const p of prompts) {
      for (const tool of [...p.expect.tools, ...(p.also_ok ?? [])]) expect(widgetOf.has(tool), `${p.id}: ${tool}`).toBe(true);
    }
  });

  it("expects, for each tool, the widget that tool really shows", () => {
    for (const p of prompts) {
      expect(p.expect.widgets, p.id).toEqual(p.expect.tools.map((t) => widgetOf.get(t)));
    }
  });

  it("never shows more than three widgets in one answer, KPI card before chart before table", () => {
    const order = ["KPI CARD", "CHART", "TABLE"];
    for (const p of prompts) {
      expect(p.expect.widgets.length, p.id).toBeLessThanOrEqual(3);
      const ranks = p.expect.widgets.filter((w) => order.includes(w)).map((w) => order.indexOf(w));
      expect(ranks, p.id).toEqual([...ranks].sort((a, b) => a - b));
    }
  });
});
