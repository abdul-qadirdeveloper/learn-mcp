import { useEffect, useState } from "react";
import "../shared/base.css";
import "./po-card.css";
import { Badge, Button, Card, DataTable, Notice, mountWidget, pendingView, type Column, type Tone } from "../shared/components";
import { formatMoney } from "../shared/format";
import { confirmationIn, type PoDetail, type PoStatus } from "../shared/inventory";
import { firstText, useStockroomApp } from "../shared/use-stockroom-app";

/**
 * PO CARD widget: one purchase order, from get_purchase_order or any tool
 * that changes a PO (they all answer in the same shape). Its buttons are the
 * next step for the PO's status. Each calls the same tool the model would,
 * with the user's own token, so the server checks role, limit and company.
 * Approving and cancelling ask the user to type the PO's number first: the
 * host may ask (elicitation), or the server answers "Confirmation needed"
 * and this card shows the box to type it in.
 */
type Action = { tool: string; label: string; variant: "primary" | "secondary"; confirm: boolean };

const NEXT: Record<PoStatus, Action[]> = {
  submitted: [
    { tool: "approve_purchase_order", label: "Approve", variant: "primary", confirm: true },
    { tool: "cancel_purchase_order", label: "Cancel PO", variant: "secondary", confirm: true },
  ],
  approved: [
    { tool: "mark_po_sent", label: "Mark sent to supplier", variant: "primary", confirm: false },
    { tool: "cancel_purchase_order", label: "Cancel PO", variant: "secondary", confirm: true },
  ],
  sent: [
    { tool: "receive_delivery", label: "Receive delivery", variant: "primary", confirm: false },
    { tool: "cancel_purchase_order", label: "Cancel PO", variant: "secondary", confirm: true },
  ],
  received: [],
  cancelled: [],
};

const TONE: Record<PoStatus, Tone> = { submitted: "ask", approved: "busy", sent: "busy", received: "good", cancelled: "bad" };
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "—");

function PoCard() {
  const { app, data, error } = useStockroomApp<PoDetail>("Stockroom PoCard");
  const [po, setPo] = useState<PoDetail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ action: Action; token: string; message: string } | null>(null);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    setPo(data);
    setProblem(null);
    setAsking(null);
  }, [data]);

  async function run(action: Action, confirmation?: { token: string; text: string }) {
    if (!app || !po) return;
    setBusy(action.tool);
    setProblem(null);
    try {
      const result = await app.callServerTool({
        name: action.tool,
        arguments: { po_number: po.po_number, ...(confirmation ? { confirmation_token: confirmation.token, confirm_text: confirmation.text } : {}) },
      });
      const text = firstText(result.content);
      const ask = result.isError ? confirmationIn(text) : null;
      if (ask) {
        // Only the summary sentence is for the user; the rest is for the model.
        const message = (text ?? "").split(" Show the user")[0]!.replace(/^Confirmation needed: nothing has been done yet\. /, "");
        setAsking({ action, token: ask.token, message });
        setTyped("");
        return;
      }
      setAsking(null);
      if (result.isError) {
        setProblem(text ?? `${action.label} didn't work.`);
        return;
      }
      const updated = result.structuredContent as PoDetail;
      setPo(updated);
      await app
        .updateModelContext({ content: [{ type: "text", text: `In the PO card, the user chose "${action.label}" for ${updated.po}: it is now ${updated.status}.` }] })
        .catch(() => {});
    } catch {
      setProblem(`Couldn't reach the server, so ${po.po} may or may not have changed. Ask to show ${po.po} before trying again.`);
    } finally {
      setBusy(null);
    }
  }

  const pending = pendingView(error, po, "Loading the purchase order…");
  if (pending || !po) return pending;

  const columns: Column<PoDetail["items"][number]>[] = [
    { key: "name", label: "Product", kind: "text", render: (i) => (<>{i.name}<span className="sub">{i.sku}</span></>) },
    { key: "quantity", label: "Qty", kind: "count" },
    { key: "unit", label: "Unit", kind: "text" },
    { key: "unit_cost", label: "Unit cost", kind: "money" },
    { key: "line_total", label: "Line total", kind: "money" },
  ];

  return (
    <Card
      label={`Purchase order ${po.po}`}
      title={`${po.po} · ${po.supplier}`}
      subtitle={`Created ${day(po.created_at)}`}
      aside={
        <span>
          <Badge tone={TONE[po.status]}>{po.status}</Badge> {po.overdue && po.status === "sent" && <Badge tone="bad">overdue</Badge>}
        </span>
      }
    >
      <dl className="facts">
        <div><dt>Total</dt><dd className="sr-big">{formatMoney(po.total)}</dd></div>
        <div><dt>Approved</dt><dd>{day(po.approved_at)}</dd></div>
        <div><dt>Sent</dt><dd>{day(po.sent_at)}</dd></div>
        <div><dt>{po.status === "received" ? "Received" : "Expected"}</dt><dd>{po.status === "received" ? day(po.received_at) : po.expected_at ?? "—"}</dd></div>
        {po.reminders_sent > 0 && <div><dt>Reminders sent</dt><dd>{po.reminders_sent} of 3</dd></div>}
      </dl>
      <DataTable columns={columns} rows={po.items} rowKey={(i) => i.sku} caption={`${po.items.length} line(s)`} />
      {/* Typed by people: shown as plain text (React escapes it), never as HTML. */}
      {po.notes && <p className="notes sr-muted">{po.notes}</p>}
      {problem && <Notice tone="error">{problem}</Notice>}
      {asking ? (
        <div className="confirm" role="group" aria-label="Confirm">
          <p>{asking.message}</p>
          <div className="confirm-row">
            <input aria-label={`Type ${po.po} to confirm`} placeholder={`Type ${po.po} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} />
            <Button variant="primary" disabled={typed.trim() === "" || busy !== null} onClick={() => void run(asking.action, { token: asking.token, text: typed })}>
              {busy ? "Working…" : asking.action.label}
            </Button>
            <Button onClick={() => setAsking(null)}>Not now</Button>
          </div>
        </div>
      ) : (
        <div className="sr-actions">
          {NEXT[po.status].map((a) => (
            <Button key={a.tool} variant={a.variant} disabled={busy !== null} onClick={() => void run(a)}>
              {busy === a.tool ? "Working…" : a.label}
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}

mountWidget(PoCard);
