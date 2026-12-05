// Number formats shared by the widgets. The data is always US dollars.
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const count = new Intl.NumberFormat("en-US");
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" });

export const formatMoney = (n: number) => money.format(n);
export const formatCount = (n: number) => count.format(n);
/** A change in percent, as the tools send it (12.5 means +12.5%). */
export const formatChange = (pct: number) => percent.format(pct / 100);

/** What a value is, so one table or stat can show any tool's numbers. */
export type ValueKind = "text" | "count" | "number" | "money" | "date";

export function formatValue(value: unknown, kind: ValueKind): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") {
    if (kind === "money") return formatMoney(value);
    if (kind === "count") return formatCount(value);
    if (kind === "number") return decimal.format(value);
  }
  return String(value);
}

/** Numbers line up on the right; everything else on the left. */
export const isNumeric = (kind: ValueKind) => kind === "count" || kind === "number" || kind === "money";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11" -> "Nov 26". */
export function shortMonth(label: string): string {
  const [year, month] = label.split("-");
  const name = MONTHS[Number(month) - 1];
  return name && year ? `${name} ${year.slice(2)}` : label;
}

/** A date range from a tool's input, for a widget's subtitle. */
export function describeRange(input: Record<string, unknown> | null): string {
  const from = typeof input?.from === "string" ? input.from : null;
  const to = typeof input?.to === "string" ? input.to : null;
  if (from && to) return `${from} to ${to}`;
  if (from) return `since ${from}`;
  if (to) return `until ${to}`;
  return "";
}
