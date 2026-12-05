/**
 * Step 19: the headline numbers behind the KPI CARD (get_sales_kpis).
 *
 * Pure helpers (periods and changes, no database) plus one fixed query. The
 * query reads both periods in one round trip, filtered on the company ($1,
 * from the token) as well as by row-level security, like every sales query.
 */

export type Period = { from: string; to: string };
export type CompareTo = "previous_period" | "previous_year" | "none";
export const COMPARE_TO = ["previous_period", "previous_year", "none"] as const satisfies readonly CompareTo[];

const DAY_MS = 86_400_000;
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);

/** The last full calendar month before `today` (UTC): the default period, as in the monthly review skill. */
export function lastFullMonth(today: Date): Period {
  const firstOfThisMonth = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1);
  const lastOfPrevious = new Date(firstOfThisMonth - DAY_MS);
  const firstOfPrevious = new Date(Date.UTC(lastOfPrevious.getUTCFullYear(), lastOfPrevious.getUTCMonth(), 1));
  return { from: toIso(firstOfPrevious), to: toIso(lastOfPrevious) };
}

/** Is the period a whole calendar month (the 1st to its last day)? */
function isWholeMonth({ from, to }: Period): boolean {
  const start = toDate(from);
  const end = toDate(to);
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return start.getUTCDate() === 1 && toIso(end) === toIso(lastDay);
}

/** The same date a year earlier; 29 February becomes 28 February. */
function yearEarlier(iso: string): string {
  const d = toDate(iso);
  const shifted = new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), d.getUTCDate()));
  // Date.UTC rolls 2023-02-29 over to 1 March: step back to the month's last day instead.
  return shifted.getUTCMonth() === d.getUTCMonth() ? toIso(shifted) : toIso(new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth() + 1, 0)));
}

/**
 * The period to compare with, or null for "none".
 *   previous_period: the period just before. For a whole calendar month that
 *     is the whole month before (October for November, even though October
 *     has a day more), because that is what people mean by "vs last month".
 *     Otherwise the same number of days, ending the day before `from`.
 *   previous_year: the same dates a year earlier.
 */
export function comparedPeriod(period: Period, compareTo: CompareTo): Period | null {
  if (compareTo === "none") return null;
  if (compareTo === "previous_year") return { from: yearEarlier(period.from), to: yearEarlier(period.to) };
  if (isWholeMonth(period)) return lastFullMonth(toDate(period.from));
  const days = Math.round((toDate(period.to).getTime() - toDate(period.from).getTime()) / DAY_MS) + 1;
  const end = new Date(toDate(period.from).getTime() - DAY_MS);
  return { from: toIso(new Date(end.getTime() - (days - 1) * DAY_MS)), to: toIso(end) };
}

export type Totals = { orders: number; units: number; revenue: number };
export type Kpi = { value: number; previous: number | null; change_pct: number | null };
export type Kpis = { revenue: Kpi; orders: Kpi; units: Kpi; average_order_value: Kpi };

const round2 = (n: number) => Math.round(n * 100) / 100;
const averageOrder = (t: Totals) => (t.orders === 0 ? 0 : round2(t.revenue / t.orders));

/** Change in percent, one decimal. Null when there is nothing to compare with (no earlier period, or it was zero). */
export function changePct(value: number, previous: number | null): number | null {
  if (previous === null || previous === 0) return null;
  return Math.round(((value - previous) / previous) * 1000) / 10;
}

/** The four KPIs from each period's totals. `previous` is null when there is no comparison. */
export function buildKpis(current: Totals, previous: Totals | null): Kpis {
  const kpi = (value: number, before: number | null): Kpi => ({ value, previous: before, change_pct: changePct(value, before) });
  return {
    revenue: kpi(current.revenue, previous ? previous.revenue : null),
    orders: kpi(current.orders, previous ? previous.orders : null),
    units: kpi(current.units, previous ? previous.units : null),
    average_order_value: kpi(averageOrder(current), previous ? averageOrder(previous) : null),
  };
}

/**
 * Both periods' totals in one query, one row per period that had sales
 * (a period with none returns no row, which the caller reads as zeros).
 *   $1 company (from the token)  $2/$3 the period  $4/$5 the compared period, or null
 * The periods never overlap: the compared one always ends before the period starts.
 */
export const KPI_SQL = `
  with lines as (
    select o.order_number, o.order_date, oi.quantity, oi.unit_price
    from orders o
    join order_items oi on oi.org_id = o.org_id and oi.order_number = o.order_number
    where o.org_id = $1
      and (o.order_date between $2::date and $3::date
           or ($4::date is not null and o.order_date between $4::date and $5::date))
  )
  select case when order_date between $2::date and $3::date then 'current' else 'previous' end as period,
         count(distinct order_number)::int                        as orders,
         coalesce(sum(quantity), 0)::int                          as units,
         coalesce(round(sum(quantity * unit_price), 2), 0)::float8 as revenue
  from lines
  group by 1`;

export type KpiRow = Totals & { period: "current" | "previous" };
export const NO_SALES: Totals = { orders: 0, units: 0, revenue: 0 };
