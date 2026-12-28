/**
 * A first import that's right.
 *
 * One real-looking bank statement (docs/reviews/2026-12-no-install-app/stmt.csv)
 * imported with nothing but the built-in rules, through the browser build's
 * API and through the installed app's import service on a throwaway SQLite
 * database. Every row lands in the expected category, the review asks about
 * exactly the two rows worth a look, and November's dashboard comes out
 * right: rent paid by Zelle is spending, the move to savings is not.
 *
 * Also here: the user's choice of category decides whether a row counts, and a
 * correction learned at import beats a built-in rule on the next import, in
 * both builds — the browser used to rank built-ins above it.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { slow } from "./timeouts.js";
import type { DashboardSummary, ImportPreview } from "@shared/types";
import type { Snapshot } from "../../../client/src/demo/persist.js";

const TMP = path.join(os.tmpdir(), `ik-first-import-${process.pid}-${Date.now()}`);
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
const { dashboardSummary } = await import("../services/analyticsService.js");
const { categorize, isTransferDescription } = await import("../services/categorization.js");
const { DEFAULT_CATEGORIES, DEFAULT_RULES, PERSON_PAYMENT_KEYWORDS, TRANSFER_KEYWORDS } = await import("../services/defaults.js");
const demo = await import("../../../client/src/demo/index.js");
const { checkCounts, checkSummary } = await import("../../../client/src/lib/phoneUi.js");

const STMT = fs.readFileSync(path.resolve(__dirname, "../../../docs/reviews/2026-12-no-install-app/stmt.csv"), "utf8");

/** Row (by the start of its description) → expected category, left out of totals, in "Check these". */
const EXPECTED: [string, string, boolean, boolean][] = [
  ["PAYROLL ACME CORP", "Salary", false, false],
  ["STARBUCKS STORE", "Coffee", false, false],
  ["SAFEWAY #0456", "Groceries", false, false],
  ["NETFLIX.COM", "Subscriptions", false, false],
  ["SHELL OIL", "Transportation", false, false],
  ["RENT PAYMENT ZELLE", "Housing", false, true],
  ["AMAZON MKTPLACE", "Shopping", false, false],
  ["TRADER JOE'S", "Groceries", false, false],
  ["PG&E WEB ONLINE", "Utilities", false, false],
  ["CHIPOTLE", "Dining", false, false],
  ["UBER *TRIP", "Transportation", false, false],
  ["TRANSFER TO SAVINGS", "Savings", true, true],
  ["COMCAST CABLE", "Internet", false, false],
  ["WHOLEFDS OAK", "Groceries", false, false],
];

function expectRows(p: ImportPreview) {
  expect(p.rows).toHaveLength(15);
  for (const r of p.rows) {
    const e = EXPECTED.find(([start]) => r.description.startsWith(start));
    expect(e, r.description).toBeDefined();
    const [, category, leftOut, check] = e!;
    expect(r.suggestedCategoryName, r.description).toBe(category);
    expect(r.transfer, r.description).toBe(leftOut);
    expect(r.transfer || r.personPayment || r.suggestedCategoryId == null, r.description).toBe(check);
  }
  const counts = checkCounts(p.rows);
  expect(counts).toMatchObject({ toCheck: 2, needCategory: 0, leftOut: 1, toPeople: 1 });
  const s = checkSummary(counts);
  expect([s.headline, ...s.parts].join(" · ")).toBe(
    "Check these 2 before importing · 1 left out of your totals · 1 payment to a person",
  );
}

function expectNovember(s: DashboardSummary) {
  expect(s.month).toBe("2026-11");
  expect(s.income).toBe(6500);
  expect(s.spending).toBe(2387.99);
  expect(s.netSavings).toBe(4112.01);
  expect(Math.round(s.savingsRate * 100)).toBe(63);
  expect(s.largestCategories[0]).toMatchObject({ name: "Housing", total: 1850 });
}

const asCommitRows = (p: ImportPreview, overrides: Record<string, unknown>[] = []) =>
  p.rows.map((r, i) => ({
    date: r.date, description: r.description, amount: r.amount, balance: r.balance,
    merchant: r.merchant, categoryId: r.suggestedCategoryId, ...overrides[i],
  }));

// ---------------------------------------------------------------------------
// Browser build
// ---------------------------------------------------------------------------

function csvForm(content: string, name = "stmt.csv") {
  const f = new FormData();
  f.append("file", new File([content], name, { type: "text/csv" }));
  return f;
}
const bPreview = (content: string) => demo.handle("POST", "/api/imports/preview", csvForm(content)) as Promise<ImportPreview>;
const bCommit = (p: ImportPreview, overrides: Record<string, unknown>[] = []) =>
  demo.handle("POST", "/api/imports/commit", {
    filename: p.filename, fileType: p.fileType, accountId: null, rows: asCommitRows(p, overrides),
  }) as Promise<{ created: number; duplicates: number }>;
