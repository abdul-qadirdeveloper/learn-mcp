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

/** A tool result as the server returns it: a text summary plus structuredContent. */
export function result(structuredContent: Record<string, unknown>, text = "(text summary for the model)"): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent };
}

export function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}
