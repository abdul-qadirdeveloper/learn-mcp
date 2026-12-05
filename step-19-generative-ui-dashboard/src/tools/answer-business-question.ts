import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "../tenant";
import { forTenant } from "../db/tenant";
import { QUESTIONS, QUESTION_NAMES } from "../sales/questions";
import { withErrorHandling } from "./errors";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { WIDGETS } from "../widgets";

// The list of questions goes into the schema itself, so the model sees every
// name it may pick and what each one answers.
const questionList = QUESTION_NAMES.map((name) => `${name}: ${QUESTIONS[name].summary}`).join("\n");

const inputSchema = z.object({
  question: z.enum(QUESTION_NAMES).describe(`Which question to answer. One of:\n${questionList}`),
  limit: z
    .number()
    .int("limit must be a whole number.")
    .min(1, "limit must be at least 1.")
    .max(25, "limit can be at most 25.")
    .default(10)
    .describe("For questions that list things (largest_orders, revenue_by_city and so on): how many rows, 1 to 25. Defaults to 10. Ignored by the others."),
});

const outputSchema = z.object({
  question: z.enum(QUESTION_NAMES),
  description: z.string(),
  // Step 19: what each column is, so the results TABLE widget can draw any question.
  columns: z.array(z.object({ name: z.string(), label: z.string(), kind: z.enum(["text", "count", "number", "money", "date"]) })),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
});

export function registerAnswerBusinessQuestion(server: McpServer, databaseUrl: string, tenant: TenantContext): void {
  // Step 19: shows the results TABLE widget with the answer (src/widgets/).
  registerAppTool(
    server,
    "answer_business_question",
    {
      title: "Answer a sales question",
      description:
        "Answer one of seven fixed questions about the signed-in company's sales (revenue by category or city, average order value, a customer's order history, products never sold, price changes, largest orders) from its sales database, and show the answer to the user as a TABLE (in apps that display widgets; others get the same rows as text). Use this for those specific questions, where the user wants exact values. For one period's headline numbers (revenue, orders, average order value, with the change) use get_sales_kpis (a KPI CARD); for trends and rankings (revenue by month, top products, top customers) use get_sales_summary (a CHART); to show or browse individual orders use list_orders. Pick the closest question; if none fits, say which questions you can answer rather than guessing. Amounts are in US dollars. It only reads data, and only this company's.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGETS.resultsTable.uri } },
    },
    withErrorHandling("answer_business_question", async ({ question, limit }: z.infer<typeof inputSchema>) => {
      const { summary, usesLimit, sql, columns } = QUESTIONS[question];
      // Values travel separately from the SQL text ($1, $2), so they can never change the query.
      const params = usesLimit ? [tenant.orgId, limit] : [tenant.orgId];
      const rows = await forTenant({ tenant, databaseUrl }, async (db) => (await db.query(sql, params)).rows, { readOnly: true });

      const result = { question, description: summary, columns: [...columns], rows };
      const text =
        rows.length === 0
          ? `No data for ${question} in ${tenant.orgName}. If the company has no sales yet, there is nothing to report.`
          : `${summary}\n${rows.map((row) => JSON.stringify(row)).join("\n")}`;
      return { content: [{ type: "text", text }], structuredContent: result };
    }, { tenant }),
  );
}
