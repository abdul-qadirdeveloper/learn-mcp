import { describe, expect, it } from "vitest";
import { buildKpis, changePct, comparedPeriod, lastFullMonth } from "../../src/sales/kpis";

// Step 19: the KPI card's date math and changes, with no database.

describe("get_sales_kpis periods", () => {
  it("defaults to the last full calendar month, in UTC", () => {
    expect(lastFullMonth(new Date("2026-12-05T13:00:00Z"))).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(lastFullMonth(new Date("2026-01-01T00:00:00Z"))).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(lastFullMonth(new Date("2024-03-15T12:00:00Z"))).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  });

  it("compares a calendar month with the whole month before", () => {
    expect(comparedPeriod({ from: "2026-11-01", to: "2026-11-30" }, "previous_period")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(comparedPeriod({ from: "2026-03-01", to: "2026-03-31" }, "previous_period")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("compares any other range with the same number of days just before it", () => {
    // 7 days, 2026-11-10 to 2026-11-16, against 2026-11-03 to 2026-11-09.
    expect(comparedPeriod({ from: "2026-11-10", to: "2026-11-16" }, "previous_period")).toEqual({ from: "2026-11-03", to: "2026-11-09" });
    // A quarter is 92 days here, so the compared range is 92 days too.
    expect(comparedPeriod({ from: "2026-10-01", to: "2026-12-31" }, "previous_period")).toEqual({ from: "2026-07-01", to: "2026-09-30" });
  });

  it("compares with the same dates a year earlier, with 29 February as the 28th", () => {
    expect(comparedPeriod({ from: "2026-11-01", to: "2026-11-30" }, "previous_year")).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    expect(comparedPeriod({ from: "2028-02-01", to: "2028-02-29" }, "previous_year")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });

  it("has no compared period for none", () => {
    expect(comparedPeriod({ from: "2026-11-01", to: "2026-11-30" }, "none")).toBeNull();
  });
});

describe("get_sales_kpis changes", () => {
  it("is a percent with one decimal, and null when there is nothing to compare with", () => {
    expect(changePct(110, 100)).toBe(10);
    expect(changePct(41, 44)).toBe(-6.8);
    expect(changePct(5, 0)).toBeNull();
    expect(changePct(5, null)).toBeNull();
  });

  it("works out the average order value, and zero for a period with no orders", () => {
    const kpis = buildKpis({ orders: 4, units: 10, revenue: 1000 }, { orders: 0, units: 0, revenue: 0 });
    expect(kpis.average_order_value).toEqual({ value: 250, previous: 0, change_pct: null });
    expect(buildKpis({ orders: 0, units: 0, revenue: 0 }, null).average_order_value).toEqual({ value: 0, previous: null, change_pct: null });
  });
});
