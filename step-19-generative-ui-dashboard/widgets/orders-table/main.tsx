import { useEffect, useState } from "react";
import "../shared/base.css";
import { Button, Card, DataTable, Notice, mountWidget, pendingView, type Column } from "../shared/components";
import { formatCount } from "../shared/format";
import { firstText, useStockroomApp } from "../shared/use-stockroom-app";

// TABLE widget (orders): list_orders' structuredContent (its outputSchema).
type Order = {
  order_number: string;
  order_date: string;
  customer: string;
  customer_email: string;
  lines: number;
  units: number;
  total: number;
};
type OrdersPage = { orders: Order[]; total_matching: number; next_cursor: string | null };

// Payload budget: list_orders returns at most 50 orders per page, and the
// table stops offering more pages after this many rows, so the iframe stays
// small and the user is pointed back to filters instead of endless scrolling.
const MAX_ROWS = 200;

function OrdersTable() {
  const { app, data, input, error } = useStockroomApp<OrdersPage>("Stockroom OrdersTable");
  const [orders, setOrders] = useState<Order[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  // A new tool result (the model called list_orders again) replaces the table.
  useEffect(() => {
    if (!data) return;
    setOrders(data.orders);
    setCursor(data.next_cursor);
    setMoreError(null);
  }, [data]);

  // Widget -> server: fetch the next page through the host with the SAME
  // filters the model used. The host sends it to our /mcp with the user's
  // own token, so the server re-checks the company exactly as for the model.
  async function loadMore() {
    if (!app || !cursor) return;
    setLoading(true);
    setMoreError(null);
    try {
      const filters = { ...(input ?? {}) };
      delete filters.cursor;
      const result = await app.callServerTool({ name: "list_orders", arguments: { ...filters, cursor } });
      if (result.isError) {
        setMoreError(firstText(result.content) ?? "Couldn't load more orders.");
        return;
      }
      const page = result.structuredContent as OrdersPage;
      setOrders((rows) => [...rows, ...page.orders]);
      setCursor(page.next_cursor);
    } catch {
      setMoreError("Couldn't reach the server. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }

  // Widget -> conversation: ask the model about one order, as if the user typed it.
  function askAbout(order: Order) {
    void app?.sendMessage({
      role: "user",
      content: [{ type: "text", text: `Tell me more about order ${order.order_number} for ${order.customer}.` }],
    });
  }

  const pending = pendingView(error, data, "Loading orders…");
  if (pending || !data) return pending;
  if (orders.length === 0) {
    return (
      <Card>
        <Notice tone="empty">No orders match these filters.</Notice>
      </Card>
    );
  }

  const columns: Column<Order>[] = [
    {
      key: "order_number",
      label: "Order",
      kind: "text",
      render: (o) => (
        <button type="button" className="sr-link" onClick={() => askAbout(o)} title="Ask about this order">
          {o.order_number}
        </button>
      ),
    },
    { key: "order_date", label: "Date", kind: "date" },
    {
      key: "customer",
      label: "Customer",
      kind: "text",
      render: (o) => (
        <>
          {o.customer}
          <span className="sub">{o.customer_email}</span>
        </>
      ),
    },
    { key: "lines", label: "Lines", kind: "count" },
    { key: "units", label: "Units", kind: "count" },
    { key: "total", label: "Total", kind: "money" },
  ];

  const canLoadMore = cursor !== null && orders.length < MAX_ROWS;
  return (
    <Card flush label="Orders">
      <DataTable
        columns={columns}
        rows={orders}
        rowKey={(o) => o.order_number}
        caption={`Showing ${formatCount(orders.length)} of ${formatCount(data.total_matching)} orders, newest first`}
      />
      {moreError && <Notice tone="error">{moreError}</Notice>}
      {canLoadMore && (
        <Button onClick={() => void loadMore()} disabled={loading}>
          {loading ? "Loading…" : "Load more orders"}
        </Button>
      )}
      {cursor !== null && !canLoadMore && <Notice>More orders match. Ask with a date range, customer or product to narrow them down.</Notice>}
    </Card>
  );
}

mountWidget(OrdersTable);
