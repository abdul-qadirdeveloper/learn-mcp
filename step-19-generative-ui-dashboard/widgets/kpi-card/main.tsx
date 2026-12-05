import "../shared/base.css";
import { Card, Notice, Stat, StatGrid, mountWidget, pendingView } from "../shared/components";
import type { ValueKind } from "../shared/format";
import { useStockroomApp } from "../shared/use-stockroom-app";

/**
 * KPI CARD widget (step 19): a period's headline numbers (revenue, orders,
 * units, average order value), each with its change against an earlier
 * period. Shown by get_sales_kpis. It only draws what the tool returned: no
 * calls back to the server, nothing computed but the arrows.
 */

// get_sales_kpis' structuredContent (its outputSchema).
type Kpi = { value: number; previous: number | null; change_pct: number | null };
type Period = { from: string; to: string };
type Kpis = {
  period: Period;
  compared_period: Period | null;
  compare_to: "previous_period" | "previous_year" | "none";
  kpis: { revenue: Kpi; orders: Kpi; units: Kpi; average_order_value: Kpi };
};

// The order the tiles appear in, and how each is formatted.
const TILES: { key: keyof Kpis["kpis"]; label: string; kind: ValueKind }[] = [
  { key: "revenue", label: "Revenue", kind: "money" },
  { key: "orders", label: "Orders", kind: "count" },
  { key: "units", label: "Units", kind: "count" },
  { key: "average_order_value", label: "Average order", kind: "money" },
];

function KpiCard() {
  const { data, error } = useStockroomApp<Kpis>("Stockroom KpiCard");
  const pending = pendingView(error, data, "Loading the numbers…");
  if (pending || !data) return pending;

  const compared = data.compared_period;
  const against = compared ? (data.compare_to === "previous_year" ? "vs a year earlier" : "vs the period before") : undefined;
  return (
    <Card
      label="Key numbers"
      title="Sales at a glance"
      subtitle={`${data.period.from} to ${data.period.to}${compared ? ` · compared with ${compared.from} to ${compared.to}` : ""}`}
    >
      {data.kpis.orders.value === 0 && <Notice tone="empty">No sales in this period.</Notice>}
      <StatGrid>
        {TILES.map((t) => {
          const kpi = data.kpis[t.key];
          return (
            <Stat
              key={t.key}
              label={t.label}
              value={kpi.value}
              kind={t.kind}
              previous={compared ? kpi.previous : undefined}
              changePct={kpi.change_pct}
              against={against}
            />
          );
        })}
      </StatGrid>
    </Card>
  );
}

mountWidget(KpiCard);
