// A tiny stand-in host for developing widgets in a normal browser tab, with
// no Claude, ChatGPT, server or database. It loads a built widget into a
// sandboxed iframe exactly as a host does, and talks to it with the standard
// host side of MCP Apps (AppBridge), so the widget code runs unchanged.
//
// Run: npm run widgets:preview, then open the URL it prints.
// Each scenario sends a tool input and result, and answers the widget's
// callServerTool calls from sample data instead of the real server.
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
import type { CallToolResult } from "@modelcontextprotocol/client";

/** A tool result with structured content, as the server sends it. */
const result = (structuredContent: Record<string, unknown>): CallToolResult => ({ content: [{ type: "text", text: "sample" }], structuredContent });
const errorResult = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });
void result;

type Scenario = {
  label: string;
  html: string;
  tool: string;
  input: Record<string, unknown>;
  result: CallToolResult;
  /** Answers the widget's callServerTool calls (the fake server). */
  callTool?: (name: string, args: Record<string, unknown>) => CallToolResult;
};

// Stockroom Inventory's widget scenarios (sample data, no server) are added
// with the widgets in prompt 5.
const scenarios: Record<string, Scenario> = {};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const log = (line: string) => {
  $("log").textContent = `${new Date().toLocaleTimeString()}  ${line}\n${$("log").textContent}`;
};

let bridge: AppBridge | null = null;

async function show(key: string, theme: "light" | "dark") {
  const scenario = scenarios[key];
  if (!scenario) return;
  await bridge?.close().catch(() => {});
  document.documentElement.dataset.theme = theme;

  // Like a host: a sandboxed iframe that may run scripts but has no access
  // to this page, its storage or other origins.
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.title = scenario.label;
  $("stage").replaceChildren(frame);

  bridge = new AppBridge(
    null,
    { name: "Stockroom widget preview", version: "0.9.0" },
    { serverTools: {}, openLinks: {} },
    { hostContext: { theme, displayMode: "inline" } },
  );
  const current = bridge;
  current.oninitialized = () => {
    log(`widget connected; sending ${scenario.tool} input and result`);
    void current.sendToolInput({ arguments: scenario.input });
    void current.sendToolResult(scenario.result);
  };
  current.oncalltool = async (params) => {
    log(`widget called ${params.name} ${JSON.stringify(params.arguments ?? {})}`);
    return scenario.callTool?.(params.name, params.arguments ?? {}) ?? errorResult(`The preview has no sample answer for ${params.name}.`);
  };
  current.onmessage = async (params) => {
    log(`widget sent a chat message: ${JSON.stringify(params.content)}`);
    return {};
  };
  current.onsizechange = ({ height }) => {
    if (height) frame.style.height = `${height}px`;
  };

  // Connect before the page loads, so the widget's first message is heard.
  await current.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
  frame.srcdoc = scenario.html;
}

const select = $<HTMLSelectElement>("scenario");
for (const [key, s] of Object.entries(scenarios)) select.add(new Option(s.label, key));
const themeSelect = $<HTMLSelectElement>("theme");
const rerender = () => void show(select.value, themeSelect.value as "light" | "dark");
select.addEventListener("change", rerender);
themeSelect.addEventListener("change", rerender);
rerender();
