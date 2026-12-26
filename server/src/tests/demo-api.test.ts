/**
 * The hosted demo's in-browser API.
 *
 * The demo exists so a stranger can drive the real app without installing it.
 * That only holds if every screen it ships actually gets an answer — and a
 * screen that throws in a marketing demo is worse than no demo. These tests
 * call the same handlers the browser calls, for every endpoint the client is
 * known to request, so a broken one fails here rather than in front of a
 * visitor.
 *
 * They also pin the properties that make the demo *honest*: the dataset obeys
 * the app's own accounting invariants, and the operations that genuinely can't
 * work in a web page say so instead of pretending.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { slow } from "./timeouts.js";
import type { AccountDTO, CategoryDTO, TransactionDTO } from "@shared/types";
import { DemoHttpError, handle, ready } from "../../../client/src/demo/index.js";

const get = (url: string) => handle("GET", url, undefined);
const post = (url: string, body?: unknown) => handle("POST", url, body);

// A first visit holds nothing until the person chooses; these tests are about
// the sample data, so they choose it.
beforeAll(async () => {
  await ready();
  await post("/api/demo/load");
}, slow(30_000));

// ---------------------------------------------------------------------------

describe("the generated world", () => {
  it("has enough history for every screen to have something to show", async () => {
    const txns = (await get("/api/transactions?pageSize=5000")) as { items: unknown[]; total: number };
    expect(txns.total).toBeGreaterThan(500);

    const monthly = (await get("/api/analytics/monthly?months=12")) as { month: string }[];
    // A demo showing three months of history looks like an abandoned project.
    expect(monthly.length).toBeGreaterThanOrEqual(6);

    const accounts = (await get("/api/accounts")) as unknown[];
    expect(accounts.length).toBeGreaterThan(1);
  });

  // This test failed in CI at 00:58 on the 1st of a month, and it was right to.
  // The generated dataset stops at the day it was built and never invents the
  // future, so the "current month" held nothing — and the dashboard, which
  // asked for the current month, came up blank. Not a flaky test: every visitor
  // on the 1st of a month would have seen an empty first screen.
  //
  // The fix is in periodCore: with no month requested, open on the most recent
  // one that has activity. What this test pins is the consequence — the default
  // dashboard always has numbers on it, whatever day it is run.
  it("opens on a month with something in it, whatever the date", async () => {
    const summary = (await get("/api/analytics/summary")) as {
      month: string; income: number; spending: number;
    };
    expect(summary.income).toBeGreaterThan(0);
    expect(summary.spending).toBeGreaterThan(0);
    // And it must be a real month, not silently something else.
    expect(summary.month).toMatch(/^\d{4}-\d{2}$/);
  });

  it("obeys the app's accounting invariants, so no screen quietly lies", async () => {
    const summary = (await get("/api/analytics/summary")) as {
      income: number; spending: number; netSavings: number; savingsRate: number;
    };
    expect(summary.income).toBeGreaterThan(0);
    expect(summary.spending).toBeGreaterThan(0);
    // netSavings must be exactly income - spending, or the dashboard is
    // internally inconsistent. This holds on any month, finished or not.
    expect(summary.netSavings).toBeCloseTo(summary.income - summary.spending, 2);
    // No bound on savingsRate here: the default view can be a month in
    // progress, and a month in progress has no business being judged on it.
    // See the next test.
  });

  // This assertion used to sit in the test above, against whatever month the
  // dashboard opened on, and it failed from the 15th to the end of every month.
  // The persona is paid on the 15th and the last day; once the first paycheck
  // lands, the current month counts as active, opens by default, and holds one
  // salary against two-thirds of the month's spending: a savings rate of -1% to
  // -57%, depending on the day. It only passed in CI because nobody happened to
  // push in the second half of a month.
  //
  // The property worth pinning is about the persona, not the calendar: in a
  // finished month they spend less than they earn, but not implausibly less.
  // So check the last complete month, and fake the clock across a whole year
  // so the result can't depend on the day the suite runs.
  it("saves a believable share of income in every finished month, whatever the date", async () => {
    const failures: string[] = [];
    try {
      for (let m = 0; m < 12; m++) {
        for (const day of [1, 20]) {
          // Noon, so no timezone can move the date into a neighbouring day.
          const now = new Date(2026, m, day, 12);
          vi.useFakeTimers({ toFake: ["Date"] });
          vi.setSystemTime(now);
          // The demo generates its world once per module load, anchored to
          // "now", so each date needs a fresh copy.
          vi.resetModules();
          const demo = await import("../../../client/src/demo/index.js");
          await demo.ready();
          // A first visit holds nothing until the person chooses sample data.
          await demo.handle("POST", "/api/demo/load", undefined);

          const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          const month = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
          const s = (await demo.handle("GET", `/api/analytics/summary?month=${month}`, undefined)) as {
            income: number; spending: number; savingsRate: number;
          };
          // A demo where you spend more than you earn sells nothing, and one
          // saving 90% is not believable.
          if (!(s.income > 0 && s.savingsRate > 0 && s.savingsRate < 0.75)) {
            failures.push(`on ${now.toDateString()}, ${month}: income ${s.income}, spending ${s.spending}, rate ${s.savingsRate}`);
          }
          vi.useRealTimers();
        }
      }
    } finally {
      vi.useRealTimers();
    }
    expect(failures).toEqual([]);
  }, slow(60_000));

  // The dashboard labels an unfinished month "month to date" off this flag,
  // rather than presenting one paycheck against most of a month's spending as
  // how the month went.
  it("says whether the month it summarises has finished", async () => {
    try {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 20, 12));
      vi.resetModules();
      const demo = await import("../../../client/src/demo/index.js");
      await demo.ready();
      // A first visit holds nothing until the person chooses sample data.
      await demo.handle("POST", "/api/demo/load", undefined);
      const summary = (month: string) =>
        demo.handle("GET", `/api/analytics/summary${month}`, undefined) as Promise<{ month: string; complete: boolean }>;

      // On the 20th the paycheck from the 15th has landed, so the dashboard
      // opens on the current month, which is not over.
      expect(await summary("")).toMatchObject({ month: "2026-12", complete: false });
      expect((await summary("?month=2026-11")).complete).toBe(true);
      // Year to date ends today, so it never counts as finished.
      expect((await summary("?range=ytd")).complete).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("regenerates identically — the same demo for every visitor", async () => {
    const first = (await get("/api/analytics/monthly?months=6")) as unknown[];
    await post("/api/demo/reset");
    const second = (await get("/api/analytics/monthly?months=6")) as unknown[];
    expect(second).toEqual(first);
  });
});

// ---------------------------------------------------------------------------

describe("every endpoint the client calls answers", () => {
  // Kept as a list rather than one test each: the failure that matters is
  // "this screen is blank", and the screen name is in the URL.
  const endpoints = [
    "/api/settings",
    "/api/categories",
    "/api/merchants",
    "/api/accounts",
    "/api/accounts/status",
    "/api/rules",
    "/api/tags",
    "/api/imports",
    "/api/budgets",
    "/api/goals",
    "/api/transactions?page=1&pageSize=25",
    "/api/analytics/summary",
    "/api/analytics/monthly?months=12",
    "/api/analytics/weekly?weeks=12",
    "/api/analytics/yearly",
    "/api/analytics/categories",
    "/api/analytics/merchants?limit=10",
    "/api/analytics/largest?limit=5",
    "/api/analytics/recurring",
    "/api/analytics/savings",
    "/api/analytics/insights",
    "/api/analytics/csp",
    "/api/analytics/month-breakdown",
    "/api/networth/summary",
    "/api/networth/history?months=12",
    "/api/networth/assets",
    "/api/bills?horizon=30",
    "/api/bills?horizon=90",
    "/api/calc/saved",
    "/api/calc/debts",
    "/api/retirement/prefill",
    "/api/planner/status",
    "/api/planner/conversations",
    "/api/auth/status",
    "/api/profiles",
    "/api/demo/status",
    "/api/settings/export.json",
  ];

  for (const url of endpoints) {
    it(`GET ${url}`, async () => {
      const body = await get(url);
      expect(body, url).toBeDefined();
      expect(body, url).not.toBeNull();
    });
  }

  it("404s an endpoint that doesn't exist, rather than hanging", async () => {
    await expect(get("/api/nonsense")).rejects.toBeInstanceOf(DemoHttpError);
  });
});

// ---------------------------------------------------------------------------

describe("the screens that need a computed engine", () => {
  it("bills projects real upcoming charges from the generated history", async () => {
    const bills = (await get("/api/bills?horizon=30")) as {
      upcoming?: unknown[]; bills?: unknown[]; total?: number;
    };
    // The generator plants recurring subscriptions on purpose, so the bills
    // screen having nothing to show would mean detection is broken.
    const found = (bills.bills ?? bills.upcoming ?? []) as unknown[];
    expect(Array.isArray(found)).toBe(true);
    expect(found.length).toBeGreaterThan(0);
  });

  it("reconcile decomposes a difference and balances against its own numbers", async () => {
    const accounts = (await get("/api/accounts")) as { id: number; balance: number }[];
    const acct = accounts.find((a) => a.balance !== 0) ?? accounts[0];
    const report = (await get(
      `/api/reconcile/summary?accountId=${acct.id}&statementBalance=0&statementDate=2030-01-01&openingBalance=0`,
    )) as { difference: number; residual: number; clearedBalance: number; statementBalance: number };
    // The identity the whole feature rests on.
    expect(report.residual).toBeCloseTo(report.statementBalance - report.clearedBalance, 2);
  });

  it("the retirement simulator runs on the demo's own spending", async () => {
    const prefill = (await get("/api/retirement/prefill")) as { annualSpending: number; monthsOfData: number };
    expect(prefill.monthsOfData).toBeGreaterThan(0);
    expect(prefill.annualSpending).toBeGreaterThan(0);
  });

  // The planner shipped broken and the suite above didn't notice, because
  // "GET /api/planner/status" only had to return something non-null — and
  // `{ profile: "demo" }` is non-null. The page fed that string into fmtMoney,
  // `undefined.toLocaleString` threw during render, and the whole route came up
  // blank. An endpoint answering is not the same as an endpoint answering in
  // the shape its caller reads, so these check the shape and the behaviour.
  it("planner status returns a profile of numbers, not a placeholder", async () => {
    const status = (await get("/api/planner/status")) as {
      profile: Record<string, unknown>;
      ollama: { available: boolean; reason?: string };
    };
    for (const field of [
      "avgMonthlyIncome", "avgMonthlyExpenses", "avgMonthlySavings",
      "savingsRate", "avgHousingCost", "liquidSavings", "monthsOfData",
    ]) {
      expect(typeof status.profile[field], field).toBe("number");
      expect(Number.isFinite(status.profile[field] as number), field).toBe(true);
    }
    expect(status.profile.avgMonthlyIncome as number).toBeGreaterThan(0);
    // Local AI can't run in a web page, and the demo says so rather than pretending.
    expect(status.ollama.available).toBe(false);
    expect(status.ollama.reason).toMatch(/ollama/i);
  });

  it("the scenario engine answers with real arithmetic and a projection", async () => {
    const reply = (await post("/api/planner/chat", {
      message: "Buy a house for $450k with 20% down",
      history: [],
    })) as { source: string; title: string; reply: string; chart: { baseline: number; scenario: number }[] };
    expect(reply.source).toBe("engine");
    expect(reply.reply.length).toBeGreaterThan(40);
    // 20% of $450k plus ~3% closing — the number a visitor can check by hand.
    expect(reply.reply).toMatch(/\$103,500|\$90,000/);
    expect(reply.chart.length).toBeGreaterThan(0);
    // Buying is the expensive branch, so it must end below carrying on as-is.
    const last = reply.chart[reply.chart.length - 1];
    expect(last.scenario).toBeLessThan(last.baseline);
  });

  it("a question the engine can't parse explains itself instead of going quiet", async () => {
    const reply = (await post("/api/planner/chat", {
      message: "what do you think about my life choices",
      history: [],
    })) as { source: string; reply: string };
    expect(reply.source).toBe("fallback");
    expect(reply.reply).toMatch(/ollama/i);
    // And it still tells you what it *can* do, with your own numbers in it.
    expect(reply.reply).toMatch(/Buy a house/);
  });

  it("planner conversations round-trip: save, list, load, update, delete", async () => {
    const messages = [{ role: "user", content: "Buy a $30k car" }];
    const created = (await post("/api/planner/conversations", { title: "Car", messages })) as { id: number };
    const list = (await get("/api/planner/conversations")) as { id: number; messageCount: number }[];
    expect(list.find((c) => c.id === created.id)?.messageCount).toBe(1);

    const loaded = (await get(`/api/planner/conversations/${created.id}`)) as { messages: unknown[] };
    expect(loaded.messages).toHaveLength(1);

    await handle("PATCH", `/api/planner/conversations/${created.id}`, {
      messages: [...messages, { role: "assistant", content: "..." }],
    });
    const reloaded = (await get(`/api/planner/conversations/${created.id}`)) as { messages: unknown[] };
    expect(reloaded.messages).toHaveLength(2);

    await handle("DELETE", `/api/planner/conversations/${created.id}`, undefined);
    const after = (await get("/api/planner/conversations")) as { id: number }[];
    expect(after.find((c) => c.id === created.id)).toBeUndefined();
  });

  it("calculators compute (the engines are the real ones)", async () => {
    const amort = (await post("/api/calc/amortization", {
      principal: 300000, ratePct: 6, years: 30, extraMonthly: 0,
    })) as { monthlyPayment: number };
    // $300k at 6% over 30 years is about $1,799/mo — a wrong wiring would be
    // off by orders of magnitude, not cents.
    expect(amort.monthlyPayment).toBeGreaterThan(1700);
    expect(amort.monthlyPayment).toBeLessThan(1900);
  });
});

// ---------------------------------------------------------------------------

describe("writes actually write", () => {
  it("marking a transaction cleared is visible to the next read", async () => {
    const page = (await get("/api/transactions?pageSize=1")) as { items: { id: number; cleared: boolean }[] };
    const t = page.items[0];
    await handle("PATCH", `/api/transactions/${t.id}`, { cleared: !t.cleared });
    const after = (await get(`/api/transactions?pageSize=200`)) as { items: { id: number; cleared: boolean }[] };
    expect(after.items.find((x) => x.id === t.id)!.cleared).toBe(!t.cleared);
  });

  it("adding a goal shows up in the list", async () => {
    const before = ((await get("/api/goals")) as unknown[]).length;
    await post("/api/goals", { name: "Test goal", targetAmount: 5000, currentSaved: 100, monthlyContribution: 200 });
    expect(((await get("/api/goals")) as unknown[]).length).toBe(before + 1);
  });
});

// ---------------------------------------------------------------------------

describe("what the demo refuses to fake", () => {
  const refusals: [string, RegExp][] = [
    ["/api/settings/backup", /no database file/i],
    ["/api/imports/preview", /pre-filled|sample data/i],
    ["/api/auth/login", /no accounts/i],
    ["/api/profiles", /separate database file/i],
  ];

  for (const [url, expected] of refusals) {
    it(`${url} explains itself instead of failing silently`, async () => {
      await expect(post(url, {})).rejects.toThrow(expected);
    });
  }

  it("still exports your data, because that is the whole no-lock-in claim", async () => {
    const doc = (await get("/api/settings/export.json")) as {
      format: string; data: { transactions: unknown[] };
    };
    expect(doc.format).toBe("ikid-export");
    expect(doc.data.transactions.length).toBeGreaterThan(100);
  });
});

// ---------------------------------------------------------------------------

/**
 * Bulk editing.
 *
 * Selecting rows and setting their account has been possible for a while;
 * setting their category is new, and it carries one trap. Transfer-type
 * categories (Transfers, Savings) are excluded from income and spending via the
 * `isTransfer` flag. Move nine months of internal transfers into the Transfers
 * category without setting that flag and they keep counting as spending — so
 * every total on the dashboard, every savings rate, and every budget is wrong,
 * with nothing on screen to suggest it. A single-transaction edit already
 * handles this; bulk has to as well, which is why it is pinned here.
 *
 * These run against the demo's implementation, which is the mirror of the
 * server route. That mirroring is the recurring bug in this codebase, so the
 * two are written together and read together.
 */
