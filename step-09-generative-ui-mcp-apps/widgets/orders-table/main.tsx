import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../shared/base.css";
import { useStockroomApp } from "../shared/use-stockroom-app";

// Step 9, prompt 3: a placeholder that proves the build and the bridge work.
// Prompt 4 turns it into the real OrdersTable for list_orders.
function OrdersTable() {
  const { data, error } = useStockroomApp<{ orders: unknown[] }>("Stockroom OrdersTable");
  if (error) return <p className="sr-error">{error}</p>;
  if (!data) return <p className="sr-muted">Loading orders…</p>;
  return <p className="sr-card">{data.orders.length} orders</p>;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OrdersTable />
  </StrictMode>,
);
