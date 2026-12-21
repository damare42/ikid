/**
 * Quarterly investment tracking.
 *
 * The number this exists to protect is the split between what you contributed
 * and what the market did. A 401k going from $94,000 to $102,400 has not
 * "earned" $8,400 if $6,000 of it was payroll deferrals — and reporting it that
 * way is flattering, plausible, and wrong in the same direction every quarter
 * of a bull market. Most of these tests are about that subtraction and the
 * boundaries around it.
 */
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_TYPE_LABELS, INVESTMENT_ACCOUNT_TYPES, PLANNER_BUCKET,
  compareQuarters, lastClosedQuarter, missingQuarters, performanceSeries, plannerBalances,
  previousQuarter, quarterOf, quarterPerformance, quarterRange,
  summariseQuarters, type QuarterKey,
} from "../services/quarterCore.js";

describe("which quarter a date is in", () => {
  it("puts each month in the right one", () => {
    expect(quarterOf("2026-01-15")).toBe("2026-Q1");
    expect(quarterOf("2026-03-31")).toBe("2026-Q1");
    expect(quarterOf("2026-04-01")).toBe("2026-Q2");
    expect(quarterOf("2026-09-30")).toBe("2026-Q3");
    expect(quarterOf("2026-10-01")).toBe("2026-Q4");
    expect(quarterOf("2026-12-31")).toBe("2026-Q4");
  });

  it("reads a date string without going through a local timezone", () => {
    // A Date built from "2026-01-01" is UTC midnight, which is 31 December in
    // New York — the bug that put a January transaction in the previous year
    // elsewhere in this codebase. Strings are parsed by their digits.
    expect(quarterOf("2026-01-01")).toBe("2026-Q1");
    expect(quarterOf("2026-07-01")).toBe("2026-Q3");
  });
});

