/**
 * A transaction dated the 1st belongs to that month, in every time zone.
 *
 * Dates are stored as the calendar day at UTC midnight (`new Date("2026-10-01")`).
 * Month windows used to be built in local time (`new Date(2026, 9, 1)`), which
 * is midnight *here*. West of UTC that's after the stored instant, so every
 * transaction on the 1st — rent, salary — fell into the previous month. East
 * of UTC the window opened early and the last day of the previous month leaked in.
 * CI runs in UTC, where the two agree, so nothing caught it.
 *
 * Each case runs against the installed app's services (on a throwaway SQLite
 * database) and the browser version's API, in zones on both sides of UTC.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";

const ORIGINAL_TZ = process.env.TZ;
const TMP = path.join(os.tmpdir(), `ik-months-${process.pid}-${Date.now()}`);
fs.mkdirSync(TMP, { recursive: true });
process.env.IKID_DATA_DIR = TMP;
execSync(`npx prisma db push --skip-generate --schema prisma/schema.prisma`, {
  cwd: path.resolve(__dirname, "../.."),
  env: { ...process.env, IKID_DATABASE_URL: "file:" + path.join(TMP, "ikid.db") },
  stdio: "ignore",
});

const { prisma } = await import("../lib/prisma.js");
const analytics = await import("../services/analyticsService.js");
const { budgetStatus } = await import("../services/budgetService.js");
const netWorth = await import("../services/netWorthService.js");
const { computeGoal } = await import("../services/goalMath.js");
const { transactionRepo } = await import("../repositories/index.js");
const demo = await import("../../../client/src/demo/index.js");

/** One statement straddling October 2026 on both sides. */
const ROWS = [
  { date: "2026-09-30", description: "KROGER #1", amount: -10 },
  { date: "2026-10-01", description: "ACME PAYROLL", amount: 1000 },
  { date: "2026-10-01", description: "KROGER #2", amount: -20 },
  { date: "2026-10-31", description: "KROGER #3", amount: -30 },
  { date: "2026-11-01", description: "KROGER #4", amount: -40 },
];
const OCTOBER = { income: 1000, spending: 50 };

beforeAll(async () => {
  const groceries = await prisma.category.create({ data: { name: "Groceries", type: "expense" } });
  const salary = await prisma.category.create({ data: { name: "Salary", type: "income" } });
  await prisma.budget.create({ data: { categoryId: groceries.id, monthlyLimit: 500 } });
  for (const [i, r] of ROWS.entries()) {
    await prisma.transaction.create({
      data: {
        date: new Date(r.date), description: r.description, amount: r.amount,
        type: r.amount >= 0 ? "credit" : "debit", hash: `h${i}`,
        categoryId: r.amount > 0 ? salary.id : groceries.id,
      },
    });
  }
}, slow(60_000));

