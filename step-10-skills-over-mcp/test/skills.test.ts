import { beforeAll, describe, expect, it } from "vitest";
import { digestOf, getSkill, listSkills, readFile, rpc } from "./helpers/skills";
import { signIn } from "./helpers/sign-in";

// Step 10: Skills over MCP. These go through /mcp exactly as a client would:
// skills/list, skills/get, then resources/read for each file.

const SHARED = "skill://stockroom/monthly-sales-review/SKILL.md";

let token = "";
beforeAll(async () => {
  ({ token } = await signIn("Skills Co admin"));
});

describe("the skills extension", () => {
  it("is declared in the server's capabilities", async () => {
    const { result } = await rpc<{ capabilities: { extensions?: Record<string, unknown> } }>(token, "server/discover");
    expect(result?.capabilities.extensions?.["io.modelcontextprotocol/skills"]).toBeDefined();
  });
});

describe("the shared monthly-sales-review skill", () => {
  it("is listed, privately cached, with a complete file manifest", async () => {
    const { result } = await listSkills(token);
    expect(result?.cacheScope).toBe("private");
    const skill = result?.skills.find((s) => s.uri === SHARED);
    expect(skill?.frontmatter.name).toBe("monthly-sales-review");
    expect(skill?.resources.map((r) => r.uri).sort()).toEqual([
      "skill://stockroom/monthly-sales-review/SKILL.md",
      "skill://stockroom/monthly-sales-review/references/widgets.md",
    ]);
  });

  it("every file reads back with the digest and size the manifest promises", async () => {
    const { result } = await getSkill(token, SHARED);
    expect(result?.cacheScope).toBe("private");
    for (const file of result!.skill.resources) {
      const read = await readFile(token, file.uri);
      const text = read.result?.contents[0]?.text ?? "";
      expect(digestOf(text)).toBe(file.digest);
      expect(new TextEncoder().encode(text).byteLength).toBe(file.size);
    }
  });

  it("names only company-scoped tools and holds no company data", async () => {
    const text = (await readFile(token, SHARED)).result?.contents[0]?.text ?? "";
    for (const tool of ["get_sales_summary", "list_orders", "get_company_settings"]) expect(text).toContain(tool);
    expect(text).not.toMatch(/org_id|orgId|company id/i);
  });

  it("refuses an unknown skill or file with invalid params", async () => {
    expect((await getSkill(token, "skill://stockroom/nope/SKILL.md")).error?.code).toBe(-32602);
    expect((await readFile(token, "skill://stockroom/monthly-sales-review/secrets.md")).error).toBeDefined();
  });
});
