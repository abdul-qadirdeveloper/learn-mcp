import { StrictMode, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { formatChange, formatMoney, formatValue, isNumeric, shortMonth, type ValueKind } from "./format";

/**
 * The Stockroom widget library (step 19): the building blocks every widget
 * is made of. Five widget kinds (KPI card, chart, table, form, report) are
 * each a thin file in widgets/<name>/ that reads a tool result with
 * useStockroomApp and lays these components out. So they share one look
 * (base.css tokens), one way to show loading, empty and error, and the same
 * props: a component gets plain data, never the app or the tool.
 */

/** Mount a widget into the page's #root. Every widget's last line. */
export function mountWidget(Widget: ComponentType): void {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Widget />
    </StrictMode>,
  );
}

// ---------------------------------------------------------------------------
// Frame and states
// ---------------------------------------------------------------------------

type CardProps = {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** Top right: a badge, tabs or a headline number. */
  aside?: ReactNode;
  /** No inner padding, for tables that run to the edge. */
  flush?: boolean;
  label?: string;
  children?: ReactNode;
};

/** The frame every widget sits in. */
export function Card({ title, subtitle, aside, flush, label, children }: CardProps) {
  const head = title || subtitle || aside;
  return (
    <section className={`sr-card${flush ? " flush" : ""}`} aria-label={label}>
      {head && (
        <div className="sr-card-head">
          <div>
            {title && <h1>{title}</h1>}
            {subtitle && <div className="sr-muted">{subtitle}</div>}
          </div>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

type NoticeTone = "info" | "empty" | "error";

/** A one-line message: loading, nothing to show, or a recoverable error. */
export function Notice({ tone = "info", children }: { tone?: NoticeTone; children: ReactNode }) {
  return (
    <p className={`sr-notice ${tone === "error" ? "sr-error" : "sr-muted"}`} role={tone === "error" ? "alert" : undefined}>
      {children}
    </p>
  );
}

/**
 * The state every widget is in before it can draw: the bridge or the tool
 * failed (error), no result yet (loading), or ready. Returns what to show
 * instead of the widget, or null when the data is ready.
 */
export function pendingView(error: string | null, data: unknown, loading: string): ReactNode | null {
  if (error) {
    return (
      <Card>
        <Notice tone="error">{error}</Notice>
      </Card>
    );
  }
  if (data === null || data === undefined) return <Notice>{loading}</Notice>;
  return null;
}

export type Tone = "busy" | "ask" | "good" | "bad";
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="sr-badge" data-tone={tone}>
      {children}
    </span>
  );
}

type ButtonProps = {
  variant?: "secondary" | "primary" | "icon";
  disabled?: boolean;
  label?: string;
  onClick: () => void;
  children: ReactNode;
};
/** Always type="button": a host may sandbox the iframe without allow-forms, and then a form submit never fires. */
export function Button({ variant = "secondary", disabled, label, onClick, children }: ButtonProps) {
  return (
    <button type="button" className="sr-button" data-variant={variant} disabled={disabled} aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}

/** A segmented control: one choice pressed at a time. */
export function Tabs<K extends string>({
  options,
  value,
  busy,
  onChange,
  label,
}: {
  options: { key: K; label: string }[];
  value: K;
  /** The option being loaded, if any; all options wait while it loads. */
  busy: K | null;
  onChange: (key: K) => void;
  label: string;
}) {
  return (
    <div className="sr-tabs" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" aria-pressed={value === o.key} disabled={busy !== null} onClick={() => onChange(o.key)}>
          {busy === o.key ? "Loading…" : o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// KPI card
// ---------------------------------------------------------------------------

export type StatProps = {
  label: string;
  value: number;
  kind: ValueKind;
  /** The same figure for the earlier period, if there is one. */
  previous?: number | null;
  /** Change in percent (12.5 = +12.5%); null when the earlier period had nothing. */
  changePct?: number | null;
  /** What the change is measured against, e.g. "vs Oct 2026". */
  against?: string;
};

/** One headline number, with its change against an earlier period. */
export function Stat({ label, value, kind, previous, changePct, against }: StatProps) {
  const trend = changePct === null || changePct === undefined ? "flat" : changePct > 0 ? "up" : changePct < 0 ? "down" : "flat";
  return (
    <div className="sr-stat">
      <span className="sr-stat-label">{label}</span>
      <span className="sr-stat-value">{formatValue(value, kind)}</span>
      {previous !== undefined && (
        <span className="sr-change" data-trend={trend}>
          {changePct === null || changePct === undefined
            ? `new${against ? ` ${against}` : ""} (was ${formatValue(previous ?? 0, kind)})`
            : `${trend === "up" ? "▲" : trend === "down" ? "▼" : "■"} ${formatChange(changePct)}${against ? ` ${against}` : ""}`}
        </span>
      )}
    </div>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="sr-stats">{children}</div>;
}

// ---------------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------------

export type Column<Row> = {
  key: string;
  label: string;
  kind: ValueKind;
  /** Custom cell content; defaults to the formatted value of row[key]. */
  render?: (row: Row) => ReactNode;
};

type DataTableProps<Row> = {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row, index: number) => string;
  caption: ReactNode;
  /** The first column is the row's header (screen readers announce it per cell). */
  rowHeader?: boolean;
};

/** Rows the user reads and checks: sticky header, numbers right-aligned, scrolls inside the card. */
export function DataTable<Row>({ columns, rows, rowKey, caption, rowHeader = true }: DataTableProps<Row>) {
  return (
    <div className="sr-table-scroll">
      <table className="sr-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={isNumeric(c.kind) ? "num" : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)}>
              {columns.map((c, ci) => {
                const content = c.render ? c.render(row) : formatValue((row as Record<string, unknown>)[c.key], c.kind);
                const className = isNumeric(c.kind) ? "num" : undefined;
                return rowHeader && ci === 0 ? (
                  <th key={c.key} scope="row" className={className}>
                    {content}
                  </th>
                ) : (
                  <td key={c.key} className={className}>
                    {content}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

export type Point = { label: string; value: number; detail?: string | null; tooltip?: string };

/** Values over time as columns, oldest to newest: a hand-drawn SVG, no chart library. */
export function ColumnChart({ points, describe }: { points: Point[]; describe: string }) {
  const width = 640;
  const height = 220;
  const pad = { top: 12, bottom: 28, left: 8, right: 8 };
  const max = Math.max(...points.map((p) => p.value), 1);
  const slot = (width - pad.left - pad.right) / Math.max(points.length, 1);
  const bar = Math.min(48, slot * 0.7);
  const plot = height - pad.top - pad.bottom;
  return (
    <svg className="sr-columns" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={describe}>
      <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="axis" />
      {points.map((p, i) => {
        const h = (p.value / max) * plot;
        const x = pad.left + i * slot + (slot - bar) / 2;
        return (
          <g key={p.label}>
            <rect x={x} y={height - pad.bottom - h} width={bar} height={Math.max(h, 1)} rx={3} className="bar">
              <title>{p.tooltip ?? `${p.label}: ${formatMoney(p.value)}`}</title>
            </rect>
            <text x={x + bar / 2} y={height - 10} textAnchor="middle" className="tick">
              {shortMonth(p.label)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Items biggest first, as labelled horizontal bars (plain HTML, so it reads well to screen readers). */
export function RankedBars({ points, kind = "money" }: { points: Point[]; kind?: ValueKind }) {
  const max = Math.max(...points.map((p) => p.value), 1);
  return (
    <ol className="sr-ranked">
      {points.map((p) => (
        <li key={`${p.label}|${p.detail ?? ""}`}>
          <div className="row">
            <span className="name">
              {p.label}
              {p.detail && <span className="sr-muted"> · {p.detail}</span>}
            </span>
            <span className="sr-num">{formatValue(p.value, kind)}</span>
          </div>
          <div className="sr-track" aria-hidden="true">
            <div className="sr-fill" style={{ width: `${(p.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Progress of background work. share null = total not known yet (a pulse, not a made-up percentage). */
export function ProgressBar({ share, label, text }: { share: number | null; label: string; text: ReactNode }) {
  return (
    <div className="sr-progress">
      <div
        className="sr-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share === null ? undefined : Math.round(share * 100)}
      >
        <div className={`sr-fill${share === null ? " unknown" : ""}`} style={share === null ? undefined : { width: `${Math.max(share * 100, 3)}%` }} />
      </div>
      <span className="sr-muted sr-small">{text}</span>
    </div>
  );
}