describe("quarter boundaries", () => {
  it("spans the right dates, including February", () => {
    expect(quarterRange("2026-Q1")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(quarterRange("2026-Q2")).toEqual({ from: "2026-04-01", to: "2026-06-30" });
    expect(quarterRange("2026-Q4")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
  });

  it("gets the last day right in a leap year", () => {
    expect(quarterRange("2024-Q1").to).toBe("2024-03-31");
    expect(quarterRange("2023-Q1").to).toBe("2023-03-31");
  });

  it("walks backwards across a year boundary", () => {
    expect(previousQuarter("2026-Q1")).toBe("2025-Q4");
    expect(previousQuarter("2026-Q3")).toBe("2026-Q2");
  });

  it("sorts chronologically", () => {
    const qs: QuarterKey[] = ["2026-Q2", "2025-Q4", "2026-Q1"];
    expect([...qs].sort(compareQuarters)).toEqual(["2025-Q4", "2026-Q1", "2026-Q2"]);
  });
});

describe("the quarter you are asked to fill in", () => {
  it("is the one that has closed, never the one you are standing in", () => {
    // Asking for Q2's closing balance on 5 May produces a number that is wrong
    // the moment it is saved.
    expect(lastClosedQuarter(new Date("2026-05-05T12:00:00Z"))).toBe("2026-Q1");
    expect(lastClosedQuarter(new Date("2026-04-01T12:00:00Z"))).toBe("2026-Q1");
    expect(lastClosedQuarter(new Date("2026-01-02T12:00:00Z"))).toBe("2025-Q4");
  });
});

describe("growth versus contributions", () => {
  it("does not call your own deposits growth", () => {
    // The whole point. $8,400 of balance change, $6,000 of it your own money.
    const p = quarterPerformance({
      quarter: "2026-Q1", beginning: 94_000, contributed: 6_000, closing: 102_400,
    });
    expect(p.growth).toBe(2_400);
  });

  it("reports a loss when the market takes more than you added", () => {
    const p = quarterPerformance({
      quarter: "2026-Q1", beginning: 50_000, contributed: 3_000, closing: 48_000,
    });
    expect(p.growth).toBe(-5_000);
  });

  it("credits contributions with half a quarter of exposure", () => {
    // Modified Dietz. Payroll deferrals arrive across the quarter, so counting
    // them as present the whole time understates the return and counting them
    // as absent overstates it.
    const p = quarterPerformance({
      quarter: "2026-Q1", beginning: 0, contributed: 1_000, closing: 1_100,
    });
    // $100 of growth on $500 of average exposure, not on $1,000 and not on $0.
    expect(p.returnPct).toBe(20);
  });

  it("refuses to print a return on nothing", () => {
    const p = quarterPerformance({
      quarter: "2026-Q1", beginning: 0, contributed: 0, closing: 0,
    });
    expect(p.returnPct).toBeNull();
  });

  it("handles a withdrawal as a negative contribution", () => {
    const p = quarterPerformance({
      quarter: "2026-Q1", beginning: 20_000, contributed: -5_000, closing: 15_500,
    });
    expect(p.growth).toBe(500);
  });
});

describe("totals across quarters", () => {
  const year = [
    { quarter: "2026-Q1" as QuarterKey, beginning: 90_000, contributed: 6_000, closing: 99_000 },
    { quarter: "2026-Q2" as QuarterKey, beginning: 99_000, contributed: 6_000, closing: 103_000 },
    { quarter: "2026-Q3" as QuarterKey, beginning: 103_000, contributed: 6_000, closing: 115_000 },
  ];

  it("separates the money you saved from the money you made", () => {
    const t = summariseQuarters(year);
    expect(t.contributed).toBe(18_000);
    expect(t.growth).toBe(7_000); // 3,000 + (-2,000) + 6,000
    expect(t.balance).toBe(115_000);
  });

  it("says what share of the balance you put in yourself", () => {
    // The question a rising market makes it easy to stop asking.
    const t = summariseQuarters(year);
    expect(t.contributedShare).toBeCloseTo(18_000 / 115_000, 4);
  });

  it("takes the balance from the latest quarter whatever order it is given", () => {
    const shuffled = [year[2], year[0], year[1]];
    expect(summariseQuarters(shuffled).balance).toBe(115_000);
    expect(summariseQuarters(shuffled).growth).toBe(summariseQuarters(year).growth);
  });

  it("is empty-safe", () => {
    expect(summariseQuarters([])).toEqual({
      contributed: 0, growth: 0, balance: 0, contributedShare: null, unvested: 0,
    });
  });
});

describe("what still needs filling in", () => {
  const today = new Date("2026-05-05T12:00:00Z"); // last closed quarter: 2026-Q1

  it("says nothing when the closed quarters are all recorded", () => {
    // The normal state, and it should be silent rather than nagging.
    expect(missingQuarters(["2026-Q1", "2025-Q4", "2025-Q3", "2025-Q2"], { today })).toEqual([]);
  });

  it("asks for the quarter that just closed", () => {
    expect(missingQuarters(["2025-Q4", "2025-Q3", "2025-Q2"], { today })).toEqual(["2026-Q1"]);
  });

  it("never asks for the quarter in progress", () => {
    expect(missingQuarters([], { today })).not.toContain("2026-Q2");
  });

  it("asks oldest first, so catching up runs forwards", () => {
    // Each quarter's beginning balance is the previous close, so they have to
    // be filled in order for the series to make sense.
    expect(missingQuarters([], { today })).toEqual(["2025-Q2", "2025-Q3", "2025-Q4", "2026-Q1"]);
  });

  it("doesn't demand history from before the account existed", () => {
    expect(missingQuarters([], { today, since: "2025-Q4" })).toEqual(["2025-Q4", "2026-Q1"]);
  });
});

describe("feeding the retirement planner", () => {
  it("maps every account type to a bucket", () => {
    for (const t of INVESTMENT_ACCOUNT_TYPES) {
      expect(PLANNER_BUCKET[t], `${t} has no bucket`).toBeTruthy();
      expect(ACCOUNT_TYPE_LABELS[t], `${t} has no label`).toBeTruthy();
    }
  });

  it("puts 401k and rollover IRA together as pre-tax", () => {
    const b = plannerBalances([
      { type: "401k", balance: 120_000 },
      { type: "rollover-ira", balance: 40_000 },
    ]);
    expect(b.trad).toBe(160_000);
  });

  it("treats vested RSUs as taxable, alongside brokerage", () => {
    // Taxed as income at vest, capital gains after — the planner has no
    // separate concept and should not pretend to.
    const b = plannerBalances([
      { type: "rsu", balance: 30_000 },
      { type: "brokerage", balance: 70_000 },
    ]);
    expect(b.brokerage).toBe(100_000);
  });

  it("takes Roth basis from contributions, not the balance", () => {
    // Load-bearing: the bridge planner spends Roth *basis* before 59½ and
    // cannot touch the earnings. Using the balance would overstate what is
    // reachable early, which is the one number that page exists to get right.
    const b = plannerBalances([{ type: "roth", balance: 80_000, contributed: 52_000 }]);
    expect(b.roth).toBe(80_000);
    expect(b.rothBasis).toBe(52_000);
  });

  it("never reports more basis than balance", () => {
    const b = plannerBalances([{ type: "roth", balance: 40_000, contributed: 90_000 }]);
    expect(b.rothBasis).toBeLessThanOrEqual(b.roth);
  });

  it("keeps the HSA in its own bucket", () => {
    // Not lumped with pre-tax: an HSA is penalty-free only against medical
    // costs before 65, which the bridge calculation depends on.
    const b = plannerBalances([{ type: "hsa", balance: 25_000 }]);
    expect(b.hsa).toBe(25_000);
    expect(b.trad).toBe(0);
  });
});

describe("timezones", () => {
  // The repo bans local-time getters because stored dates are UTC-midnight
  // calendar days: getFullYear() on one returns the previous year for anyone
  // west of Greenwich on 1 January. This is that case, from both input types.
  it("reads a Date by its UTC fields", () => {
    expect(quarterOf(new Date("2026-01-01T00:00:00Z"))).toBe("2026-Q1");
    expect(quarterOf(new Date("2026-12-31T23:59:59Z"))).toBe("2026-Q4");
    expect(quarterOf(new Date("2026-04-01T00:00:00Z"))).toBe("2026-Q2");
  });

  it("agrees with itself across the two input types", () => {
    for (const day of ["2026-01-01", "2026-03-31", "2026-07-01", "2026-12-31"]) {
      expect(quarterOf(day)).toBe(quarterOf(new Date(`${day}T00:00:00Z`)));
    }
  });
});

/**
 * Unvested RSUs.
 *
 * The distinction is not bookkeeping. Unvested shares are a promise
 * conditional on still being employed on a future date — leave, and they
 * evaporate. Counting them as a balance overstates net worth; letting them
 * reach the retirement bridge is worse, because that calculation exists to
 * work out what you can actually spend before 59½.
 *
 * So these tests are mostly about a number *not* appearing somewhere.
 */
describe("unvested shares", () => {
  const q = (p: Partial<QuarterKeyEntry> = {}): QuarterKeyEntry => ({
    quarter: "2026-Q1" as QuarterKey, beginning: 50_000, contributed: 0, closing: 60_000, ...p,
  });
  type QuarterKeyEntry = Parameters<typeof quarterPerformance>[0];

  it("is never added to the closing balance", () => {
    const totals = summariseQuarters([q({ closing: 60_000, unvested: 40_000 })]);
    expect(totals.balance).toBe(60_000);
    expect(totals.unvested).toBe(40_000);
  });

  it("does not count as growth", () => {
    // A bigger promise is not a gain you have made.
    const a = quarterPerformance(q({ closing: 60_000, unvested: 10_000 }));
    const b = quarterPerformance(q({ closing: 60_000, unvested: 90_000 }));
    expect(a.growth).toBe(b.growth);
  });

  it("reports what became yours as the fall in unvested value", () => {
    const p = quarterPerformance(q({ unvested: 30_000 }), 40_000);
    expect(p.vested).toBe(10_000);
  });

  it("says nothing rather than guessing when last quarter's figure is unknown", () => {
    // "Unvested went from unknown to 40,000" supports no conclusion.
    expect(quarterPerformance(q({ unvested: 40_000 })).vested).toBeNull();
    expect(quarterPerformance(q({ unvested: undefined }), 40_000).vested).toBeNull();
  });

  it("never reports negative vesting when a new grant lands", () => {
    // Unvested going *up* is a fresh grant, not negative vesting.
    const p = quarterPerformance(q({ unvested: 90_000 }), 40_000);
    expect(p.vested).toBe(0);
  });

  it("carries the latest unvested figure, not a running sum", () => {
    // It is a balance at a moment, not a flow. Summing it across quarters
    // would invent an enormous number out of the same shares counted repeatedly.
    const totals = summariseQuarters([
      q({ quarter: "2026-Q1" as QuarterKey, unvested: 40_000 }),
      q({ quarter: "2026-Q2" as QuarterKey, beginning: 60_000, closing: 70_000, unvested: 30_000 }),
    ]);
    expect(totals.unvested).toBe(30_000);
  });

  it("is zero for accounts that have none", () => {
    expect(summariseQuarters([q()]).unvested).toBe(0);
  });
});

describe("a performance series threads the previous quarter through", () => {
  it("works out vesting for every quarter after the first", () => {
    const series = performanceSeries([
      { quarter: "2026-Q1", beginning: 0, contributed: 0, closing: 10_000, unvested: 90_000 },
      { quarter: "2026-Q2", beginning: 10_000, contributed: 0, closing: 35_000, unvested: 65_000 },
      { quarter: "2026-Q3", beginning: 35_000, contributed: 0, closing: 60_000, unvested: 40_000 },
    ]);
    expect(series.map((s) => s.vested)).toEqual([null, 25_000, 25_000]);
  });

  it("sorts before pairing, so input order can't invent vesting", () => {
    const entries = [
      { quarter: "2026-Q2" as QuarterKey, beginning: 10_000, contributed: 0, closing: 35_000, unvested: 65_000 },
      { quarter: "2026-Q1" as QuarterKey, beginning: 0, contributed: 0, closing: 10_000, unvested: 90_000 },
    ];
    expect(performanceSeries(entries).map((s) => s.vested)).toEqual([null, 25_000]);
  });
});
