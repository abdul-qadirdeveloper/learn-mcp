import type { CallToolResult } from "@modelcontextprotocol/server";
import { beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../src/server";
import { withErrorHandling } from "../src/tools/errors";
import { callTool, type ToolResponse } from "./helpers/mcp";
import { signIn } from "./helpers/sign-in";

// From step 4 every /mcp request needs a real access token. Each test file
// signs a fresh user in once, through the same OAuth flow Claude uses.
let token = "";
beforeAll(async () => {
  ({ token } = await signIn());
});

describe("stateless /mcp", () => {
  // The factory must build a new McpServer on every call, so nothing about
  // one request can be left behind for the next.
  it("builds a new McpServer for every request", () => {
    const tenant = { userId: "u1", orgId: "o1", orgName: "Test Co", role: "staff" as const, requestId: "r1" };
    expect(createServer(tenant)).not.toBe(createServer(tenant));
  });

  // Input validation happens before the tool runs, so this needs no Neon.
  it("rejects input that breaks the schema with a message the model can act on", async () => {
    const res: ToolResponse = await callTool(token, "invite_member", { email: "not-an-email" });
    expect(res.result?.isError).toBe(true);
    expect(res.result?.content?.[0]?.text ?? "").toContain("email");
  });

  it("turns a database failure into a retryable error without leaking details", async () => {
    const failing = withErrorHandling("get_current_user", async () => {
      throw new Error("connect ECONNREFUSED internal-detail");
    });
    // Step 16: a handler may also answer input_required; this one can only fail.
    const result = (await failing({})) as CallToolResult;
    expect(result.isError).toBe(true);
    const text = result.content[0]?.type === "text" ? result.content[0].text : "";
    expect(text).toContain("Try the same call again");
    expect(text).not.toContain("internal-detail");
  });
});
