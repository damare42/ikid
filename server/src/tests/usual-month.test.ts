/**
 * One "usual month".
 *
 * "What do I save a month?" got three answers: $2,507 on the Planner, $2,641
 * on Analytics and $2,239 on Bills, because each averaged its own window (the
 * last 12, 11 and 6 months), and the browser's Bills counted empty months.
 * Now all three average the same months, the last USUAL_MONTHS finished months
 * with data, and say which months those are. Checked in both builds, on the
 * same statement.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { averagingMonths, USUAL_MONTHS, type MonthTotals } from "../services/scenarios.js";
import { slow } from "./timeouts.js";

const TMP = path.join(os.tmpdir(), `ik-usual-${process.pid}-${Date.now()}`);
fs.mkdirSync(TMP, { recursive: true });
process.env.IKID_DATA_DIR = TMP;
execSync(`npx prisma db push --skip-generate --schema prisma/schema.prisma`, {
  cwd: path.resolve(__dirname, "../.."),
  env: { ...process.env, IKID_DATABASE_URL: "file:" + path.join(TMP, "ikid.db") },
  stdio: "ignore",
});

const { prisma } = await import("../lib/prisma.js");
const { seedDefaults } = await import("../services/seedDefaults.js");
const importService = await import("../services/importService.js");
const { savingsAnalysis } = await import("../services/analyticsService.js");
const { buildProfile } = await import("../services/plannerService.js");
const { billsSummary } = await import("../services/billsService.js");
const demo = await import("../../../client/src/demo/index.js");

/**
 * Eight months of a household, February to September 2026, with pay that
 * rises in June so the window visibly matters. "Today" is 15 October.
 */
function statement(): string {
  const rows = ["Date,Description,Amount"];
  for (let m = 2; m <= 9; m++) {
    const mm = String(m).padStart(2, "0");
    const pay = m >= 6 ? 5200 : 4000;
    rows.push(`${mm}/01/2026,PAYROLL ACME CORP DIRECT DEP,${pay}.00`);
    rows.push(`${mm}/03/2026,RENT PAYMENT ZELLE,-1800.00`);
    rows.push(`${mm}/05/2026,NETFLIX.COM,-15.49`);
    rows.push(`${mm}/12/2026,SAFEWAY #0456,-${300 + m * 10}.25`);
    rows.push(`${mm}/20/2026,PG&E WEB ONLINE,-${90 + m}.10`);
  }
  return rows.join("\n") + "\n";
}

const TODAY = new Date("2026-10-15T15:00:00Z");
afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true });
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
});
afterEach(() => vi.useRealTimers());

const m = (month: string, income: number, expenses: number): MonthTotals =>
  ({ month, income, expenses, savings: income - expenses });

describe("the usual-month window", () => {
  it("is the last six finished months, not the year", () => {
    const series = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
      "2026-07", "2026-08", "2026-09", "2026-10"].map((k) => m(k, 5000, 3000));
    expect(USUAL_MONTHS).toBe(6);
    expect(averagingMonths(series, "2026-10").map((p) => p.month))
      .toEqual(["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"]);
  });

  it("falls back to the newest months there are when the data stopped a while ago", () => {
    const series = [m("2025-01", 4000, 3000), m("2025-02", 4000, 3500), m("2025-03", 0, 0)];
    expect(averagingMonths(series, "2026-10").map((p) => p.month)).toEqual(["2025-01", "2025-02"]);
  });
});

