/**
 * The Dashboard's Year view: any calendar year, not only this one to date.
 *
 * On 1–2 January "Year to date" showed zeros — nothing had happened in the new
 * year yet — and there was no way to see the year that had just ended. The
 * view is now `range=year&year=YYYY` (the older `range=ytd` still opens it).
 * A past year is the whole of it, 1 January to 31 December, and finished; the
 * current year is to date, as before. With no year asked for it opens on this
 * year once it has income and spending, else the latest year that does.
 *
 * Each case runs against the installed app over HTTP (throwaway SQLite) and
 * the browser build's API, which must agree.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { slow } from "./timeouts.js";
import type { DashboardSummary } from "@shared/types";
import { resolveYear, yearQuery, yearWindow } from "../services/periodCore.js";

const TMP = path.join(os.tmpdir(), `ik-year-view-${process.pid}-${Date.now()}`);
fs.mkdirSync(TMP, { recursive: true });
process.env.IKID_DATA_DIR = TMP;
execSync(`npx prisma db push --skip-generate --schema prisma/schema.prisma`, {
  cwd: path.resolve(__dirname, "../.."),
  env: { ...process.env, IKID_DATABASE_URL: "file:" + path.join(TMP, "ikid.db") },
  stdio: "ignore",
});

const { createApp } = await import("../app.js");
const { prisma } = await import("../lib/prisma.js");
const demo = await import("../../../client/src/demo/index.js");

/** 2025 and 2026 with both sides of the ledger; 2027 only a coffee on New Year's Day. */
const ROWS = [
  { date: "2025-06-15", description: "ACME PAYROLL 2025", amount: 900, category: "Salary" },
  { date: "2025-06-16", description: "KROGER 2025", amount: -100, category: "Groceries" },
  { date: "2026-01-01", description: "ACME PAYROLL JAN", amount: 1000, category: "Salary" },
  { date: "2026-03-10", description: "KROGER MAR", amount: -200, category: "Groceries" },
  { date: "2026-07-01", description: "ACME PAYROLL JUL", amount: 1500, category: "Salary" },
  { date: "2026-07-02", description: "NETFLIX", amount: -15.5, category: "Entertainment" },
  { date: "2026-12-31", description: "KROGER NYE", amount: -84.5, category: "Groceries" },
  { date: "2027-01-01", description: "STARBUCKS", amount: -6.25, category: "Entertainment" },
];
const CATEGORIES = [
  { name: "Salary", type: "income" },
  { name: "Groceries", type: "expense" },
  { name: "Entertainment", type: "expense" },
];
/** 2026 worked out by hand: both ends counted, 1 Jan 2027 not. */
const Y2026 = { income: 2500, spending: 300, netSavings: 2200 };

// Noon where the user is: "today" is the local calendar day.
const JAN_2 = new Date(2027, 0, 2, 12);
const DEC_20 = new Date(2026, 11, 20, 12);

let server: Server;
let base = "";

beforeAll(async () => {
  const ids = new Map<string, number>();
  for (const c of CATEGORIES) ids.set(c.name, (await prisma.category.create({ data: c })).id);
  for (const [i, r] of ROWS.entries()) {
    await prisma.transaction.create({
      data: {
        date: new Date(r.date), description: r.description, amount: r.amount,
        type: r.amount >= 0 ? "credit" : "debit", hash: `y${i}`, categoryId: ids.get(r.category)!,
      },
    });
  }
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  demo.setPersistBackend(demo.memoryBackend());
  await demo.handle("POST", "/api/demo/start-own", undefined);
  const have = (await demo.handle("GET", "/api/categories", undefined)) as { name: string }[];
  for (const c of CATEGORIES) {
    if (!have.some((x) => x.name === c.name)) await demo.handle("POST", "/api/categories", { ...c, color: "#788ba5" });
  }
  const cats = (await demo.handle("GET", "/api/categories", undefined)) as { id: number; name: string }[];
  for (const r of ROWS) {
    await demo.handle("POST", "/api/transactions", {
      date: r.date, description: r.description, amount: r.amount,
      categoryId: cats.find((c) => c.name === r.category)!.id,
    });
  }
}, slow(60_000));

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  server?.close();
  await prisma.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function http<T>(url: string): Promise<T> {
  const r = await fetch(base + url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return (await r.json()) as T;
}
const browser = <T>(url: string) => demo.handle("GET", url, undefined) as Promise<T>;

/** Both builds, on a given day. */
async function both<T>(now: Date, url: string): Promise<[T, T]> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  return [await http<T>(url), await browser<T>(url)];
}