describe("bulk editing transactions", () => {
  const listAll = async () =>
    ((await get("/api/transactions?page=1&pageSize=5")) as { items: TransactionDTO[] }).items;
  const categoryNamed = async (name: string) =>
    ((await get("/api/categories")) as CategoryDTO[]).find((c) => c.name === name)!;

  beforeEach(async () => { await post("/api/demo/reset"); });

  it("sets the category on exactly the ids given", async () => {
    const rows = await listAll();
    const target = await categoryNamed("Groceries");
    const ids = rows.slice(0, 3).map((t) => t.id);
    const res = (await post("/api/transactions/assign-category",
      { categoryId: target.id, ids })) as { updated: number };
    expect(res.updated).toBe(3);

    const after = await listAll();
    for (const t of after.slice(0, 3)) expect(t.category?.id).toBe(target.id);
    // The fourth row was not selected and must be untouched.
    expect(after[3].category?.id).toBe(rows[3].category?.id);
  });

  it("flags rows as transfers when the category is a transfer type", async () => {
    // The trap. Without this the money shows up as spending forever.
    const transfers = await categoryNamed("Transfers");
    expect(transfers.type).toBe("transfer");

    const rows = await listAll();
    const plain = rows.filter((t) => !t.isTransfer).slice(0, 2);
    expect(plain.length).toBe(2);

    const res = (await post("/api/transactions/assign-category",
      { categoryId: transfers.id, ids: plain.map((t) => t.id) })) as { updated: number; flagged: number };
    expect(res.flagged).toBe(2);

    const after = await listAll();
    for (const id of plain.map((t) => t.id)) {
      expect(after.find((t) => t.id === id)!.isTransfer).toBe(true);
    }
  });

  it("never clears a transfer flag it didn't set", async () => {
    // Setting only, matching a single edit. The flag is also set by hand and by
    // transfer detection; a recategorize is not evidence that something stopped
    // being a transfer, and silently undoing that work would be worse than
    // leaving it.
    const transfers = await categoryNamed("Transfers");
    const groceries = await categoryNamed("Groceries");
    const rows = await listAll();
    const id = rows[0].id;

    await post("/api/transactions/assign-category", { categoryId: transfers.id, ids: [id] });
    await post("/api/transactions/assign-category", { categoryId: groceries.id, ids: [id] });

    const after = (await listAll()).find((t) => t.id === id)!;
    expect(after.category?.id).toBe(groceries.id);
    expect(after.isTransfer).toBe(true);
  });

  it("clears the category when asked", async () => {
    const rows = await listAll();
    await post("/api/transactions/assign-category", { categoryId: null, ids: [rows[0].id] });
    expect((await listAll()).find((t) => t.id === rows[0].id)!.category).toBeNull();
  });

  it("applies to everything matching a filter, and nothing else", async () => {
    // This is the "Select all 1,400 matching" path. It sends a filter rather
    // than 1,400 ids, so the filter is what stands between one click and
    // recategorizing the entire ledger.
    const target = await categoryNamed("Groceries");
    const all = (await get("/api/transactions?page=1&pageSize=1")) as { total: number };
    const matching = (await get("/api/transactions?page=1&pageSize=1&search=coffee")) as { total: number };
    expect(matching.total).toBeGreaterThan(0);
    expect(matching.total).toBeLessThan(all.total);

    const res = (await post("/api/transactions/assign-category",
      { categoryId: target.id, filter: { search: "coffee" } })) as { updated: number };
    expect(res.updated).toBe(matching.total);
  });

  it("still assigns accounts, which is what the bar used to do", async () => {
    const accounts = (await get("/api/accounts")) as AccountDTO[];
    const rows = await listAll();
    const res = (await post("/api/transactions/assign-account",
      { accountId: accounts[0].id, ids: [rows[0].id] })) as { updated: number };
    expect(res.updated).toBe(1);
    expect((await listAll()).find((t) => t.id === rows[0].id)!.account?.id).toBe(accounts[0].id);
  });
});

