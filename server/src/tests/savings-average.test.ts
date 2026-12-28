/**
 * "Avg monthly savings" after a first statement.
 *
 * Analytics and Reports averaged the last eleven months, empty ones included.
 * After one statement the browser said "Avg monthly savings $0.00, savings
 * rate 0%" next to a dashboard showing 63%, and the installed app divided the
 * month's savings by eleven. Both now average over the months that have data
 * and are finished (`averagingMonths`), the rule the Planner already used.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { averagingMonths, savingsSummary, type MonthTotals } from "../services/scenarios.js";
import { slow } from "./timeouts.js";

const TMP = path.join(os.tmpdir(), `ik-savings-${process.pid}-${Date.now()}`);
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
const { savingsAnalysis, dashboardSummary } = await import("../services/analyticsService.js");
const demo = await import("../../../client/src/demo/index.js");

const STMT = fs.readFileSync(path.resolve(__dirname, "../../../docs/reviews/2026-12-no-install-app/stmt.csv"), "utf8");

afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true });
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-26T15:00:00Z")); // the statement runs to 27 November
});
afterEach(() => vi.useRealTimers());

type Savings = ReturnType<typeof savingsSummary>;
const m = (month: string, income: number, expenses: number): MonthTotals =>
  ({ month, income, expenses, savings: income - expenses });

describe("which months an average covers", () => {
  it("leaves out months before the data starts, and the month in progress", () => {
    const series = [m("2026-09", 0, 0), m("2026-10", 0, 0), m("2026-11", 6500, 2400), m("2026-12", 0, 120)];
    expect(averagingMonths(series, "2026-12").map((p) => p.month)).toEqual(["2026-11"]);
  });

  it("uses this month when it's the only one with data", () => {
    const series = [m("2026-11", 0, 0), m("2026-12", 3000, 900)];
    expect(averagingMonths(series, "2026-12").map((p) => p.month)).toEqual(["2026-12"]);
  });

  it("keeps a finished month with spending but no income: that's a real month", () => {
    const series = [m("2026-10", 0, 800), m("2026-11", 6500, 2400), m("2026-12", 0, 0)];
    expect(averagingMonths(series, "2026-12").map((p) => p.month)).toEqual(["2026-10", "2026-11"]);
  });

  it("says nothing better than zero when there's no data at all", () => {
    const s = savingsSummary([m("2026-11", 0, 0), m("2026-12", 0, 0)], "2026-12");
    expect(s.averageMonthlySavings).toBe(0);
    expect(s.savingsRate).toBe(0);
  });
});

describe("after one statement, in both builds", () => {
  it("averages November's savings, not November spread over eleven months", async () => {
    // Installed app, on a throwaway database.
    await seedDefaults(prisma);
    const p = await importService.previewCsv("stmt.csv", STMT, null);
    await importService.commitImport(p.filename, p.fileType, p.rows.map((r) => ({
      date: r.date, description: r.description, amount: r.amount, balance: r.balance,
      merchant: r.merchant, categoryId: r.suggestedCategoryId,
    })), null);
    const server = await savingsAnalysis();
    const nov = await dashboardSummary("2026-11");

    // Browser app, same statement.
    vi.resetModules();
    demo.setPersistBackend(demo.memoryBackend());
    await demo.handle("POST", "/api/demo/start-own", undefined);
    const form = new FormData();
    form.append("file", new File([STMT], "stmt.csv", { type: "text/csv" }));
    const bp = (await demo.handle("POST", "/api/imports/preview", form)) as typeof p;
    await demo.handle("POST", "/api/imports/commit", {
      filename: bp.filename, fileType: bp.fileType, accountId: null,
      rows: bp.rows.map((r) => ({
        date: r.date, description: r.description, amount: r.amount, balance: r.balance,
        merchant: r.merchant, categoryId: r.suggestedCategoryId,
      })),
    });
    const browser = (await demo.handle("GET", "/api/analytics/savings", undefined)) as Savings;

    for (const s of [server, browser]) {
      expect(s.monthsAveraged).toBe(1);
      expect(s.averageMonthlySavings).toBe(nov.netSavings);
      expect(s.savingsRate).toBeCloseTo(nov.savingsRate, 4);
      expect(s.highestMonth.month).toBe("2026-11");
      expect(s.avgMonthlyExpenses).toBe(nov.spending);
    }
    expect(nov.netSavings).toBeGreaterThan(4000);
    expect(browser.averageMonthlySavings).toBe(server.averageMonthlySavings);
  }, slow(60_000));
});