afterAll(async () => {
  process.env.TZ = ORIGINAL_TZ;
  await prisma.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** Fills the browser store with the same statement, through its import. */
async function browserWithRows() {
  demo.setPersistBackend(demo.memoryBackend());
  await demo.handle("POST", "/api/demo/start-own", undefined);
  const f = new FormData();
  f.append("file", new File([
    "Date,Description,Amount\n" + ROWS.map((r) => `${r.date},${r.description},${r.amount}`).join("\n"),
  ], "s.csv", { type: "text/csv" }));
  const p = (await demo.handle("POST", "/api/imports/preview", f)) as {
    rows: { date: string; description: string; amount: number }[];
  };
  const cats = (await demo.handle("GET", "/api/categories", undefined)) as { id: number; name: string }[];
  const id = (n: string) => cats.find((c) => c.name === n)!.id;
  await demo.handle("POST", "/api/imports/commit", {
    filename: "s.csv", fileType: "csv", accountId: null,
    rows: p.rows.map((r) => ({ ...r, categoryId: r.amount > 0 ? id("Salary") : id("Groceries") })),
  });
  await demo.handle("PUT", "/api/budgets", { categoryId: id("Groceries"), monthlyLimit: 500 });
}

const get = <T>(url: string) => demo.handle("GET", url, undefined) as Promise<T>;

describe.each(["America/New_York", "America/Los_Angeles", "Pacific/Kiritimati", "UTC"])("in %s", (tz) => {
  beforeEach(() => {
    process.env.TZ = tz;
  });

  it("the time zone is really in effect", () => {
    const offset = new Date("2026-10-01T12:00:00Z").getTimezoneOffset();
    expect(tz === "UTC" ? offset === 0 : offset !== 0).toBe(true);
  });

  describe("installed app", () => {
    it("dashboard for October counts the 1st and the 31st, and nothing either side", async () => {
      const s = await analytics.dashboardSummary("2026-10");
      expect({ income: s.income, spending: s.spending }).toEqual(OCTOBER);
      expect([s.from, s.to]).toEqual(["2026-10-01", "2026-10-31"]);
      expect(s.cashFlow.map((c) => c.date)).toEqual(["2026-10-01", "2026-10-31"]);
    });

    it("monthly series puts each transaction in its own month", async () => {
      const series = await analytics.monthlySeries(24);
      const oct = series.find((p) => p.month === "2026-10");
      expect({ income: oct?.income, spending: oct?.expenses }).toEqual(OCTOBER);
      expect(series.find((p) => p.month === "2026-09")?.expenses).toBe(10);
    });

    it("month breakdown, spending plan and budgets agree", async () => {
      const b = await analytics.monthBreakdown("2026-10");
      expect([b.totalIncome, b.totalExpenses, b.to]).toEqual([1000, 50, "2026-10-31"]);
      const csp = await analytics.cspBreakdown("2026-10");
      expect([csp.income, csp.from, csp.to]).toEqual([1000, "2026-10-01", "2026-10-31"]);
      const budgets = await budgetStatus(2026, 10);
      expect(budgets.find((x) => x.categoryName === "Groceries")?.spent).toBe(50);
    });

    it("a goal due 1 April is six months from mid-October", () => {
      const g = computeGoal({
        targetAmount: 1200, currentSaved: 0, monthlyContribution: 0,
        deadline: new Date("2027-04-01"), now: new Date(2026, 9, 15, 12),
      });
      expect(g.requiredMonthly).toBe(200);
    });

    it("a net-worth value recorded for 1 October is dated 1 October", async () => {
      const a = await netWorth.createAsset({ name: `Car ${tz}`, kind: "vehicle", value: 9000 });
      await netWorth.addSnapshot(a.id, 8500, "2026-10-01");
      expect((await netWorth.assetHistory(a.id)).find((s) => s.value === 8500)?.date).toBe("2026-10-01");
      await netWorth.deleteAsset(a.id);
    });

    it("filtering the transaction list to October shows October", async () => {
      const r = await transactionRepo.list({ from: "2026-10-01", to: "2026-10-31", pageSize: 100 } as never);
      expect(r.items.map((t) => t.date.toISOString().slice(0, 10)).sort())
        .toEqual(["2026-10-01", "2026-10-01", "2026-10-31"]);
    });

    it("the heatmap and the month list use the calendar day", async () => {
      expect((await analytics.heatmap(2026)).map((h) => h.date).sort())
        .toEqual(["2026-09-30", "2026-10-01", "2026-10-31", "2026-11-01"]);
      expect((await analytics.monthActivity()).map((m) => m.key)).toEqual(["2026-09", "2026-10", "2026-11"]);
    });
  });

  describe("browser version", () => {
    it("dashboard, monthly series, breakdown and budgets for October", async () => {
      await browserWithRows();
      const s = await get<{ income: number; spending: number; from: string; to: string }>("/api/analytics/summary?month=2026-10");
      expect({ income: s.income, spending: s.spending }).toEqual(OCTOBER);
      expect([s.from, s.to]).toEqual(["2026-10-01", "2026-10-31"]);

      const series = await get<{ month: string; income: number; expenses: number }[]>("/api/analytics/monthly?months=24");
      const oct = series.find((p) => p.month === "2026-10");
      expect({ income: oct?.income, spending: oct?.expenses }).toEqual(OCTOBER);

      const b = await get<{ totalIncome: number; totalExpenses: number; to: string }>("/api/analytics/month-breakdown?month=2026-10");
      expect([b.totalIncome, b.totalExpenses, b.to]).toEqual([1000, 50, "2026-10-31"]);

      const csp = await get<{ income: number; from: string; to: string }>("/api/analytics/csp?month=2026-10");
      expect([csp.income, csp.from, csp.to]).toEqual([1000, "2026-10-01", "2026-10-31"]);

      const budgets = await get<{ categoryName: string; spent: number }[]>("/api/budgets?year=2026&month=10");
      expect(budgets.find((x) => x.categoryName === "Groceries")?.spent).toBe(50);

      const heat = await get<{ date: string }[]>("/api/analytics/heatmap?year=2026");
      expect(heat.map((h) => h.date).sort()).toEqual(["2026-09-30", "2026-10-01", "2026-10-31", "2026-11-01"]);
    }, slow(30_000));
  });
});
