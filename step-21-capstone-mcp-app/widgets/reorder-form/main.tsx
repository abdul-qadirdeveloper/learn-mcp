import { useEffect, useMemo, useState } from "react";
import "../shared/base.css";
import "./reorder-form.css";
import { Button, Card, Notice, mountWidget, pendingView } from "../shared/components";
import { formatCount, formatMoney } from "../shared/format";
import type { Product } from "../shared/inventory";
import { firstText, useStockroomApp } from "../shared/use-stockroom-app";

/**
 * REORDER FORM widget: open_reorder_form's catalog and pre-filled lines. The
 * user picks a supplier, checks the products and quantities, and presses
 * Add to PO draft, which calls add_to_po_draft with the user's own token.
 * Pressing the button is the user's decision; nothing is ordered until the
 * draft is submitted and the PO approved.
 */
type LineIn = { sku: string; quantity: number };
type FormData = {
  suppliers: { name: string; lead_time_days: number }[];
  products: Product[];
  more_products: boolean;
  low_stock: { supplier: string | null; lines: LineIn[] }[];
  prefill: { supplier: string | null; lines: LineIn[] };
};
// add_to_po_draft's structuredContent: the draft as it now stands.
type Draft = { supplier: string; lines: { sku: string; name: string; quantity: number; line_total: number }[]; total: number };
type Line = LineIn & { id: number };

let nextId = 1;
const toLines = (lines: LineIn[]): Line[] => (lines.length ? lines : [{ sku: "", quantity: 1 }]).map((l) => ({ ...l, id: nextId++ }));

