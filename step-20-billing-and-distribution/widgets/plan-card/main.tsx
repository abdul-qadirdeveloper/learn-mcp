import { useState } from "react";
import "../shared/base.css";
import { Badge, Button, Card, Notice, ProgressBar, mountWidget, pendingView } from "../shared/components";
import { formatCount } from "../shared/format";
import { useStockroomApp } from "../shared/use-stockroom-app";

/**
 * PLAN card, a KPI CARD (step 20): the company's plan and this month's usage
 * against its limits, from get_my_plan. It has NO checkout: the upgrade
 * button asks the host to open the server's upgrade link in the browser
 * (the standard MCP Apps openLink request), where the user continues to
 * Stripe's own page. Nothing about payment happens inside this frame, and the
 * widget changes nothing on the server.
 */

// get_my_plan's structuredContent (its outputSchema).
type Meter = { used: number; limit: number };
type MyPlan = {
  company: string;
  plan: { id: "free" | "pro" | "team"; name: string; price_usd: number; status: "active" | "past_due" | "canceled" };
  month: string;
  resets_on: string;
  usage: { calls: Meter; report_units: Meter; import_rows: Meter };
  current_period_end: string | null;
  upgrade: { plan: string; name: string; price_usd: number; link: string | null } | null;
  is_admin: boolean;
};

const METERS: { key: keyof MyPlan["usage"]; label: string }[] = [
  { key: "calls", label: "Tool calls" },
  { key: "report_units", label: "Report units" },
  { key: "import_rows", label: "Imported rows" },
];

function PlanCard() {
  const { app, data, error } = useStockroomApp<MyPlan>("Stockroom PlanCard");
  const [opening, setOpening] = useState<"idle" | "opening" | "failed">("idle");
  const pending = pendingView(error, data, "Loading your plan…");
  if (pending || !data) return pending;

  const full = METERS.some((m) => data.usage[m.key].used >= data.usage[m.key].limit);
  const upgrade = data.upgrade;
  const openUpgrade = async () => {
    if (!app || !upgrade?.link) return;
    setOpening("opening");
    // The host decides how (a new browser tab, after asking the user); the link
    // leads to the server's page and then Stripe's, never into this frame.
    const { isError } = await app.openLink({ url: upgrade.link });
    setOpening(isError ? "failed" : "idle");
  };

  return (
    <Card
      label="Plan and usage"
      title={`${data.plan.name} plan`}
      subtitle={`${data.company} · US$${data.plan.price_usd} a month · resets ${data.resets_on} (UTC)`}
      aside={
        data.plan.status === "past_due" ? <Badge tone="bad">Payment failed</Badge> : full ? <Badge tone="ask">Limit reached</Badge> : <Badge tone="good">Active</Badge>
      }
    >
      {METERS.map((m) => {
        const meter = data.usage[m.key];
        const share = meter.limit > 0 ? Math.min(meter.used / meter.limit, 1) : 1;
        return (
          <ProgressBar
            key={m.key}
            share={share}
            label={m.label}
            text={`${m.label}: ${formatCount(meter.used)} of ${formatCount(meter.limit)} used`}
          />
        );
      })}
      {upgrade && upgrade.link && (
        <div>
          <Button variant="primary" disabled={opening === "opening" || !app} onClick={openUpgrade}>
            {opening === "opening" ? "Opening…" : `Upgrade to ${upgrade.name} (US$${upgrade.price_usd} a month)`}
          </Button>
          <Notice>Opens in your browser. You pay on Stripe's page, never in this chat.</Notice>
          {opening === "failed" && <Notice tone="error">The app couldn't open the link. Ask in the chat for the upgrade link instead.</Notice>}
        </div>
      )}
      {upgrade && !upgrade.link && <Notice>Only an admin of {data.company} can upgrade to {upgrade.name}.</Notice>}
      {!upgrade && <Notice>This is the largest plan.</Notice>}
    </Card>
  );
}

mountWidget(PlanCard);
