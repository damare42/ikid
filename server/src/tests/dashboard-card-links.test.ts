/**
 * The Dashboard's Income, Spending, Net Savings and Savings Rate cards open
 * what they are made of, and the Income card's list adds up to the card.
 *
 * Transactions takes `kind=income|spending`, decided by the dashboard's own
 * predicates (analyticsTypes: isIncome / isExpense through isKind), in the
 * installed app (HTTP, throwaway SQLite) and the browser build. The data is
 * the awkward kind: a refund (money in, not a transfer, so income), a move
 * from savings in a transfer-type category, a card payment flagged as a
 * transfer, an investment purchase, and a row with no category at all.
 * "Select all matching" on such a list edits that list and nothing else.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import type { DashboardSummary, TransactionDTO, TransactionPage } from "@shared/types";

const TMP = path.join(os.tmpdir(), `ik-card-links-${process.pid}-${Date.now()}`);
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

/** October 2026, plus one row either side that must never be counted. */
const ROWS: { date: string; description: string; amount: number; category: string | null; isTransfer?: boolean }[] = [
  { date: "2026-09-30", description: "ACME PAYROLL SEPT", amount: 2000, category: "Salary" },
  { date: "2026-10-01", description: "ACME PAYROLL", amount: 3000, category: "Salary" },
  { date: "2026-10-03", description: "KROGER", amount: -120.55, category: "Groceries" },
  { date: "2026-10-05", description: "AMAZON REFUND", amount: 25.5, category: "Shopping" },
  { date: "2026-10-06", description: "AMAZON", amount: -80, category: "Shopping" },
  { date: "2026-10-08", description: "FROM SAVINGS", amount: 500, category: "Transfers" },
  { date: "2026-10-09", description: "CARD AUTOPAY", amount: -300, category: null, isTransfer: true },
  { date: "2026-10-10", description: "VANGUARD BUY", amount: -200, category: "Investment" },
  { date: "2026-10-12", description: "MYSTERY CHARGE", amount: -40, category: null },
  { date: "2026-10-15", description: "SIDE GIG", amount: 410.25, category: "Salary" },
  { date: "2026-10-31", description: "SHELL", amount: -45.1, category: "Groceries" },
  { date: "2026-11-01", description: "KROGER NOV", amount: -60, category: "Groceries" },
];
const CATEGORIES = [
  { name: "Salary", type: "income" },
  { name: "Groceries", type: "expense" },
  { name: "Shopping", type: "expense" },
  { name: "Investment", type: "expense" },
  { name: "Transfers", type: "transfer" },
];
/** Worked out by hand: income is payroll + side gig + the refund; spending excludes the transfers and the investment. */
const OCTOBER = { income: 3435.75, spending: 285.65 };
const INCOME_ROWS = ["ACME PAYROLL", "AMAZON REFUND", "SIDE GIG"];
const Q = "from=2026-10-01&to=2026-10-31";

let server: Server;
let base = "";

