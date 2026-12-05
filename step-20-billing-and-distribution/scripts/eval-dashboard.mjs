// Step 19: the dashboard eval (npm run eval:dashboard).
//
// Generative UI is judged by what the user sees, so this eval is run by hand
// in the real apps (Claude and ChatGPT), where widgets actually render. The
// automated Claude API path (npm run evals) can't see widgets and needs an
// API key, so it is not used here.
//
//   npm run eval:dashboard -- --sheet
//       writes evals/results/<date>-dashboard.md: one row per prompt in
//       evals/dashboard.json, with the expected tools and widgets, and empty
//       cells for each app. Paste each prompt into a NEW chat in that app,
//       then fill in what you saw:
//         Tool:   y if the expected tools were called (or an also_ok one), else n
//         Widget: y if the expected widgets appeared, in that order, else n
//         Notes:  what was called and shown when it was an n
//   npm run eval:dashboard -- --score [--file=evals/results/<date>-dashboard.md]
//       reads a filled sheet (the newest one by default) and prints the
//       scores per app: right tools, right widgets, both, and the misses.
//
// Prompts are checked against the server's real tool list and widget links
// by test/dashboard-eval.test.ts, so the expectations can't go stale.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

const SPEC = JSON.parse(readFileSync("evals/dashboard.json", "utf8"));
const APPS = ["Claude", "ChatGPT"];
const RESULTS = "evals/results";
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

// Cells must not break the Markdown table.
const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\n/g, " ");

function expected(p) {
  const tools = p.expect.tools.map((t) => `\`${t}\``).join(" → ");
  const also = p.also_ok?.length ? ` (or ${p.also_ok.map((t) => `\`${t}\``).join(", ")})` : "";
  const skill = p.expect.skill ? `; skill \`${p.expect.skill}\`` : "";
  return { tools: `${tools}${also}${skill}`, widgets: p.expect.widgets.join(" → ") };
}

function sheet() {
  const date = new Date().toISOString().slice(0, 10);
  const head = ["ID", "Prompt", "Expected tools", "Expected widgets", ...APPS.flatMap((a) => [`${a} tool`, `${a} widget`]), "Notes"];
  const lines = [
    `# Dashboard eval, ${date}`,
    "",
    "Server: step 19 production (`https://learn-mcp-step-20.aqma.workers.dev/mcp`). One NEW chat per prompt, connector on, nothing else in the chat.",
    "Fill each app's cells with `y` or `n` (Tool: the expected tools were called; Widget: the expected widgets appeared, in that order). Then run `npm run eval:dashboard -- --score`.",
    "",
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...SPEC.prompts.map((p) => {
      const e = expected(p);
      return `| ${[p.id, cell(p.prompt), cell(e.tools), e.widgets, ...APPS.flatMap(() => [" ", " "]), " "].join(" | ")} |`;
    }),
    "",
  ];
  mkdirSync(RESULTS, { recursive: true });
  const file = `${RESULTS}/${date}-dashboard.md`;
  if (existsSync(file) && !has("--force")) {
    console.error(`${file} already exists (it may hold your results). Add --force to overwrite it.`);
    process.exit(1);
  }
  writeFileSync(file, lines.join("\n"));
  console.log(`Wrote ${file} with ${SPEC.prompts.length} prompts. Fill in the y/n cells, then run with --score.`);
}

function newestSheet() {
  const files = existsSync(RESULTS) ? readdirSync(RESULTS).filter((f) => f.endsWith("-dashboard.md")).sort() : [];
  if (!files.length) throw new Error("No sheet yet: run npm run eval:dashboard -- --sheet first.");
  return `${RESULTS}/${files.at(-1)}`;
}

function score() {
  const file = option("file") ?? newestSheet();
  const rows = readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => /^\|\s*D\d\d\s*\|/.test(l))
    .map((l) => l.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim()));
  const yes = (v) => /^(y|yes|✓|pass)$/i.test(v);
  const filled = (v) => v !== "";
  console.log(`${file}: ${rows.length} prompts`);
  for (const [i, app] of APPS.entries()) {
    const toolCol = 4 + i * 2;
    const widgetCol = toolCol + 1;
    const done = rows.filter((r) => filled(r[toolCol]) && filled(r[widgetCol]));
    if (!done.length) {
      console.log(`  ${app}: not run yet`);
      continue;
    }
    const tools = done.filter((r) => yes(r[toolCol])).length;
    const widgets = done.filter((r) => yes(r[widgetCol])).length;
    const both = done.filter((r) => yes(r[toolCol]) && yes(r[widgetCol])).length;
    const misses = done.filter((r) => !(yes(r[toolCol]) && yes(r[widgetCol]))).map((r) => r[0]);
    const pct = (n) => `${Math.round((n / done.length) * 100)}%`;
    console.log(
      `  ${app}: ${done.length}/${rows.length} run · right tools ${tools} (${pct(tools)}) · right widgets ${widgets} (${pct(widgets)}) · both ${both} (${pct(both)})${misses.length ? ` · misses: ${misses.join(", ")}` : ""}`,
    );
  }
}

if (has("--sheet")) sheet();
else if (has("--score")) score();
else console.log("Use --sheet to write a results sheet, or --score to score a filled one (see the top of this file).");
