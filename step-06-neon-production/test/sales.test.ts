import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../src/db/client";
import { callTool } from "./helpers/mcp";
import { signIn, type SignedIn } from "./helpers/sign-in";

// These tests call the three sales tools through /mcp, against your real Neon
// dev branch (through the HYPERDRIVE binding, as stockroom_app), with the
// migrations applied. Without .env they are skipped.
//
// Two fresh companies sign in: `seeded` gets a copy of the demo data, `empty`
// gets nothing. Each test checks that a company sees its own rows and nobody
// else's. The seeded copy is deleted again afterwards.
// The owner role, for the test's own seeding and cleanup only. The tools
// themselves go through Hyperdrive as stockroom_app, like the deployed Worker.
const url = env.TEST_OWNER_DATABASE_URL;
const TABLES_PARENT_FIRST = ["categories", "products", "customers", "orders", "order_items"] as const;
const COLUMNS: Record<(typeof TABLES_PARENT_FIRST)[number], string> = {
  categories: "category_id, name",
  products: "product_id, category_id, name, list_price",
  customers: "customer_id, name, email, city",
  orders: "order_number, customer_id, order_date",
  order_items: "order_number, product_id, quantity, unit_price",
};

let seeded: SignedIn;
let empty: SignedIn;

describe.skipIf(!url)("sales tools", () => {
  beforeAll(async () => {
    [seeded, empty] = await Promise.all([signIn("Seeded Co admin"), signIn("Empty Co admin")]);
    // The same copy as scripts/seed-company.mjs, for the seeded test company.
    await withDb(url, async (db) => {
      for (const table of TABLES_PARENT_FIRST) {
        await db.query(
          `insert into ${table} (org_id, ${COLUMNS[table]}) overriding system value
           select $1, ${COLUMNS[table]} from ${table} where org_id = 'demo'`,
          [seeded.orgId],
        );
      }
    });
  });

  afterAll(async () => {
    if (!seeded) return;
    await withDb(url, async (db) => {
      for (const table of [...TABLES_PARENT_FIRST].reverse()) {
        await db.query(`delete from ${table} where org_id = $1`, [seeded.orgId]);
      }
    });
  });

  it("describe_schema shows the tables, the company in every key, and only the caller's row counts", async () => {
    const res = await callTool(seeded.token, "describe_schema");
    const tables = res.result?.structuredContent?.tables as {
      name: string;
      rowsInYourCompany: number;
      primaryKey: string[];
      foreignKeys: { columns: string[]; references: string }[];
    }[];
    expect(tables.map((t) => t.name)).toEqual(["customers", "categories", "products", "orders", "order_items"]);
    const orders = tables.find((t) => t.name === "orders")!;
    expect(orders.primaryKey).toEqual(["org_id", "order_number"]);
    expect(orders.foreignKeys).toEqual([{ columns: ["org_id", "customer_id"], references: "customers", referencedColumns: ["org_id", "customer_id"] }]);
    expect(orders.rowsInYourCompany).toBe(364);

    const forEmpty = await callTool(empty.token, "describe_schema", { table: "orders" });
    expect((forEmpty.result?.structuredContent?.tables as { rowsInYourCompany: number }[])[0]!.rowsInYourCompany).toBe(0);
  });

  it("answer_business_question answers from the caller's company only", async () => {
    const monthly = await callTool(seeded.token, "answer_business_question", { question: "monthly_revenue" });
    const months = monthly.result?.structuredContent?.rows as { month: string; revenue: number }[];
    expect(months).toHaveLength(12);
    expect(months[0]!.month).toBe("2025-12");

    const top = await callTool(seeded.token, "answer_business_question", { question: "top_products", limit: 3 });
    expect(top.result?.structuredContent?.rows).toHaveLength(3);

    const prices = await callTool(seeded.token, "answer_business_question", { question: "price_changes" });
    expect(prices.result?.structuredContent?.rows).toEqual([
      { product: "Power Bank 10000mAh", list_price: 26, lowest_paid: 24.5, highest_paid: 26, lines_at_another_price: expect.any(Number) },
    ]);

    // A company with no sales sees nothing: not the demo's rows, not the seeded company's.
    const none = await callTool(empty.token, "answer_business_question", { question: "top_customers" });
    expect(none.result?.structuredContent?.rows).toEqual([]);
  });

  it("keeps two companies' concurrent answers apart", async () => {
    const [a, b] = await Promise.all([
      callTool(seeded.token, "answer_business_question", { question: "average_order_value" }),
      callTool(empty.token, "answer_business_question", { question: "average_order_value" }),
    ]);
    expect(a.result?.structuredContent?.rows).toEqual([
      { orders: 364, revenue: 113605.25, average_order: expect.any(Number), smallest_order: expect.any(Number), largest_order: expect.any(Number) },
    ]);
    expect((b.result?.structuredContent?.rows as { orders: number }[])[0]!.orders).toBe(0);
  });

  it("compare_designs explains the customer with two cities", async () => {
    const res = await callTool(seeded.token, "compare_designs", { comparison: "customer_cities" });
    const differences = res.result?.structuredContent?.differences as string[];
    expect(differences.join("\n")).toContain("Harbor Street Mart: the spreadsheet says Austin and Round Rock");
    expect(res.result?.structuredContent?.anomaly).toContain("Update anomaly");

    const category = await callTool(seeded.token, "compare_designs", { comparison: "revenue_by_category" });
    expect((category.result?.structuredContent?.differences as string[]).at(-1)).toBe("Total revenue: 113605.25 in the spreadsheet, 113605.25 in the tables.");

    const forEmpty = await callTool(empty.token, "compare_designs", { comparison: "product_catalog" });
    expect((forEmpty.result?.structuredContent?.differences as string[])[0]).toContain("no sales data");
  });

  type Order = { order_number: string; order_date: string; customer: string; customer_email: string; lines: number; units: number; total: number };
  type OrdersPage = { orders: Order[]; total_matching: number; next_cursor: string | null };
  const listOrders = async (token: string, args: Record<string, unknown> = {}) =>
    (await callTool(token, "list_orders", args)).result?.structuredContent as OrdersPage;

  it("list_orders pages through every order exactly once, newest first", async () => {
    const first = await listOrders(seeded.token);
    expect(first.orders).toHaveLength(20);
    expect(first.total_matching).toBe(364);
    expect(first.orders[0]!.order_date).toBe("2026-11-29");
    expect(first.next_cursor).toEqual(expect.any(String));

    const seen: Order[] = [];
    let cursor: string | null = null;
    do {
      const page: OrdersPage = await listOrders(seeded.token, { limit: 50, ...(cursor ? { cursor } : {}) });
      seen.push(...page.orders);
      cursor = page.next_cursor;
    } while (cursor);

    expect(seen).toHaveLength(364);
    expect(new Set(seen.map((o) => o.order_number)).size).toBe(364);
    // Each order sorts after the one before it: date descending, then number descending.
    for (let i = 1; i < seen.length; i++) {
      const [a, b] = [seen[i - 1]!, seen[i]!];
      expect(a.order_date > b.order_date || (a.order_date === b.order_date && a.order_number > b.order_number)).toBe(true);
    }
  });

  it("list_orders filters by date, customer and product", async () => {
    const november = await listOrders(seeded.token, { from: "2026-11-01", to: "2026-11-30", limit: 50 });
    expect(november.orders.length).toBeGreaterThan(0);
    expect(november.orders.every((o) => o.order_date >= "2026-11-01" && o.order_date <= "2026-11-30")).toBe(true);

    const byName = await listOrders(seeded.token, { customer: "harbor", limit: 50 });
    expect(byName.total_matching).toBeGreaterThan(0);
    expect(new Set(byName.orders.map((o) => o.customer))).toEqual(new Set(["Harbor Street Mart"]));
    const byEmail = await listOrders(seeded.token, { customer: "BUYING@harborstreetmart.example", limit: 1 });
    expect(byEmail.total_matching).toBe(byName.total_matching);

    const scanners = await listOrders(seeded.token, { product: "barcode", limit: 50 });
    const everything = await listOrders(seeded.token, { limit: 1 });
    expect(scanners.total_matching).toBeGreaterThan(0);
    expect(scanners.total_matching).toBeLessThan(everything.total_matching);

    // A % is matched literally, not as "anything".
    expect((await listOrders(seeded.token, { customer: "%%" })).total_matching).toBe(0);
  });

  it("list_orders refuses a cursor from another search, and a backwards date range", async () => {
    const first = await listOrders(seeded.token, { customer: "harbor", limit: 5 });
    const reused = await callTool(seeded.token, "list_orders", { customer: "lakeside", cursor: first.next_cursor });
    expect(reused.result?.isError).toBe(true);
    expect(reused.result?.content?.[0]?.text).toContain("doesn't belong to this search");

    const backwards = await callTool(seeded.token, "list_orders", { from: "2026-11-30", to: "2026-11-01" });
    expect(backwards.result?.isError).toBe(true);
    expect(backwards.result?.content?.[0]?.text).toContain("is after");
  });

  it("list_orders shows a company only its own orders", async () => {
    const none = await listOrders(empty.token);
    expect(none).toEqual({ orders: [], total_matching: 0, next_cursor: null });
  });

  type Summary = {
    groups: { label: string; detail: string | null; orders: number; units: number; revenue: number }[];
    groups_not_shown: number;
    totals: { orders: number; units: number; revenue: number };
  };
  const summarize = async (token: string, args: Record<string, unknown>) =>
    (await callTool(token, "get_sales_summary", args)).result?.structuredContent as Summary;
  const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;

  it("get_sales_summary totals by month, oldest first, adding up to the whole", async () => {
    const months = await summarize(seeded.token, { group_by: "month" });
    expect(months.groups.map((g) => g.label)[0]).toBe("2025-12");
    expect(months.groups.at(-1)!.label).toBe("2026-11");
    expect(months.totals).toEqual({ orders: 364, units: expect.any(Number), revenue: 113605.25 });
    expect(sum(months.groups.map((g) => g.revenue))).toBe(113605.25);

    const latestThree = await summarize(seeded.token, { group_by: "month", limit: 3 });
    expect(latestThree.groups.map((g) => g.label)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(latestThree.groups_not_shown).toBe(9);
  });

  it("get_sales_summary ranks products and customers, within a date range", async () => {
    const products = await summarize(seeded.token, { group_by: "product", limit: 50 });
    expect(products.groups).toHaveLength(16);
    expect(products.groups[0]!.revenue).toBeGreaterThanOrEqual(products.groups[1]!.revenue);
    expect(products.groups.find((g) => g.label === "Barcode Scanner")?.detail).toBe("Store Equipment");
    expect(sum(products.groups.map((g) => g.revenue))).toBe(113605.25);

    const top3 = await summarize(seeded.token, { group_by: "customer", from: "2026-11-01", to: "2026-11-30", limit: 3 });
    expect(top3.groups).toHaveLength(3);
    expect(top3.groups_not_shown).toBeGreaterThanOrEqual(0);
    expect(top3.totals.revenue).toBeLessThan(113605.25);
    expect(top3.groups[0]!.detail).toEqual(expect.any(String));

    const none = await summarize(empty.token, { group_by: "customer" });
    expect(none).toEqual({ group_by: "customer", groups: [], groups_not_shown: 0, totals: { orders: 0, units: 0, revenue: 0 } });
  });
});
