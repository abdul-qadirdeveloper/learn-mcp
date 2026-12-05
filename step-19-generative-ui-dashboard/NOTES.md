Live MCP server: https://learn-mcp-step-19.aqma.workers.dev/mcp

# Step 19 notes: the intent-driven sales dashboard (generative UI)

## Branch and commits

Branch `claude/project-thread-izqg1a`, from main at abdd3d8: prompt 1 (copy) 41ecabe, prompt 2 (design, `DASHBOARD.md`) e9729ef, prompt 3 (widget library) 3f90f52, prompt 4 (intents wired to widgets) c4ba73e, prompt 5 (eval) 8f0302f and its results ccbcd64, prompt 6 (this write-up and the polish from the eval) after that.

## What I built

- **A widget library of five kinds:** KPI card, chart, table, form and report. They share one set of components (`widgets/shared/components.tsx`) and one theme (`widgets/shared/base.css`, host CSS variables with light and dark fallbacks), and they show loading, empty and error the same way. Every widget's description starts with its kind and says when to use it and when another kind fits better (`src/widgets/index.ts`, checked by `test/widgets.test.ts`).
- **A new tool, `get_sales_kpis`:** a period's revenue, orders, units and average order value, each with its change against the period before (the whole month before, for a calendar month) or a year earlier. It shows the new KPI card. The date math is in `src/sales/kpis.ts`, with its own unit tests.
- **`answer_business_question` shows a results table** and returns what each column is, so one generic table draws all seven questions.
- **The `monthly-sales-review` skill (1.2.0)** builds a small dashboard: KPI card, then chart, then table, with the rankings as text.
- **No database migration**, so steps 04 to 18 on the shared Production branch are unaffected. 376 tests pass, including the cross-tenant suite, which now also calls `get_sales_kpis`.

The design, with the ten intents and the widgets each one needs, is in `DASHBOARD.md`.

## Deploy

- Production: version d94adf83, deployed 5 December 2026 with `npm run deploy:production -- --secrets-file .dev.vars.production` (shared sign-in database and secret, shared Neon Production branch through the shared Hyperdrive configs, step 19's own queues and Workflow).
- The 5-minute outbox sweep (a cron) is not attached: my Cloudflare Free account has its limit of 5 cron triggers, used by earlier steps. The tools and widgets don't need it; it only re-sends webhook events whose first send failed.
- Staging is not deployed for this step.

## Eval: 20 prompts in Claude and ChatGPT

The prompts are in `evals/dashboard.json`, and my results in `evals/results/2026-12-05-dashboard.md` (scored with `npm run eval:dashboard -- --score`).

| App | Right tools | Right widgets | Both |
| --- | --- | --- | --- |
| Claude | 19/20 (95%) | 20/20 | 19/20 |
| ChatGPT | 20/20 (100%) | 20/20 | 20/20 |

What went wrong, and what I changed:

- **D11 (Claude), "Break down our revenue by product category":** Claude used `get_sales_summary` (by product, which carries each product's category) instead of `answer_business_question`. The chart tool's description now says that revenue by category or by city is not there and names the table tool.
- **D02 (Claude), "Compare November with October":** Claude showed October's numbers until I asked for the comparison. The KPI tool's description now says to call it once with the later period, because the earlier one is compared automatically.
- **D01 (ChatGPT), "How did we do last month?":** ChatGPT drew its own widget of the numbers next to the KPI card until I told it not to. The KPI tool's text answer now says the user already sees the numbers in the card, so the model answers in a sentence instead of drawing them again.

These fixes went live in version a17a76e8 (redeployed 5 December 2026). Rerun of D01, D02 and D11 after the fix: they are working

## Where generative UI worked well

- **Questions that map to one clear view.** Trends (D04, D05), rankings (D06, D07), order lookups (D08 to D10) and fixed questions (D12 to D14) picked the right tool and widget in both apps on the first try. A tool that says which widget it shows ("as a CHART", "as a TABLE") is easy for the model to choose.
- **Composed answers.** The monthly review (D15) and the quick dashboard (D16) came out as KPI card, chart, table in that order in both apps, because the skill and the descriptions fix the order. A fixed dashboard page would show all of that every time, whether or not the user asked.
- **Knowing when not to show a widget.** The policy question (D19) and the product search (D20) were answered in cited text with no widget, which is right: a widget adds nothing to a short answer.
- **The same server in two apps.** Using only the standard MCP Apps bridge, every widget worked in Claude and ChatGPT with no client-specific code, in light and dark.
- **Actions stay with the user.** The order form (D17) let the user press Create order; the model never placed the order itself.

## Where a fixed UI would have been better

- **The numbers people check every day.** A manager who opens the same KPIs every morning is better served by a fixed page (or a pinned report) that loads instantly and always looks the same, than by asking and waiting for the model to choose.
- **Near-duplicate tools.** Where two tools can both answer (revenue by category through the chart's product view, or through the category question), the model sometimes picked the wrong one (D11). A fixed screen has a single "by category" button and can't get it wrong.
- **Comparisons.** "Compare November with October" was read two ways (D02). A fixed screen with a period picker and a "compare with" switch makes the comparison explicit.
- **Clients that add their own UI.** ChatGPT sometimes drew its own chart next to ours (D01), so the answer showed the numbers twice. A fixed UI controls everything on the screen.
- **Repeatable output for others.** The board report (D18) is better as a fixed, approved report (the REPORT widget and the Workflow behind it) than as whatever the model happens to compose that day.

My rule from this step: let the model choose the view for open questions, and give it fixed, well-described building blocks (one widget per kind, at most three per answer, in a fixed order) so its choices stay predictable.

## Submission checklist

- [x] All code for this step is in `step-19-generative-ui-dashboard/`
- [x] No secrets are committed (`.dev.vars.example` only)
- [x] The server is deployed and the `/mcp` URL works
- [x] Tenant isolation: every dashboard tool reads only the caller's company (`forTenant` and row-level security; the cross-tenant suite calls every tool, `get_sales_kpis` included)
- [x] It works in Claude (19/20 in the eval)
- [x] It works in ChatGPT (20/20 in the eval)
- [ ] Screenshots `claude.png` and `chatgpt.png`: two different intents producing two different dashboard widgets
- [ ] Reflection (below)
- [ ] Tagged `step-19-done`, pushed, and the form updated

## Reflection

**What I learned:**
I learned how to let an AI build the right screen on the fly based on what a user asks, instead of forcing people to click through rigid menus. Instead of letting the AI write risky raw HTML from scratch, you give it a small library of safe, pre-approved widgets (like KPI cards, charts, and tables) and let it pick and combine the ones that fit the question. I also learned that security has to live on the server—checking the user's verified login token for tenant isolation and safely rendering data as plain text so malicious scripts can't sneak into the UI.

**What was hard, and how I got past it:**
The trickiest part was getting different AI clients—specifically Claude and ChatGPT—to reliably pick the right widget instead of defaulting to the same one every time, while also keeping the chat fast when pulling heavy quarterly data. I got past this by running real evaluation prompts in both clients to see where the model got confused, tightening up the widget and tool descriptions, and aggregating totals on the server so the widget only receives the lightweight numbers it actually needs to draw.

**What I will learn next on my own:**
Next, I want to explore how to monetize and distribute this MCP server as a real product (moving into Step 20), and dig deeper into designing even cleaner, multi-widget workflows where user clicks inside a widget seamlessly trigger follow-up actions across Durable Objects and background Workflows.