/** What the dashboard shows — `recentTransactions` differ only in ids. */
const shown = (s: DashboardSummary) => ({
  month: s.month, from: s.from, to: s.to, complete: s.complete,
  income: s.income, spending: s.spending, netSavings: s.netSavings,
  // The two builds round the rate differently (4 places vs 2) — a separate,
  // older difference; compare what the card shows, a whole percent.
  savingsRate: Math.round(s.savingsRate * 100),
  cashFlow: s.cashFlow,
  largestCategories: s.largestCategories.map(({ name, total }) => ({ name, total })),
});

type Csp = {
  month: string; from: string; to: string; income: number; complete: boolean;
  buckets: { key: string; total: number; categories: { name: string; total: number }[] }[];
};
/** Category ids and colours are each build's own; the money is not. */
const cspShown = (c: Csp) => ({
  month: c.month, from: c.from, to: c.to, income: c.income, complete: c.complete,
  buckets: c.buckets.map((b) => ({ key: b.key, total: b.total, categories: b.categories.map(({ name, total }) => ({ name, total })) })),
});

describe("choosing the year", () => {
  const act = (key: string, hasIncome = true, hasSpending = true) => ({ key, hasIncome, hasSpending });

  it("honours an explicit year, even an empty one", () => {
    expect(resolveYear("2019", [act("2026-05")], "2027-01")).toBe(2019);
  });

  it("opens on this year once it has income and spending", () => {
    expect(resolveYear(undefined, [act("2026-12"), act("2027-01")], "2027-01")).toBe(2027);
  });

  it("opens on last year while this one has nothing, or only a coffee", () => {
    expect(resolveYear(undefined, [act("2025-03"), act("2026-12")], "2027-01")).toBe(2026);
    expect(resolveYear(undefined, [act("2026-12"), act("2027-01", false, true)], "2027-01")).toBe(2026);
  });

  it("never opens on a future year", () => {
    expect(resolveYear(undefined, [act("2026-04"), act("2028-01")], "2027-01")).toBe(2026);
  });

  it("a past year is the whole year; this year ends today", () => {
    const now = new Date("2027-01-02T00:00:00Z");
    const past = yearWindow(2026, now);
    expect([past.from.toISOString(), past.to.toISOString(), past.toDate])
      .toEqual(["2026-01-01T00:00:00.000Z", "2026-12-31T23:59:59.999Z", false]);
    const cur = yearWindow(2027, now);
    expect([cur.to.toISOString(), cur.toDate]).toEqual(["2027-01-02T23:59:59.999Z", true]);
  });

  it("reads range=year and the older range=ytd alike", () => {
    expect(yearQuery("year", "2026")).toEqual({ yearMode: true, year: "2026" });
    expect(yearQuery("ytd", undefined)).toEqual({ yearMode: true, year: undefined });
    expect(yearQuery("ytd", "26")).toEqual({ yearMode: true, year: undefined });
    expect(yearQuery(undefined, "2026")).toEqual({ yearMode: false, year: undefined });
  });
});

