import { beforeAll, describe, expect, it } from "vitest";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { WIDGETS } from "../src/widgets";
import { postMcp, readBody } from "./helpers/mcp";
import { signIn } from "./helpers/sign-in";

// Step 9: the widgets are ui:// resources. These checks need no Neon.
let token = "";
beforeAll(async () => {
  ({ token } = await signIn());
});

type ResourceList = { resources: { uri: string; mimeType?: string }[] };
type ResourceRead = { contents: { uri: string; mimeType?: string; text?: string }[] };

describe("widget resources", () => {
  it("lists every widget as an MCP App resource", async () => {
    const body = await readBody(await postMcp(token, "resources/list"));
    const { resources } = body.result as unknown as ResourceList;
    for (const widget of Object.values(WIDGETS)) {
      expect(resources).toContainEqual(expect.objectContaining({ uri: widget.uri, mimeType: RESOURCE_MIME_TYPE }));
    }
  });

  it("serves each widget as one self-contained HTML page", async () => {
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
    }
  });
});