function ReorderForm() {
  const { app, data, error } = useStockroomApp<FormData>("Stockroom ReorderForm");
  const [supplier, setSupplier] = useState("");
  const [lines, setLines] = useState<Line[]>(toLines([]));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    if (!data) return;
    setSupplier(data.prefill.supplier ?? "");
    setLines(toLines(data.prefill.lines));
    setDraft(null);
    setProblem(null);
  }, [data]);

  const bySku = useMemo(() => new Map(data?.products.map((p) => [p.sku, p]) ?? []), [data]);
  // The chosen supplier's products first, then the rest of the catalog.
  const ordered = useMemo(
    () => [...(data?.products ?? [])].sort((a, b) => Number(b.supplier === supplier) - Number(a.supplier === supplier) || a.name.localeCompare(b.name)),
    [data, supplier],
  );

  function chooseSupplier(name: string) {
    setSupplier(name);
    // Start again from that supplier's low-stock products.
    setLines(toLines(data?.low_stock.find((g) => g.supplier === name)?.lines ?? []));
    setProblem(null);
  }
  const update = (id: number, change: Partial<LineIn>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...change } : l)));

  const filled = lines.filter((l) => l.sku);
  const duplicate = new Set(filled.map((l) => l.sku)).size !== filled.length;
  const estimate = filled.reduce((sum, l) => sum + (bySku.get(l.sku)?.unit_cost ?? 0) * l.quantity, 0);
  const ready = supplier !== "" && filled.length > 0 && !duplicate;

  async function addToDraft() {
    if (!app || !ready || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const result = await app.callServerTool({
        name: "add_to_po_draft",
        arguments: { supplier, lines: filled.map(({ sku, quantity }) => ({ sku, quantity })) },
      });
      if (result.isError) {
        setProblem(firstText(result.content) ?? "The lines weren't added to the draft.");
        return;
      }
      const saved = result.structuredContent as Draft;
      setDraft(saved);
      // Tell the model quietly, so it doesn't add the same lines again.
      await app
        .updateModelContext({ content: [{ type: "text", text: `The user added ${filled.length} line(s) for ${supplier} to their PO draft in the reorder form (draft total ${formatMoney(saved.total)}).` }] })
        .catch(() => {});
    } catch {
      setProblem("Couldn't reach the server. Ask to view the PO draft before trying again, so nothing is added twice.");
    } finally {
      setSaving(false);
    }
  }

  const pending = pendingView(error, data, "Loading the reorder form…");
  if (pending || !data) return pending;

  if (draft) {
    return (
      <Card label="PO draft updated" title={`PO draft for ${draft.supplier}`}>
        <p className="done" role="status">Added to your PO draft. Nothing is ordered until you submit it and it's approved.</p>
        <ul className="summary">
          {draft.lines.map((l) => (
            <li key={l.sku}>{formatCount(l.quantity)} × {l.name} = {formatMoney(l.line_total)}</li>
          ))}
        </ul>
        <div className="footer">
          <span className="estimate">Draft total <strong>{formatMoney(draft.total)}</strong></span>
          <Button variant="primary" onClick={() => void app?.sendMessage({ role: "user", content: [{ type: "text", text: "Show my PO draft so I can submit it." }] })}>
            Review and submit
          </Button>
        </div>
      </Card>
    );
  }

  const lead = data.suppliers.find((s) => s.name === supplier)?.lead_time_days;
  return (
    <form className="sr-card form" aria-label="Reorder form" onSubmit={(e) => e.preventDefault()}>
      <label className="sr-field">
        <span>Supplier</span>
        <select value={supplier} onChange={(e) => chooseSupplier(e.target.value)}>
          <option value="">Choose a supplier…</option>
          {data.suppliers.map((s) => (
            <option key={s.name} value={s.name}>{s.name} · {s.lead_time_days}-day lead time</option>
          ))}
        </select>
      </label>

      <fieldset>
        <legend>Products</legend>
        {lines.map((l, index) => {
          const product = bySku.get(l.sku);
          return (
            <div className="line" key={l.id}>
              <select aria-label={`Product ${index + 1}`} value={l.sku} onChange={(e) => update(l.id, { sku: e.target.value, quantity: bySku.get(e.target.value)?.reorder_qty ?? l.quantity })}>
                <option value="">Choose a product…</option>
                {ordered.map((p) => (
                  <option key={p.sku} value={p.sku}>{p.name} ({p.sku}) · {formatMoney(p.unit_cost)}{p.low_stock ? " · low" : ""}</option>
                ))}
              </select>
              <input
                aria-label={`Quantity ${index + 1}`}
                type="number"
                min={1}
                max={100000}
                value={l.quantity}
                onChange={(e) => update(l.id, { quantity: Math.max(1, Math.min(100_000, Math.trunc(Number(e.target.value) || 1))) })}
              />
              <Button variant="icon" label={`Remove product ${index + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))}>
                ×
              </Button>
              {product && (
                <span className="hint sr-muted sr-small">
                  {formatCount(product.on_hand)} {product.unit} on hand, reorder at {formatCount(product.reorder_point)}
                  {product.supplier && product.supplier !== supplier ? ` · usually from ${product.supplier}` : ""}
                </span>
              )}
            </div>
          );
        })}
        <Button disabled={lines.length >= 50} onClick={() => setLines((ls) => [...ls, ...toLines([])])}>Add product</Button>
      </fieldset>

      {duplicate && <Notice tone="error">Each product can appear only once. Add the quantities together instead.</Notice>}
      {data.more_products && <Notice>Only the first 200 products are listed. Ask in the chat for one that isn't here.</Notice>}
      {problem && <Notice tone="error">{problem}</Notice>}

      <div className="footer">
        <span className="estimate">
          Estimated <strong>{formatMoney(estimate)}</strong>
          {lead !== undefined && <span className="sr-muted sr-small"> · about {lead} days after it's sent</span>}
        </span>
        {/* Never type="submit": a host may sandbox the iframe without allow-forms. */}
        <Button variant="primary" disabled={!ready || saving} onClick={() => void addToDraft()}>
          {saving ? "Adding…" : "Add to PO draft"}
        </Button>
      </div>
    </form>
  );
}

mountWidget(ReorderForm);