const bCategories = () => demo.handle("GET", "/api/categories", undefined) as Promise<{ id: number; name: string }[]>;

async function startOwn() {
  demo.setPersistBackend(demo.memoryBackend());
  await demo.handle("POST", "/api/demo/start-own", undefined);
}

// ---------------------------------------------------------------------------
// Installed build
// ---------------------------------------------------------------------------

async function freshServerDb() {
  await prisma.transaction.deleteMany();
  await prisma.import.deleteMany();
  await prisma.rule.deleteMany();
  await prisma.merchantAlias.deleteMany();
  await prisma.merchant.deleteMany();
  await prisma.budget.deleteMany();
  await prisma.category.deleteMany();
  await prisma.setting.deleteMany();
  await seedDefaults(prisma);
}
const sPreview = (content: string) => importService.previewCsv("stmt.csv", content, null);
const sCommit = (p: ImportPreview, overrides: Record<string, unknown>[] = []) =>
  importService.commitImport(p.filename, p.fileType, asCommitRows(p, overrides), null);

afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("the acceptance statement, with the built-in rules", () => {
  it("in the browser: right categories, two to check, an honest November", async () => {
    await startOwn();
    const p = await bPreview(STMT);
    expectRows(p);
    expect(await bCommit(p)).toMatchObject({ created: 15, duplicates: 0 });
    expectNovember((await demo.handle("GET", "/api/analytics/summary?month=2026-11", undefined)) as DashboardSummary);
  }, slow(30_000));

  it("on the server: the same", async () => {
    await freshServerDb();
    const p = await sPreview(STMT);
    expectRows(p);
    expect(await sCommit(p)).toMatchObject({ created: 15, duplicates: 0 });
    expectNovember(await dashboardSummary("2026-11"));
  }, slow(60_000));

  it("the browser and the server suggest the same category for every row", async () => {
    await startOwn();
    await freshServerDb();
    const b = await bPreview(STMT);
    const s = await sPreview(STMT);
    const pick = (p: ImportPreview) =>
      p.rows.map((r) => [r.description, r.suggestedCategoryName, r.transfer, r.personPayment]);
    expect(pick(b)).toEqual(pick(s));
  }, slow(60_000));
});

describe("built-in rules", () => {
  const cats = new Map(DEFAULT_CATEGORIES.map((c, i) => [c.name, i + 1]));
  const rules = DEFAULT_RULES.map(([keyword, cat], i) => ({
    id: i + 1, keyword, categoryId: cats.get(cat)!, priority: 0, source: "default",
  }));
  const nameOf = (text: string) => {
    const m = categorize(text, rules);
    return m ? DEFAULT_CATEGORIES[m.categoryId - 1].name : null;
  };

  it("a payment to a person is not a transfer, even when it says TRANSFER", () => {
    expect(isTransferDescription("ZELLE TRANSFER TO J SMITH", TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS)).toBe(false);
    expect(isTransferDescription("VENMO PAYMENT 1234", TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS)).toBe(false);
    expect(isTransferDescription("TRANSFER TO SAVINGS 9921", TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS)).toBe(true);
    // Without the exceptions, the generic keyword still catches it.
    expect(isTransferDescription("ZELLE TRANSFER TO J SMITH", TRANSFER_KEYWORDS)).toBe(true);
    expect(nameOf("ZELLE TO J SMITH")).toBeNull();
    expect(nameOf("VENMO *ALEX")).toBeNull();
  });

  it("an online transfer to savings is Savings, and left out of the totals", async () => {
    expect(nameOf("ONLINE TRANSFER TO SAV ...1234")).toBe("Savings");
    expect(isTransferDescription("ONLINE TRANSFER TO SAV ...1234", TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS)).toBe(true);
    await startOwn();
    await freshServerDb();
    const csv = "Date,Description,Amount\n11/03/2026,ONLINE TRANSFER TO SAV ...1234,-200.00\n";
    for (const p of [await bPreview(csv), await sPreview(csv)]) {
      expect(p.rows[0]).toMatchObject({ suggestedCategoryName: "Savings", transfer: true, personPayment: false });
    }
  }, slow(60_000));

  it("a car rental is Travel, not Housing", () => {
    expect(nameOf("ENTERPRISE RENT-A-CAR 123")).toBe("Travel");
    expect(nameOf("BUDGET RENT A CAR")).toBe("Travel");
    expect(nameOf("RENT PAYMENT")).toBe("Housing");
  });
});

