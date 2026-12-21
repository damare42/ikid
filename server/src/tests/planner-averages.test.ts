import { describe, expect, it } from "vitest";
import { profileAverages, type MonthTotals } from "../services/scenarios.js";

const m = (month: string, income: number, expenses: number): MonthTotals => ({
  month, income, expenses, savings: income - expenses,
});

describe("profileAverages: only the month we're in is unfinished", () => {
  it("drops the last month when it is the current month (the server's series)", () => {
    const a = profileAverages([m("2026-10", 6000, 4000), m("2026-11", 6000, 4000), m("2026-12", 100, 900)], "2026-12");
    expect(a.avgMonthlyIncome).toBe(6000);
    expect(a.avgMonthlyExpenses).toBe(4000);
    expect(a.monthsOfData).toBe(2);
  });

  it("keeps the last month when it is finished (the browser's series ends at the latest data)", () => {
    // One imported November statement, looked at in December: the only month
    // of data used to be dropped, and the Planner planned on $0 a month.
    const a = profileAverages([m("2026-09", 0, 0), m("2026-10", 0, 0), m("2026-11", 6500, 2387.99)], "2026-12");
    expect(a.avgMonthlyIncome).toBe(6500);
    expect(a.avgMonthlyExpenses).toBe(2387.99);
    expect(a.savingsRate).toBe(0.63);
    expect(a.monthsOfData).toBe(1);
  });

  it("uses this month's activity when no finished month has any", () => {
    const a = profileAverages([m("2026-11", 0, 0), m("2026-12", 3000, 1000)], "2026-12");
    expect(a.avgMonthlyIncome).toBe(3000);
    expect(a.monthsOfData).toBe(1);
  });

  it("still ignores empty months before the data starts", () => {
    const a = profileAverages([m("2026-08", 0, 0), m("2026-09", 5000, 3000), m("2026-10", 7000, 3000), m("2026-11", 0, 0)], "2026-12");
    expect(a.avgMonthlyIncome).toBe(6000);
    expect(a.monthsOfData).toBe(2);
  });
});
