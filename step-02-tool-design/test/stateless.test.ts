import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/server";

// Under the 2026-07-28 spec there is no handshake: every request carries the
// protocol version and client capabilities in params._meta, and repeats the
// method (and tool name) in headers so gateways can route without parsing JSON.
const PROTOCOL_VERSION = "2026-07-28";

function toolRequest(id: number, name: string, args: Record<string, unknown>): Request {
  return new Request("http://example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL_VERSION,
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
        name,
        arguments: args,
      },
    }),
  });
}

type ToolResponse = {
  id: number;
  result?: {
    structuredContent?: Record<string, unknown>;
    content?: { type: string; text?: string }[];
    isError?: boolean;
  };
  error?: unknown;
};

/** Reads a JSON-RPC response sent either as plain JSON or as one SSE event. */
async function readResponse(response: Response): Promise<ToolResponse> {
  const text = await response.text();
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    const data = text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trim())
      .join("");
    return JSON.parse(data) as ToolResponse;
  }
  return JSON.parse(text) as ToolResponse;
}

let nextId = 1000;
async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResponse> {
  const response = await exports.default.fetch(toolRequest(nextId++, name, args));
  expect(response.status).toBe(200);
  const body = await readResponse(response);
  expect(body.error).toBeUndefined();
  return body;
}

describe("stateless /mcp", () => {
  // The factory must build a new McpServer on every call, so nothing about
  // one request can be left behind for the next.
  it("builds a new McpServer for every request", () => {
    expect(createServer()).not.toBe(createServer());
  });

  it("creates, reads, lists and deletes a note through KV", async () => {
    const created = await callTool("create_note", {
      title: "Karachi Foods: price list",
      body: "Called Ali. Wants the new price list by Friday.",
      tag: "call",
    });
    expect(created.result?.isError).toBeFalsy();
    const id = created.result?.structuredContent?.id as string;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    // A separate request (and a separate McpServer) still sees the note,
    // because it lives in KV, not in memory.
    const read = await callTool("get_note", { id });
    expect(read.result?.structuredContent).toMatchObject({
      id,
      title: "Karachi Foods: price list",
      body: "Called Ali. Wants the new price list by Friday.",
      tag: "call",
    });

    const listed = await callTool("list_notes", {});
    const ids = (listed.result?.structuredContent?.notes as { id: string }[]).map((n) => n.id);
    expect(ids).toContain(id);

    const deleted = await callTool("delete_note", { id });
    expect(deleted.result?.structuredContent).toEqual({ id, deleted: true });

    // Gone now: a clear, recoverable error rather than a crash.
    const missing = await callTool("get_note", { id });
    expect(missing.result?.isError).toBe(true);
    expect(missing.result?.content?.[0]?.text).toContain("list_notes");
  });

  it("rejects input that breaks the schema", async () => {
    const badTag = await callTool("create_note", { title: "x", body: "y", tag: "urgent" });
    expect(badTag.result?.isError).toBe(true);
    const badId = await callTool("get_note", { id: "not-an-id" });
    expect(badId.result?.isError).toBe(true);
  });

  it("keeps 20 concurrent create_note calls apart", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `Customer ${i + 1}`);

    // Fire all 20 at once, so they overlap inside the same Worker isolate.
    const created = await Promise.all(
      titles.map((title) => callTool("create_note", { title, body: `Note for ${title}` })),
    );

    for (const [i, res] of created.entries()) {
      expect(res.result?.isError).toBeFalsy();
      const id = res.result?.structuredContent?.id as string;
      const read = await callTool("get_note", { id });
      // Each note holds its own request's data, and nobody else's.
      expect(read.result?.structuredContent).toMatchObject({
        title: titles[i],
        body: `Note for ${titles[i]}`,
        tag: "general",
      });
    }
  });
});
