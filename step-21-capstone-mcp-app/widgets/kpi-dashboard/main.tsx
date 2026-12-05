import "../shared/base.css";
import { Button, Card, Stat, StatGrid, mountWidget, pendingView } from "../shared/components";
import { useStockroomApp } from "../shared/use-stockroom-app";

/**
 * KPI DASHBOARD widget: get_inventory_kpis' headline numbers. It draws only
 * what the tool returned, and each follow-up button asks the model for the
 * rows behind a number, so the model picks the next screen.
 */
type Kpis = {
  stock_value: number;
  products: number;
  low_stock: number;
  open_pos: number;
  open_po_value: number;
  awaiting_approval: number;
  overdue_pos: number;
  received_this_month: number;
};

function KpiDashboard() {
  const { app, data, error } = useStockroomApp<Kpis>("Stockroom KpiDashboard");
  const pending = pendingView(error, data, "Loading the stockroom's numbers…");
  if (pending || !data) return pending;

  const ask = (text: string) => void app?.sendMessage({ role: "user", content: [{ type: "text", text }] });
  return (
    <Card label="Stockroom dashboard" title="Stockroom at a glance" subtitle={`${data.products} products in the catalog`}>
      <StatGrid>
        <Stat label="Stock value" value={data.stock_value} kind="money" />
        <Stat label="Low on stock" value={data.low_stock} kind="count" />
        <Stat label="Open POs" value={data.open_pos} kind="count" />
        <Stat label="On order" value={data.open_po_value} kind="money" />
        <Stat label="Awaiting approval" value={data.awaiting_approval} kind="count" />
        <Stat label="Overdue deliveries" value={data.overdue_pos} kind="count" />
        <Stat label="Received this month" value={data.received_this_month} kind="money" />
      </StatGrid>
      <div className="sr-actions">
        {data.low_stock > 0 && <Button onClick={() => ask("Show me what's low on stock.")}>See low stock</Button>}
        {data.awaiting_approval > 0 && <Button onClick={() => ask("Which purchase orders are waiting for approval?")}>See POs to approve</Button>}
        {data.overdue_pos > 0 && <Button onClick={() => ask("Which deliveries are overdue?")}>See overdue deliveries</Button>}
      </div>
    </Card>
  );
}

mountWidget(KpiDashboard);
