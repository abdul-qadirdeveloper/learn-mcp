// Sample tool results for the widget preview. They follow each tool's
// outputSchema, so a widget sees exactly the shape the real server sends.
// Made-up data: no real company or customer.
import type { CallToolResult } from "@modelcontextprotocol/client";

type Order = {
  order_number: string;
  order_date: string;
  customer: string;
  customer_email: string;
  lines: number;
  units: number;
  total: number;
};

const customers = [
  ["Harbor Supply Co", "buying@harborsupply.example"],
  ["Northwind Retail", "orders@northwind.example"],
  ["Cedar & Pine Hardware", "hello@cedarpine.example"],
  ["Blue Lake Electronics", "ap@bluelake.example"],
] as const;

function order(i: number): Order {
  const [customer, customer_email] = customers[i % customers.length]!;
  const day = String(28 - (i % 28)).padStart(2, "0");
  return {
    order_number: `SO-${String(10_250 - i).padStart(5, "0")}`,
    order_date: `2026-11-${day}`,
    customer,
    customer_email,
    lines: 1 + (i % 4),
    units: 3 + ((i * 7) % 40),
    total: Math.round((120 + ((i * 397) % 2400)) * 100) / 100,
  };
}

export const ordersPage1 = { orders: Array.from({ length: 20 }, (_, i) => order(i)), total_matching: 45, next_cursor: "page-2" };
export const ordersPage2 = { orders: Array.from({ length: 20 }, (_, i) => order(i + 20)), total_matching: 45, next_cursor: "page-3" };
export const ordersPage3 = { orders: Array.from({ length: 5 }, (_, i) => order(i + 40)), total_matching: 45, next_cursor: null };

const months = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const totals = { orders: 412, units: 5_930, revenue: 186_420.5 };
export const summaries = {
  month: {
    group_by: "month",
    groups: months.map((label, i) => ({ label, detail: null, orders: 25 + ((i * 7) % 18), units: 400 + ((i * 53) % 220), revenue: 11_000 + ((i * 2_137) % 9_000) })),
    groups_not_shown: 0,
    totals,
  },
  product: {
    group_by: "product",
    groups: [
      ["USB-C Charger 65W", "Power"], ["Noise-Cancelling Headphones", "Audio"], ["Portable SSD 1TB", "Storage"],
      ["Wireless Mouse", "Accessories"], ["4K Monitor 27in", "Displays"], ["Bluetooth Speaker", "Audio"],
    ].map(([label, detail], i) => ({ label: label!, detail: detail!, orders: 90 - i * 11, units: 900 - i * 120, revenue: 42_000 - i * 5_900 })),
    groups_not_shown: 6,
    totals,
  },
  customer: {
    group_by: "customer",
    groups: customers.map(([label], i) => ({ label, detail: ["Seattle", "Portland", "Boise", "Tacoma"][i]!, orders: 60 - i * 9, units: 800 - i * 110, revenue: 52_000 - i * 8_300 })),
    groups_not_shown: 0,
    totals,
  },
} satisfies Record<string, Record<string, unknown>>;

export const formChoices = {
  customers: customers.map(([name, email], i) => ({ name, email, city: ["Seattle", "Portland", "Boise", null][i] ?? null })),
  products: summaries.product.groups.map((g, i) => ({ name: g.label, category: g.detail, list_price: [39, 249, 119, 25, 329, 79][i]! })),
  more_customers: false,
  more_products: false,
  prefill: { customer: customers[0][1], items: [{ product: "USB-C Charger 65W", quantity: 10 }] },
};

/** What create_order would answer for the form's arguments, at the sample list prices. */
export function createdOrder(args: Record<string, unknown>) {
  const items = (args.items as { product: string; quantity: number }[]).map((i) => {
    const unit_price = formChoices.products.find((p) => p.name === i.product)?.list_price ?? 0;
    return { product: i.product, quantity: i.quantity, unit_price, line_total: unit_price * i.quantity };
  });
  const buyer = formChoices.customers.find((c) => c.email === args.customer) ?? formChoices.customers[0]!;
  return {
    order_number: "SO-10251",
    order_date: "2026-12-02",
    customer: buyer.name,
    customer_email: buyer.email,
    items,
    total: items.reduce((s, i) => s + i.line_total, 0),
  };
}

// Step 19: the KPI card (get_sales_kpis) and the results table (answer_business_question).
const kpi = (value: number, previous: number | null) => ({
  value,
  previous,
  change_pct: previous ? Math.round(((value - previous) / previous) * 1000) / 10 : null,
});
export const kpis = {
  period: { from: "2026-11-01", to: "2026-11-30" },
  compared_period: { from: "2026-10-01", to: "2026-10-31" },
  compare_to: "previous_period",
  kpis: { revenue: kpi(18_250.4, 16_100), orders: kpi(41, 44), units: kpi(610, 610), average_order_value: kpi(445.13, 365.91) },
};
export const kpisEmpty = {
  period: { from: "2020-01-01", to: "2020-01-31" },
  compared_period: null,
  compare_to: "none",
  kpis: { revenue: kpi(0, null), orders: kpi(0, null), units: kpi(0, null), average_order_value: kpi(0, null) },
};
export const categoryResults = {
  question: "revenue_by_category",
  description: "Revenue and units sold per product category.",
  columns: [
    { name: "category", label: "Category", kind: "text" },
    { name: "units", label: "Units", kind: "count" },
    { name: "revenue", label: "Revenue", kind: "money" },
  ],
  rows: [
    { category: "Audio", units: 1_420, revenue: 61_200.5 },
    { category: "Power", units: 2_010, revenue: 42_115 },
    { category: "Storage", units: 640, revenue: 38_400 },
    { category: "Displays", units: 95, revenue: 31_255 },
  ],
};

/** A tool result as the server returns it: a text summary plus structuredContent. */
export function result(structuredContent: Record<string, unknown>, text = "(text summary for the model)"): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent };
}

export function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}
