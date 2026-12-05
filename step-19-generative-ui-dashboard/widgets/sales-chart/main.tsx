import { useEffect, useState } from "react";
import "../shared/base.css";
import { Card, ColumnChart, Notice, RankedBars, Tabs, mountWidget, pendingView, type Point } from "../shared/components";
import { describeRange, formatCount, formatMoney } from "../shared/format";
import { firstText, useStockroomApp } from "../shared/use-stockroom-app";

// CHART widget: get_sales_summary's structuredContent (its outputSchema).
type Grouping = "month" | "product" | "customer";
type Group = { label: string; detail: string | null; orders: number; units: number; revenue: number };
type Summary = {
  group_by: Grouping;
  groups: Group[];
  groups_not_shown: number;
  totals: { orders: number; units: number; revenue: number };
};

const TABS: { key: Grouping; label: string }[] = [
  { key: "month", label: "By month" },
  { key: "product", label: "By product" },
  { key: "customer", label: "By customer" },
];

function SalesChart() {
  const { app, data, input, error } = useStockroomApp<Summary>("Stockroom SalesChart");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [switching, setSwitching] = useState<Grouping | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  useEffect(() => {
    if (data) setSummary(data);
  }, [data]);

  // Widget -> server: the same question grouped another way. Same date range
  // and limit as the model's call, through the host, with the user's token.
  async function regroup(group_by: Grouping) {
    if (!app || summary?.group_by === group_by) return;
    setSwitching(group_by);
    setSwitchError(null);
    try {
      const result = await app.callServerTool({ name: "get_sales_summary", arguments: { ...(input ?? {}), group_by } });
      if (result.isError) setSwitchError(firstText(result.content) ?? "Couldn't load that view.");
      else setSummary(result.structuredContent as Summary);
    } catch {
      setSwitchError("Couldn't reach the server. Try again in a moment.");
    } finally {
      setSwitching(null);
    }
  }

  const pending = pendingView(error, summary ?? data, "Loading sales…");
  if (pending || !summary) return pending;

  const range = describeRange(input);
  const points: Point[] = summary.groups.map((g) => ({
    label: g.label,
    value: g.revenue,
    detail: g.detail,
    tooltip: `${g.label}: ${formatMoney(g.revenue)}, ${g.orders} orders, ${g.units} units`,
  }));
  const best = points.reduce<Point | null>((a, b) => (a === null || b.value > a.value ? b : a), null);

  return (
    <Card
      label="Sales chart"
      title={<span className="sr-big">{formatMoney(summary.totals.revenue)}</span>}
      subtitle={`${formatCount(summary.totals.orders)} orders · ${formatCount(summary.totals.units)} units${range && ` · ${range}`}`}
      aside={<Tabs label="Group sales" options={TABS} value={summary.group_by} busy={switching} onChange={(k) => void regroup(k)} />}
    >
      {switchError && <Notice tone="error">{switchError}</Notice>}
      {points.length === 0 ? (
        <Notice tone="empty">No sales in this period.</Notice>
      ) : summary.group_by === "month" ? (
        <ColumnChart
          points={points}
          describe={`Revenue per month from ${points[0]!.label} to ${points.at(-1)!.label}. Highest: ${best!.label}, ${formatMoney(best!.value)}.`}
        />
      ) : (
        <RankedBars points={points} />
      )}
      {summary.groups_not_shown > 0 && (
        <Notice>
          {summary.groups_not_shown} more {summary.group_by === "month" ? "earlier months" : `${summary.group_by}s`} not shown; the total includes them.
        </Notice>
      )}
    </Card>
  );
}

mountWidget(SalesChart);