// ---------------------------------------------------------------------------

/**
 * Delete, undo, and the duplicates view.
 *
 * Deletion is the only irreversible thing the app does, and the reason to offer
 * it — clearing duplicates — is exactly where being wrong is easy: two rows
 * that look identical, one of which should stay. So the round trip matters as
 * much as the delete: the server hands back everything needed to put the row
 * back, and restoring has to produce the same transaction, not an approximation
 * of it.
 */
describe("deleting transactions, and taking it back", () => {
  beforeEach(async () => { await post("/api/demo/reset"); });

  const firstTwo = async () =>
    ((await get("/api/transactions?page=1&pageSize=2")) as { items: TransactionDTO[] }).items;
  const total = async () =>
    ((await get("/api/transactions?page=1&pageSize=1")) as { total: number }).total;

  it("deletes the rows asked for and no others", async () => {
    const before = await total();
    const [a] = await firstTwo();
    const res = (await post("/api/transactions/bulk-delete", { ids: [a.id] })) as
      { deleted: number; restore: unknown[] };
    expect(res.deleted).toBe(1);
    expect(await total()).toBe(before - 1);
  });

  it("hands back enough to restore the row exactly", async () => {
    // If the payload were lossy the undo would quietly produce a *different*
    // transaction — same amount, missing its category or its cleared flag —
    // and nothing on screen would say so.
    const before = await total();
    const [a] = await firstTwo();
    const res = (await post("/api/transactions/bulk-delete", { ids: [a.id] })) as
      { restore: unknown[] };

    await post("/api/transactions/restore", { rows: res.restore });
    expect(await total()).toBe(before);

    const back = ((await get(`/api/transactions?page=1&pageSize=50&search=${encodeURIComponent(a.description)}`)) as
      { items: TransactionDTO[] }).items.find((t) => t.amount === a.amount && t.date === a.date);
    expect(back).toBeTruthy();
    expect(back!.description).toBe(a.description);
    expect(back!.category?.id).toBe(a.category?.id);
    expect(back!.isTransfer).toBe(a.isTransfer);
  });

  it("deletes several at once", async () => {
    const before = await total();
    const rows = await firstTwo();
    const res = (await post("/api/transactions/bulk-delete", { ids: rows.map((r) => r.id) })) as
      { deleted: number };
    expect(res.deleted).toBe(2);
    expect(await total()).toBe(before - 2);
  });
});

