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
import kpiDashboardHtml from "../dist/widgets/kpi-dashboard.html?raw";
import poCardHtml from "../dist/widgets/po-card.html?raw";
import reorderFormHtml from "../dist/widgets/reorder-form.html?raw";
import stockTableHtml from "../dist/widgets/stock-table.html?raw";
import {
  confirmationNeeded, discardNeeded, draft, draftFor, submittedFromDraft, errorResult, kpis, poOverdue, poSubmitted, reorderForm, result, stockLow, stockPage1, stockPage2,
} from "./samples";

type Scenario = {
  label: string;
  html: string;
  tool: string;
  input: Record<string, unknown>;
  result: CallToolResult;
  /** Answers the widget's callServerTool calls (the fake server). */
  callTool?: (name: string, args: Record<string, unknown>) => CallToolResult;
};

// Stockroom Inventory's four screens, with sample data and a fake server.
const scenarios: Record<string, Scenario> = {
  stock: {
    label: "Stock table (Load more, Low stock tab)",
    html: stockTableHtml,
    tool: "get_stock_levels",
    input: {},
    result: result(stockPage1),
    callTool: (_name, args) => result(args.low_only ? stockLow : args.cursor ? stockPage2 : stockPage1),
  },
  reorder: {
    label: "Reorder form (Add to PO draft)",
    html: reorderFormHtml,
    tool: "open_reorder_form",
    input: {},
    result: result(reorderForm),
    callTool: (name, args) => (name === "add_to_po_draft" ? draftFor(args) : errorResult(`No sample for ${name}.`)),
  },
  poSubmitted: {
    label: "PO card: submitted (Approve asks to type PO-4)",
    html: poCardHtml,
    tool: "get_purchase_order",
    input: { po_number: 4 },
    result: result(poSubmitted),
    callTool: (name, args) => {
      if (name === "approve_purchase_order") {
        if (!args.confirmation_token) return confirmationNeeded;
        if (String(args.confirm_text).trim().toUpperCase() !== "PO-4") return errorResult("approve_purchase_order was not run: confirm_text wasn't the PO number, PO-4. Nothing was changed.");
        return result({ ...poSubmitted, status: "approved", approved_at: new Date().toISOString() });
      }
      if (name === "cancel_purchase_order") return errorResult("Forbidden (403): only managers of Harbor Coffee Supply can cancel a purchase order, and you are staff.");
      return errorResult(`No sample for ${name}.`);
    },
  },
  poOverdue: {
    label: "PO card: sent and overdue (Receive delivery)",
    html: poCardHtml,
    tool: "get_purchase_order",
    input: { po_number: 2 },
    result: result(poOverdue),
    callTool: (name) =>
      name === "receive_delivery"
        ? result({ ...poOverdue, status: "received", overdue: false, received_at: new Date().toISOString() })
        : errorResult(`No sample for ${name}.`),
  },
  poDraft: {
    label: "PO card: the user's PO draft (Submit, Discard)",
    html: poCardHtml,
    tool: "view_po_draft",
    input: {},
    result: result(draft),
    callTool: (name, args) => {
      if (name === "submit_po_draft") return result(submittedFromDraft);
      if (name === "clear_po_draft") return args.confirmation_token ? result({ cleared: true }) : discardNeeded;
      return errorResult(`No sample for ${name}.`);
    },
  },
  kpis: {
    label: "KPI dashboard",
    html: kpiDashboardHtml,
    tool: "get_inventory_kpis",
    input: {},
    result: result(kpis),
  },
  error: {
    label: "Any screen: the tool failed",
    html: stockTableHtml,
    tool: "get_stock_levels",
    input: {},
    result: errorResult("get_stock_levels failed because the database had a temporary problem. Try again in a moment."),
  },
};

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
