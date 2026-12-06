import { beforeAll, describe, expect, it } from "vitest";
import evalSet from "../evals/inventory-prompts.json";
import { WIDGETS } from "../src/widgets";
import { postMcp, readBody } from "./helpers/mcp";
import { signIn } from "./helpers/sign-in";

// Prompt 7: the 25-prompt evaluation (evals/inventory-prompts.json) is run by
// hand in Claude and ChatGPT, so a renamed tool or screen would only show up
// as a confusing FAIL there. This keeps the set honest: every tool, screen and
// prompt it expects exists, and each screen is the one its first tool shows.
// No Neon needed.

type EvalPrompt = { id: string; role: string; prompt: string; tools: string[]; screen: string | null; confirm?: string; prompt_name?: string; smoke?: boolean };
type ToolList = { tools: { name: string; _meta?: { ui?: { resourceUri?: string } } }[] };

const prompts = evalSet.prompts as EvalPrompt[];
const kindOf = new Map<string, string>(Object.values(WIDGETS).map((w) => [w.uri, w.kind]));

let tools: ToolList["tools"] = [];
let promptNames: string[] = [];

beforeAll(async () => {
  const { token } = await signIn("Eval Set Check");
  tools = ((await readBody(await postMcp(token, "tools/list"))).result as unknown as ToolList).tools;
  promptNames = ((await readBody(await postMcp(token, "prompts/list"))).result as unknown as { prompts: { name: string }[] }).prompts.map((p) => p.name);
});

describe("the 25-prompt evaluation set", () => {
  it("has 25 prompts with unique ids, from staff and managers, and five smoke rows", () => {
    expect(prompts).toHaveLength(25);
    expect(new Set(prompts.map((p) => p.id)).size).toBe(25);
    expect(new Set(prompts.map((p) => p.role))).toEqual(new Set(["staff", "manager"]));
    expect(prompts.filter((p) => p.smoke)).toHaveLength(5);
  });

  it("names only tools and prompts the server has", () => {
    const names = new Set(tools.map((t) => t.name));
    for (const p of prompts) {
      for (const tool of p.tools) expect(names, `${p.id}: ${tool}`).toContain(tool);
      if (p.prompt_name) expect(promptNames, p.id).toContain(p.prompt_name);
    }
  });

  it("expects the screen its first tool actually shows (or none)", () => {
    for (const p of prompts) {
      const uri = tools.find((t) => t.name === p.tools[0])?._meta?.ui?.resourceUri;
      const shown = uri ? kindOf.get(uri) : null;
      // A refusal (E14) shows no screen even though its tool can.
      if (p.screen === null && shown) continue;
      expect(shown ?? null, p.id).toBe(p.screen);
    }
  });

  it("covers all four screens and every confirmation the user types", () => {
    expect(new Set(prompts.map((p) => p.screen).filter(Boolean))).toEqual(new Set(Object.values(WIDGETS).map((w) => w.kind)));
    expect(prompts.filter((p) => p.confirm).map((p) => p.tools.at(-1)).sort()).toEqual(
      ["approve_purchase_order", "approve_purchase_order", "cancel_purchase_order", "clear_po_draft", "set_approval_limit"].sort(),
    );
  });
});