describe("installed app and browser build agree", () => {
  it("year=2026 is 1 Jan – 31 Dec 2026, finished, and leaves out 1 Jan 2027", async () => {
    const [a, b] = await both<DashboardSummary>(JAN_2, "/api/analytics/summary?range=year&year=2026");
    expect(shown(a)).toEqual(shown(b));
    expect(a).toMatchObject({ ...Y2026, month: "2026", from: "2026-01-01", to: "2026-12-31", complete: true });
    expect(a.cashFlow[0].date).toBe("2026-01-01");
    expect(a.cashFlow[a.cashFlow.length - 1].date).toBe("2026-12-31");
    // The old spelling with a year means the same thing.
    const [c] = await both<DashboardSummary>(JAN_2, "/api/analytics/summary?range=ytd&year=2026");
    expect(shown(c)).toEqual(shown(a));
  }, slow(20_000));

  it("on 2 January with only a coffee this year, the Year view opens on last year", async () => {
    for (const q of ["range=year", "range=ytd"]) {
      const [a, b] = await both<DashboardSummary>(JAN_2, `/api/analytics/summary?${q}`);
      expect(shown(a)).toEqual(shown(b));
      expect(a).toMatchObject({ ...Y2026, month: "2026", complete: true });
    }
  }, slow(20_000));

  it("this year, asked for by name, is to date and unfinished", async () => {
    const [a, b] = await both<DashboardSummary>(JAN_2, "/api/analytics/summary?range=year&year=2027");
    expect(shown(a)).toEqual(shown(b));
    expect(a).toMatchObject({
      month: "2027-YTD", from: "2027-01-01", to: "2027-01-02", complete: false, income: 0, spending: 6.25,
    });
  }, slow(20_000));

  it("old range=ytd links mid-year still mean this year to date", async () => {
    const [a, b] = await both<DashboardSummary>(DEC_20, "/api/analytics/summary?range=ytd");
    expect(shown(a)).toEqual(shown(b));
    // 31 December hasn't happened yet on the 20th.
    expect(a).toMatchObject({ month: "2026-YTD", from: "2026-01-01", to: "2026-12-20", complete: false, spending: 215.5 });
  }, slow(20_000));

  it("the Conscious Spending Plan follows the chosen year", async () => {
    const [a, b] = await both<Csp>(JAN_2, "/api/analytics/csp?range=year&year=2025");
    expect(cspShown(a)).toEqual(cspShown(b));
    expect(a).toMatchObject({ month: "2025", from: "2025-01-01", to: "2025-12-31", income: 900, complete: true });
    const [d, e] = await both<Csp>(JAN_2, "/api/analytics/csp?range=year");
    expect(cspShown(d)).toEqual(cspShown(e));
    expect(d).toMatchObject({ month: "2026", from: "2026-01-01", to: "2026-12-31", income: Y2026.income });
  }, slow(20_000));

  it("the year list the picker reads has every year with transactions", async () => {
    const [a, b] = await both<{ month: string }[]>(JAN_2, "/api/analytics/yearly");
    expect(a.map((p) => p.month)).toEqual(["2025", "2026", "2027"]);
    expect(b.map((p) => p.month)).toEqual(["2025", "2026", "2027"]);
  }, slow(20_000));

  it("the Income card's list for a past year adds up to the card", async () => {
    const [s] = await both<DashboardSummary>(JAN_2, "/api/analytics/summary?range=year&year=2026");
    for (const get of [http, browser]) {
      const page = await get<{ items: { amount: number }[] }>(
        `/api/transactions?kind=income&from=${s.from}&to=${s.to}&pageSize=100`,
      );
      expect(page.items.reduce((t, r) => t + r.amount, 0)).toBe(s.income);
    }
  }, slow(20_000));
});

describe("Dashboard", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../../../client/src/pages/Dashboard.tsx"), "utf8");

  it("labels the toggle 'Year', not 'Year to date'", () => {
    expect(src).toMatch(/>\s*Year\s*<\/button>/);
    expect(src).not.toMatch(/>\s*Year to date\s*<\/button>/);
  });

  it("has a year picker with previous/next buttons", () => {
    expect(src).toMatch(/<select[\s\S]{0,120}aria-label="Year"/);
    expect(src).toContain('aria-label="Previous year"');
    expect(src).toContain('aria-label="Next year"');
    // 44px tap targets on a phone (tap-size), disabled at either end of the list.
    for (const label of ["Previous year", "Next year"]) {
      expect(src).toMatch(new RegExp(`className="tap-size [^"]*"\\s+aria-label="${label}"\\s+disabled=\\{!`));
    }
    expect(src).toContain("(to date)");
    expect(src).toContain('"/api/analytics/yearly"');
  });

  it("keeps the year in the URL and still opens old range=ytd links", () => {
    expect(src).toMatch(/range === "year" \|\| range === "ytd"/);
    expect(src).toContain('params.get("year")');
    expect(src).toMatch(/summary\?\$\{yearQuery\}/);
    expect(src).toMatch(/csp\?\$\{yearQuery\}/);
    expect(src).not.toContain('mode === "ytd"');
  });

  it("cards and drill-downs use the summary's own dates", () => {
    expect(src).toContain("/transactions?kind=income&from=${s.from}&to=${s.to}");
    expect(src).toContain("/analytics?tab=breakdown&from=${s.from}&to=${s.to}");
  });
});
