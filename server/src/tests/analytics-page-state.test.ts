/**
 * The Analytics Breakdown tab keeps what the person chose in the URL, so
 * coming Back from the transactions it opened shows the same view: the date
 * range (this year so far by default) and the Top 10 Merchants category.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { breakdownRange } from "../../../client/src/lib/analyticsRange.js";

const p = (s: string) => new URLSearchParams(s);
const NOW = new Date(2026, 11, 28, 15, 0); // 28 Dec 2026, local time

describe("breakdownRange", () => {
  it("defaults to 1 January this year up to today", () => {
    expect(breakdownRange(p(""), NOW)).toEqual({ from: "2026-01-01", to: "2026-12-28", isDefault: true, allTime: false });
    expect(breakdownRange(p("tab=breakdown&mcat=4"), NOW)).toMatchObject({ from: "2026-01-01", to: "2026-12-28" });
  });

  it("uses today on the person's own calendar, early in the morning too", () => {
    expect(breakdownRange(p(""), new Date(2027, 0, 1, 0, 30))).toMatchObject({ from: "2027-01-01", to: "2027-01-01" });
  });

  it("range=all is every date", () => {
    expect(breakdownRange(p("range=all"), NOW)).toEqual({ from: "", to: "", isDefault: false, allTime: true });
  });

  it("dates in the URL win, and say whether they are the default", () => {
    expect(breakdownRange(p("from=2026-06-01&to=2026-06-30"), NOW)).toEqual({ from: "2026-06-01", to: "2026-06-30", isDefault: false, allTime: false });
    expect(breakdownRange(p("from=2026-01-01&to=2026-12-28"), NOW)).toMatchObject({ isDefault: true });
    expect(breakdownRange(p("from=2026-06-01"), NOW)).toEqual({ from: "2026-06-01", to: "", isDefault: false, allTime: false });
  });
});

describe("Analytics page", () => {
  const src = readFileSync(path.resolve(__dirname, "../../../client/src/pages/Analytics.tsx"), "utf8");

  it("keeps the Top 10 Merchants category in the URL, replacing the entry so Back still leaves the page", () => {
    expect(src).toMatch(/params\.get\("mcat"\)/);
    expect(src).toMatch(/next\.set\("mcat", String\(id\)\);\s*setParams\(next, \{ replace: true \}\)/);
    expect(src).not.toMatch(/useState<number \| null>\(null\);\s*\n\s*\/\/ Default to Shopping/);
  });

  it("offers This year and All time instead of Clear, and clearing both dates means all time", () => {
    expect(src).toMatch(/>This year</);
    expect(src).toMatch(/>All time</);
    expect(src).not.toMatch(/>Clear</);
    expect(src).toMatch(/if \(!merged\.from && !merged\.to\) next\.set\("range", "all"\)/);
  });
});