describe("the duplicates view", () => {
  beforeEach(async () => { await post("/api/demo/reset"); });

  it("answers, and groups whatever it finds", async () => {
    const res = (await get("/api/transactions/duplicates")) as {
      groups: { confidence: string; explanation: string; rows: { id: number }[] }[];
    };
    expect(Array.isArray(res.groups)).toBe(true);
    for (const g of res.groups) {
      // A group of one is not a duplicate, and would offer to delete the only
      // copy of something.
      expect(g.rows.length).toBeGreaterThan(1);
      expect(g.explanation.length).toBeGreaterThan(20);
      expect(["exact", "likely"]).toContain(g.confidence);
    }
  });

  it("finds the double-charge the dataset deliberately contains", async () => {
    // The demo generator plants one: same amount, next day, a description the
    // merchant worded differently — the case the import hash genuinely cannot
    // catch, since identical rows are rejected outright by a unique constraint.
    //
    // This also guards the wiring. The first version of the demo route derived
    // the date with String(t.date).slice(0, 10), and the demo store keeps dates
    // as Date objects, so every comparison silently became NaN and the view
    // reported nothing at all. It looked like a clean ledger.
    const res = (await get("/api/transactions/duplicates")) as {
      groups: { rows: { description: string }[] }[];
    };
    const found = res.groups.find((g) =>
      g.rows.every((r) => r.description.toUpperCase().includes("HOLLOWAY HARDWARE")));
    expect(found, "the planted duplicate was not detected").toBeTruthy();
    expect(found!.rows).toHaveLength(2);
  });

  it("doesn't flag the demo's recurring bills", async () => {
    // The demo generates a year of subscriptions and rent at steady amounts.
    // If the matcher's day window were loose, those would fill this view with
    // false positives — and the demo is where most people meet the feature.
    const res = (await get("/api/transactions/duplicates")) as {
      groups: { rows: { description: string }[] }[];
    };
    const flagged = res.groups.flatMap((g) => g.rows.map((r) => r.description.toUpperCase()));
    for (const recurring of ["RENT", "NETFLIX", "SPOTIFY"]) {
      const hits = flagged.filter((d) => d.includes(recurring));
      expect(hits.length, `${recurring} was flagged as a duplicate`).toBe(0);
    }
  });
});
