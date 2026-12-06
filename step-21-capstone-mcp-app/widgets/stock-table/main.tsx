import { useEffect, useState } from "react";
import "../shared/base.css";
import { Badge, Button, Card, DataTable, Notice, Tabs, mountWidget, pendingView, type Column } from "../shared/components";
import { formatCount } from "../shared/format";
import type { Product } from "../shared/inventory";
import { firstText, useStockroomApp } from "../shared/use-stockroom-app";

/**
 * STOCK TABLE widget: get_stock_levels' rows, low stock first. The user can
 * switch between all products and low stock only, load more rows, and ask
 * for a reorder form. Every refresh goes back through get_stock_levels, so
 * the server re-checks the company exactly as when the model calls it.
 */
type StockPage = { products: Product[]; low_stock_shown: number; next_cursor: string | null };
type View = "all" | "low";

// Payload budget: at most this many rows before the user is pointed to a search instead.
const MAX_ROWS = 200;

function StockTable() {
  const { app, data, input, error } = useStockroomApp<StockPage>("Stockroom StockTable");
  const [rows, setRows] = useState<Product[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [view, setView] = useState<View>("all");
  const [busy, setBusy] = useState<View | "more" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // A new result from the model replaces the table.
  useEffect(() => {
    if (!data) return;
    setRows(data.products);
    setCursor(data.next_cursor);
    setView(input?.low_only === true ? "low" : "all");
    setProblem(null);
  }, [data, input]);

  async function load(next: View, more: boolean) {
    if (!app) return;
    setBusy(more ? "more" : next);
    setProblem(null);
    try {
      const search = typeof input?.search === "string" ? input.search : undefined;
      const result = await app.callServerTool({
        name: "get_stock_levels",
        arguments: { low_only: next === "low", ...(search ? { search } : {}), ...(more && cursor ? { cursor } : {}) },
      });
      if (result.isError) {
        setProblem(firstText(result.content) ?? "Couldn't load the stock levels.");
        return;
      }
      const page = result.structuredContent as StockPage;
      setRows((current) => (more ? [...current, ...page.products] : page.products));
      setCursor(page.next_cursor);
      setView(next);
    } catch {
      setProblem("Couldn't reach the server. Try again in a moment.");
    } finally {
      setBusy(null);
    }
  }

  // Widget -> conversation: the reorder form is another screen, so ask the model for it.
  function reorder() {
    void app?.sendMessage({ role: "user", content: [{ type: "text", text: "Open the reorder form for what's low on stock." }] });
  }

  const pending = pendingView(error, data, "Loading stock levels…");
  if (pending || !data) return pending;

  const columns: Column<Product>[] = [
    {
      key: "name",
      label: "Product",
      kind: "text",
      render: (p) => (
        <>
          {p.name}
          <span className="sub">{p.sku}</span>
        </>
      ),
    },
    {
      key: "on_hand",
      label: "On hand",
      kind: "count",
      render: (p) => (
        <>
          {formatCount(p.on_hand)} {p.low_stock && <Badge tone="bad">Low</Badge>}
        </>
      ),
    },
    { key: "reorder_point", label: "Reorder at", kind: "count" },
    { key: "reorder_qty", label: "Order qty", kind: "count" },
    { key: "unit", label: "Unit", kind: "text" },
    { key: "supplier", label: "Supplier", kind: "text" },
  ];
  const low = rows.filter((p) => p.low_stock).length;
  const canLoadMore = cursor !== null && rows.length < MAX_ROWS;

  return (
    <Card
      flush
      label="Stock levels"
      title="Stock on hand"
      subtitle={low ? `${formatCount(low)} of ${formatCount(rows.length)} shown are low on stock` : "Nothing shown is low on stock"}
      aside={
        <Tabs
          label="Which products"
          value={view}
          busy={busy === "all" || busy === "low" ? busy : null}
          onChange={(next) => void load(next, false)}
          options={[{ key: "all", label: "All" }, { key: "low", label: "Low stock" }]}
        />
      }
    >
      {rows.length === 0 ? (
        <Notice tone="empty">{view === "low" ? "Nothing is low on stock." : "No products match."}</Notice>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={(p) => p.sku} caption={`${formatCount(rows.length)} products, low stock first`} />
      )}
      {problem && <Notice tone="error">{problem}</Notice>}
      <div className="sr-actions">
        {canLoadMore && (
          <Button onClick={() => void load(view, true)} disabled={busy !== null}>
            {busy === "more" ? "Loading…" : "Load more"}
          </Button>
        )}
        {low > 0 && <Button variant="primary" onClick={reorder}>Reorder low stock</Button>}
      </div>
      {cursor !== null && !canLoadMore && <Notice>More products match. Ask for a product by name to narrow it down.</Notice>}
    </Card>
  );
}

mountWidget(StockTable);
