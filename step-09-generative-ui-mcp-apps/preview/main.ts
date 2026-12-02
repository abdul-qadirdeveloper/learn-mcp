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
import ordersTableHtml from "../dist/widgets/orders-table.html?raw";
import { errorResult, ordersPage1, ordersPage2, ordersPage3, result } from "./samples";

type Scenario = {
  label: string;
  html: string;
  tool: string;
  input: Record<string, unknown>;
  result: CallToolResult;
  /** Answers the widget's callServerTool calls (the fake server). */
  callTool?: (name: string, args: Record<string, unknown>) => CallToolResult;
};

const pages: Record<string, CallToolResult> = { "page-2": result(ordersPage2), "page-3": result(ordersPage3) };

const scenarios: Record<string, Scenario> = {
  orders: {
    label: "OrdersTable: three pages (Load more)",
    html: ordersTableHtml,
    tool: "list_orders",
    input: { limit: 20 },
    result: result(ordersPage1),
    callTool: (_name, args) => pages[String(args.cursor)] ?? errorResult("That cursor doesn't belong to this search."),
  },
  ordersEmpty: {
    label: "OrdersTable: no matches",
    html: ordersTableHtml,
    tool: "list_orders",
    input: { customer: "nobody" },
    result: result({ orders: [], total_matching: 0, next_cursor: null }),
  },
  ordersError: {
    label: "OrdersTable: tool error",
    html: ordersTableHtml,
    tool: "list_orders",
    input: { from: "2026-12-01", to: "2026-01-01" },
    result: errorResult("from must be on or before to."),
  },
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const log = (line: string) => {
  $("log").textContent = `${new Date().toLocaleTimeString()}  ${line}\n${$("log").textContent}`;
};

let bridge: AppBridge | null = null;

async function show(key: string, theme: "light" | "dark") {
  const scenario = scenarios[key]!;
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