beforeAll(async () => {
  const ids = new Map<string, number>();
  for (const c of CATEGORIES) ids.set(c.name, (await prisma.category.create({ data: c })).id);
  for (const [i, r] of ROWS.entries()) {
    await prisma.transaction.create({
      data: {
        date: new Date(r.date), description: r.description, amount: r.amount,
        type: r.amount >= 0 ? "credit" : "debit", hash: `h${i}`,
        isTransfer: r.isTransfer ?? false,
        categoryId: r.category ? ids.get(r.category)! : null,
      },
    });
  }
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, slow(60_000));

afterAll(async () => {
  server?.close();
  await prisma.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

type Get = <T>(url: string) => Promise<T>;
type Post = <T>(url: string, body: unknown) => Promise<T>;

const http: { get: Get; post: Post } = {
  async get<T>(url: string) {
    const r = await fetch(base + url);
    if (!r.ok) throw Object.assign(new Error(`${r.status}`), { status: r.status });
    return (await r.json()) as T;
  },
  async post<T>(url: string, body: unknown) {
    const r = await fetch(base + url, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok) throw Object.assign(new Error(`${r.status}`), { status: r.status });
    return (await r.json()) as T;
  },
};

const browser: { get: Get; post: Post } = {
  get: <T>(url: string) => demo.handle("GET", url, undefined) as Promise<T>,
  post: <T>(url: string, body: unknown) => demo.handle("POST", url, body) as Promise<T>,
};

/** The browser app with its own (empty) data, then the same rows entered by hand. */
async function browserWithRows() {
  demo.setPersistBackend(demo.memoryBackend());
  await demo.handle("POST", "/api/demo/start-own", undefined);
  const cats = await browser.get<{ id: number; name: string }[]>("/api/categories");
  for (const c of CATEGORIES) {
    if (!cats.some((x) => x.name === c.name)) await browser.post("/api/categories", { ...c, color: "#788ba5" });
  }
  const all = await browser.get<{ id: number; name: string; type: string }[]>("/api/categories");
  for (const c of CATEGORIES) expect(all.find((x) => x.name === c.name)?.type).toBe(c.type);
  for (const r of ROWS) {
    await browser.post("/api/transactions", {
      date: r.date, description: r.description, amount: r.amount,
      categoryId: r.category ? all.find((c) => c.name === r.category)!.id : null,
      isTransfer: r.isTransfer ?? false,
    });
  }
}

/** Every page of a filtered list, walked the way the Transactions pager does. */
async function allPages(get: Get, query: string) {
  const rows: TransactionDTO[] = [];
  let first: TransactionPage<TransactionDTO> | null = null;
  for (let page = 1; ; page++) {
    const res = await get<TransactionPage<TransactionDTO>>(`/api/transactions?${query}&pageSize=2&page=${page}`);
    first ??= res;
    rows.push(...res.items);
    if (res.items.length < 2) break;
  }
  return { rows, total: first!.total, sum: first!.sum };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

describe.each([
  ["installed app", http, async () => {}],
  ["browser build", browser, browserWithRows],
] as const)("%s", (_name, api, setup) => {
  beforeAll(setup, slow(30_000));

  it("the summary is what was worked out by hand", async () => {
    const s = await api.get<DashboardSummary>("/api/analytics/summary?month=2026-10");
    expect({ income: s.income, spending: s.spending }).toEqual(OCTOBER);
    expect([s.from, s.to]).toEqual(["2026-10-01", "2026-10-31"]);
  });

  it("kind=income lists exactly the rows the Income card adds up, across pages", async () => {
    const s = await api.get<DashboardSummary>(`/api/analytics/summary?month=2026-10`);
    const { rows, total, sum } = await allPages(api.get, `kind=income&from=${s.from}&to=${s.to}`);
    expect(rows.map((t) => t.description).sort()).toEqual([...INCOME_ROWS].sort());
    expect(total).toBe(INCOME_ROWS.length);
    expect(round2(rows.reduce((a, t) => a + t.amount, 0))).toBe(s.income);
    expect(sum).toBe(s.income);
  });

  it("kind=spending adds up to the Spending card: no transfers, no investment, the uncategorised row in", async () => {
    const s = await api.get<DashboardSummary>(`/api/analytics/summary?month=2026-10`);
    const { rows, sum } = await allPages(api.get, `kind=spending&from=${s.from}&to=${s.to}`);
    const names = rows.map((t) => t.description);
    expect(names).toContain("MYSTERY CHARGE");
    expect(names).not.toContain("CARD AUTOPAY");
    expect(names).not.toContain("VANGUARD BUY");
    expect(names).not.toContain("FROM SAVINGS");
    expect(round2(-rows.reduce((a, t) => a + t.amount, 0))).toBe(s.spending);
    expect(-sum).toBe(s.spending);
  });

  it("pages in date order with no row dropped or repeated", async () => {
    const { rows } = await allPages(api.get, `kind=spending&${Q}`);
    const dates = rows.map((t) => t.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(new Set(rows.map((t) => t.id)).size).toBe(rows.length);
  });

  it("without kind, the list is unchanged and its sum is every row's", async () => {
    const res = await api.get<TransactionPage<TransactionDTO>>(`/api/transactions?${Q}&pageSize=100`);
    expect(res.total).toBe(10);
    expect(res.sum).toBe(round2(ROWS.slice(1, -1).reduce((a, r) => a + r.amount, 0)));
  });

  it("an unknown kind is refused rather than ignored", async () => {
    await expect(api.get(`/api/transactions?kind=transfers&${Q}`)).rejects.toMatchObject({ status: 400 });
  });

  it("select all matching on an Income only list edits those rows and nothing else", async () => {
    const before = await api.get<TransactionPage<TransactionDTO>>(`/api/transactions?pageSize=100`);
    const unknown = before.items.find((t) => t.description === "MYSTERY CHARGE")!;
    const res = await api.post<{ updated: number }>("/api/transactions/assign-category", {
      categoryId: (await api.get<{ id: number; name: string }[]>("/api/categories")).find((c) => c.name === "Salary")!.id,
      filter: { from: "2026-10-01", to: "2026-10-31", kind: "income" },
    });
    expect(res.updated).toBe(INCOME_ROWS.length);
    const after = await api.get<TransactionPage<TransactionDTO>>(`/api/transactions?pageSize=100`);
    const changed = after.items.filter((t) => {
      const was = before.items.find((b) => b.id === t.id)!;
      return was.category?.id !== t.category?.id;
    });
    // The refund was the only income row not already in Salary.
    expect(changed.map((t) => t.description)).toEqual(["AMAZON REFUND"]);
    expect(after.items.find((t) => t.id === unknown.id)!.category).toBeNull();
  });
});

describe("Dashboard cards", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../../../client/src/pages/Dashboard.tsx"), "utf8");
  const card = (label: string) => {
    const at = src.indexOf(`label="${label}"`, src.indexOf("className={STAT_LINK}"));
    expect(at, label).toBeGreaterThan(-1);
    const open = src.lastIndexOf("<button", at);
    expect(src.slice(open, at)).toMatch(/type="button"\s+className=\{STAT_LINK\}/);
    return src.slice(open, at);
  };

  it("Income opens its transactions for the shown period, with a way back", () => {
    expect(card("Income")).toContain("navigate(`/transactions?kind=income&from=${s.from}&to=${s.to}`, { state: { back: true } })");
  });

  it("Spending opens the Analytics breakdown for the shown period", () => {
    expect(card("Spending")).toContain("navigate(`/analytics?tab=breakdown&from=${s.from}&to=${s.to}`, { state: { back: true } })");
  });

  it("Net Savings and Savings Rate open Analytics trends", () => {
    expect(card("Net Savings")).toContain('navigate("/analytics?tab=trends", { state: { back: true } })');
    expect(card("Savings Rate")).toContain('navigate("/analytics?tab=trends", { state: { back: true } })');
  });

  it("Savings Rate still says month to date when it is", () => {
    expect(src).toMatch(/sub=\{monthToDate \? "month to date" : "view details →"\}/);
  });
});

describe("Transactions page", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../../../client/src/pages/Transactions.tsx"), "utf8");

  it("reads kind from the URL, shows it as a removable filter, and sends it with bulk edits", () => {
    expect(src).toMatch(/useState\(kindOf\(params\.get\("kind"\)\)\)/);
    expect(src).toMatch(/if \(params\.get\("kind"\) !== null\) setKind/);
    expect(src).toMatch(/"Income only" : "Spending only", clear: \(\) => setKind\(""\)/);
    expect(src).toMatch(/\.\.\.\(kind \? \{ kind \} : \{\}\)/);
  });
});