describe("Planner, Analytics and Bills agree", () => {
  it("in both builds, over the same named months", async () => {
    const csv = statement();

    await seedDefaults(prisma);
    const p = await importService.previewCsv("household.csv", csv, null);
    await importService.commitImport(p.filename, p.fileType, p.rows.map((r) => ({
      date: r.date, description: r.description, amount: r.amount, balance: r.balance,
      merchant: r.merchant, categoryId: r.suggestedCategoryId,
    })), null);
    const server = {
      planner: await buildProfile(),
      analytics: await savingsAnalysis(),
      bills: await billsSummary(30),
    };

    vi.resetModules();
    demo.setPersistBackend(demo.memoryBackend());
    await demo.handle("POST", "/api/demo/start-own", undefined);
    const form = new FormData();
    form.append("file", new File([csv], "household.csv", { type: "text/csv" }));
    const bp = (await demo.handle("POST", "/api/imports/preview", form)) as typeof p;
    await demo.handle("POST", "/api/imports/commit", {
      filename: bp.filename, fileType: bp.fileType, accountId: null,
      rows: bp.rows.map((r) => ({
        date: r.date, description: r.description, amount: r.amount, balance: r.balance,
        merchant: r.merchant, categoryId: r.suggestedCategoryId,
      })),
    });
    const get = <T>(url: string) => demo.handle("GET", url, undefined) as Promise<T>;
    const browser = {
      planner: (await get<{ profile: typeof server.planner }>("/api/planner/status")).profile,
      analytics: await get<typeof server.analytics>("/api/analytics/savings"),
      bills: await get<typeof server.bills>("/api/bills?horizon=30"),
    };

    const window = { from: "2026-04", to: "2026-09" };
    for (const [build, x] of Object.entries({ server, browser })) {
      const saved = x.analytics.averageMonthlySavings;
      expect(saved, build).toBeGreaterThan(2000);
      expect(x.planner.avgMonthlySavings, `${build} planner`).toBe(saved);
      expect(x.bills.avgMonthlySurplus, `${build} bills`).toBe(saved);
      expect(x.planner.window, build).toMatchObject({ ...window, months: 6 });
      expect(x.analytics.window, build).toMatchObject({ ...window, months: 6 });
      expect(x.bills.surplusWindow, build).toEqual(window);
    }
    expect(browser.analytics.averageMonthlySavings).toBe(server.analytics.averageMonthlySavings);
  }, slow(60_000));
});

describe("how a page names the months", () => {
  it("reads as a short range, with the count", async () => {
    const { averageOf, fmtMonthRange } = await import("../../../client/src/lib/format.js");
    expect(fmtMonthRange("2026-11", "2026-11")).toBe("Nov 2026");
    expect(fmtMonthRange("2026-04", "2026-09")).toBe("Apr–Sep 2026");
    expect(fmtMonthRange("2025-11", "2026-04")).toBe("Nov 2025–Apr 2026");
    expect(averageOf({ from: "2026-04", to: "2026-09", months: 6 })).toBe("average of Apr–Sep 2026, 6 months");
    expect(averageOf({ from: "2026-11", to: "2026-11", months: 1 })).toBe("average of Nov 2026");
    expect(averageOf(null)).toBe("");
  });
});

describe("one figure for what bills cost a month", () => {
  it("Insights quotes Bills' monthly total, in the browser build", async () => {
    vi.resetModules();
    const d = await import("../../../client/src/demo/index.js");
    d.setPersistBackend(d.memoryBackend());
    await d.handle("POST", "/api/demo/start-own", undefined);
    const form = new FormData();
    form.append("file", new File([statement()], "household.csv", { type: "text/csv" }));
    const bp = (await d.handle("POST", "/api/imports/preview", form)) as {
      filename: string; fileType: string;
      rows: { date: string; description: string; amount: number; balance: number | null; merchant: string; suggestedCategoryId: number | null }[];
    };
    await d.handle("POST", "/api/imports/commit", {
      filename: bp.filename, fileType: bp.fileType, accountId: null,
      rows: bp.rows.map((r) => ({
        date: r.date, description: r.description, amount: r.amount, balance: r.balance,
        merchant: r.merchant, categoryId: r.suggestedCategoryId,
      })),
    });
    const bills = (await d.handle("GET", "/api/bills?horizon=30", undefined)) as { monthlyCommitted: number; bills: unknown[] };
    const insights = (await d.handle("GET", "/api/analytics/insights", undefined)) as { id: string; title: string; detail: string }[];
    const total = insights.find((i) => i.id === "recurring-total");
    expect(bills.monthlyCommitted).toBeGreaterThan(0);
    expect(total?.title).toBe(`$${Math.round(bills.monthlyCommitted).toLocaleString("en-US")}/month in bills`);
    expect(total?.detail).toContain(`${bills.bills.length} repeating`);
  }, slow(60_000));
});