describe("the user's choice of category decides whether a row counts", () => {
  const CSV = "Date,Description,Amount\n11/02/2026,PAYROLL ACME,1000.00\n11/05/2026,ONLINE TRANSFER REF 88 J LANDLORD,-700.00\n";

  it("in the browser: a keyword-transfer row recategorised to Housing is spending", async () => {
    await startOwn();
    const p = await bPreview(CSV);
    expect(p.rows[1].transfer).toBe(true);
    const housing = (await bCategories()).find((c) => c.name === "Housing")!.id;
    await bCommit(p, [{}, { categoryId: housing, learn: true, isTransfer: false }]);
    const s = (await demo.handle("GET", "/api/analytics/summary?month=2026-11", undefined)) as DashboardSummary;
    expect(s.spending).toBe(700);
  }, slow(30_000));

  it("on the server: the same", async () => {
    await freshServerDb();
    const p = await sPreview(CSV);
    expect(p.rows[1].transfer).toBe(true);
    const housing = (await prisma.category.findUnique({ where: { name: "Housing" } }))!.id;
    await sCommit(p, [{}, { categoryId: housing, learn: true, isTransfer: false }]);
    expect((await dashboardSummary("2026-11")).spending).toBe(700);
  }, slow(60_000));

  it("without the field, the row's text still decides, as before", async () => {
    await freshServerDb();
    const p = await sPreview(CSV);
    const housing = (await prisma.category.findUnique({ where: { name: "Housing" } }))!.id;
    await sCommit(p, [{}, { categoryId: housing }]);
    expect((await dashboardSummary("2026-11")).spending).toBe(0);
  }, slow(60_000));
});

describe("a correction learned at import beats a built-in rule next time", () => {
  const first = "Date,Description,Amount\n10/02/2026,COSTCO WHSE #0123,-150.00\n";
  const second = "Date,Description,Amount\n11/02/2026,COSTCO WHSE #0123,-90.00\n";

  it("in the browser", async () => {
    await startOwn();
    const p = await bPreview(first);
    expect(p.rows[0].suggestedCategoryName).toBe("Groceries");
    const shopping = (await bCategories()).find((c) => c.name === "Shopping")!.id;
    await bCommit(p, [{ categoryId: shopping, learn: true }]);
    expect((await bPreview(second)).rows[0].suggestedCategoryName).toBe("Shopping");
  }, slow(30_000));

  it("on the server", async () => {
    await freshServerDb();
    const p = await sPreview(first);
    expect(p.rows[0].suggestedCategoryName).toBe("Groceries");
    const shopping = (await prisma.category.findUnique({ where: { name: "Shopping" } }))!.id;
    await sCommit(p, [{ categoryId: shopping, learn: true }]);
    expect((await sPreview(second)).rows[0].suggestedCategoryName).toBe("Shopping");
  }, slow(60_000));

  it("built-in rules start at priority 0 in both builds", async () => {
    await startOwn();
    await freshServerDb();
    const browserRules = (await demo.handle("GET", "/api/rules", undefined)) as { priority: number; source: string }[];
    const serverRules = await prisma.rule.findMany();
    expect(browserRules.filter((r) => r.source === "default").every((r) => r.priority === 0)).toBe(true);
    expect(serverRules.every((r) => r.priority === 0)).toBe(true);
    expect(browserRules.length).toBe(serverRules.length);
  }, slow(60_000));

  it("a rule typed in Settings in the browser is priority 0, as on the server", async () => {
    await startOwn();
    const shopping = (await bCategories()).find((c) => c.name === "Shopping")!.id;
    const created = (await demo.handle("POST", "/api/rules", { keyword: "corner store", categoryId: shopping })) as { priority: number };
    expect(created.priority).toBe(0);
  }, slow(30_000));
});

describe("snapshot migration 2 → 3: built-in rule priorities", () => {
  const v2 = () => ({
    version: 2,
    savedAt: "2026-12-01T00:00:00.000Z",
    nextId: 100,
    generation: 4,
    store: {
      rule: [
        { id: 1, keyword: "COSTCO", categoryId: 10, priority: 6, source: "default" },
        { id: 2, keyword: "TRANSFER TO SAVINGS", categoryId: 21, priority: 19, source: "default" },
        { id: 3, keyword: "COSTCO WHSE", categoryId: 11, priority: 5, source: "learned" },
        { id: 4, keyword: "CORNER STORE", categoryId: 11, priority: 12, source: "user" },
      ],
      transaction: [{ id: 50, description: "COSTCO WHSE", categoryId: 10, isTransfer: false, hash: "abc" }],
    },
  });

  it("sets built-ins to 0 and leaves everything else exactly as it was", () => {
    const before = v2();
    const r = demo.classifySnapshot(before);
    expect(demo.SNAPSHOT_VERSION).toBe(3);
    expect(r).toMatchObject({ kind: "ok", migratedFrom: 2 });
    const store = (r as unknown as { snapshot: { store: typeof before.store } }).snapshot.store;
    expect(store.rule.map((x) => [x.id, x.priority])).toEqual([[1, 0], [2, 0], [3, 5], [4, 12]]);
    expect(store.transaction).toEqual(before.store.transaction);
    expect(before).toEqual(v2()); // the stored value isn't mutated
  });

  it("is the registered step from version 2", () => {
    expect(typeof demo.MIGRATIONS[2]).toBe("function");
  });

  it("makes a saved correction stick on the next import", async () => {
    // Build an own-data store the old way: built-ins ranked by keyword length.
    const b = demo.memoryBackend();
    demo.setPersistBackend(b);
    await demo.handle("POST", "/api/demo/start-own", undefined);
    const shopping = (await bCategories()).find((c) => c.name === "Shopping")!.id;
    const p = await bPreview("Date,Description,Amount\n10/02/2026,COSTCO WHSE #0123,-150.00\n");
    await bCommit(p, [{ categoryId: shopping, learn: true }]);
    await demo.flush();
    const old = (await b.load())! as Snapshot<{ rule: { keyword: string; priority: number; source: string }[] }>;
    for (const r of old.store.rule) if (r.source === "default") r.priority = r.keyword.length;
    await b.put({ ...old, version: 2 });
    demo.setPersistBackend(b);
    const again = await bPreview("Date,Description,Amount\n11/02/2026,COSTCO WHSE #0123,-90.00\n");
    expect(again.rows[0].suggestedCategoryName).toBe("Shopping");
    await demo.flush();
    expect((await b.load())?.version).toBe(3);
  }, slow(30_000));
});

beforeAll(() => {
  // Keep this file independent of whatever another test left behind.
  demo.setPersistBackend(demo.memoryBackend());
});
beforeEach(() => {
  demo.setPersistBackend(demo.memoryBackend());
});

describe("the Planner after a first import (browser build)", () => {
  // The Planner averages the months up to today, as the installed app does,
  // so this statement (November 2026) only counts while it is recent: pin
  // today to just after it, or the test starts failing a year from now.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T15:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("plans on the imported month, not on $0", async () => {
    await startOwn();
    await bCommit(await bPreview(STMT));
    const { profile } = (await demo.handle("GET", "/api/planner/status", undefined)) as {
      profile: { avgMonthlyIncome: number; avgMonthlyExpenses: number; savingsRate: number };
    };
    expect(profile.avgMonthlyIncome).toBe(6500);
    expect(profile.avgMonthlyExpenses).toBe(2387.99);
    expect(profile.savingsRate).toBe(0.63);
  });
});

describe("paying off a credit card is a move between your own accounts", () => {
  // docs/USER-TEST.md sample C: a card statement with Debit/Credit columns.
  const CARD = [
    "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit",
    "2026-11-03,2026-11-04,1234,TARGET 00012345,Merchandise,42.17,",
    "2026-11-09,2026-11-10,1234,SHELL OIL 57442,Gas/Automotive,38.90,",
    "2026-11-15,2026-11-16,1234,SPOTIFY USA,Other Services,11.99,",
    "2026-11-20,2026-11-21,1234,CAPITAL ONE MOBILE PYMT,Payment/Credit,,250.00",
    "2026-11-22,2026-11-23,1234,DOORDASH*THAI PLACE,Dining,31.40,",
    "2026-11-28,2026-11-29,1234,COSTCO WHSE #0123,Merchandise,156.02,",
  ].join("\n");

  it("the $250 card payment isn't income (browser build)", async () => {
    await startOwn();
    const p = await bPreview(CARD);
    expect(p.rows.find((r) => r.description.includes("MOBILE PYMT"))?.transfer).toBe(true);
    await bCommit(p);
    const s = (await demo.handle("GET", "/api/analytics/summary?month=2026-11", undefined)) as DashboardSummary;
    expect(s.income).toBe(0);
    expect(s.spending).toBeCloseTo(280.48, 2);
  }, slow(30_000));

  it("the same on the server", async () => {
    await freshServerDb();
    const p = await sPreview(CARD);
    await sCommit(p);
    const s = await dashboardSummary("2026-11");
    expect(s.income).toBe(0);
    expect(s.spending).toBeCloseTo(280.48, 2);
  }, slow(60_000));

  it("the same payment seen from the checking account that paid it", () => {
    expect(isTransferDescription("CAPITAL ONE MOBILE PYMT 8841", TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS)).toBe(true);
    expect(isTransferDescription("DISCOVER ONLINE PYMT 1122", TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS)).toBe(true);
    expect(isTransferDescription("COMCAST CABLE 800-266-2278", TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS)).toBe(false);
  });
});

