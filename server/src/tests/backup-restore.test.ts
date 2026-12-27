/**
 * Backups in the installed app hold the whole database, and move between the
 * installed app and the browser version without losing anything.
 *
 * Runs `buildExport` / `importExport` against real, throwaway SQLite files
 * (one per profile, so "restore into a fresh database" is literal), and the
 * browser version's API in the same process for the cross-over cases.
 *
 * What this guards: version 1 of the file left out investment quarters, the
 * account type on investment accounts, merchant merges and the reconciled
 * flag, so a backup restored with none of them.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";

const TMP = path.join(os.tmpdir(), `ik-backup-${process.pid}-${Date.now()}`);
fs.mkdirSync(TMP, { recursive: true });
process.env.IKID_DATA_DIR = TMP;
const PROFILES = ["ikid", "fresh"] as const;
for (const name of PROFILES) {
  execSync(`npx prisma db push --skip-generate --schema prisma/schema.prisma`, {
    cwd: path.resolve(__dirname, "../.."),
    env: { ...process.env, IKID_DATABASE_URL: "file:" + path.join(TMP, `${name}.db`) },
    stdio: "ignore",
  });
}

const { prisma, profileContext } = await import("../lib/prisma.js");
const { buildExport, importExport } = await import("../services/backupRestore.js");
const { previewCsv } = await import("../services/importService.js");
const { transactionHash } = await import("../services/dedupe.js");
const { extractMerchant } = await import("../services/categorization.js");
const { legacyTransactionHash } = await import("../services/hashRecovery.js");
const demo = await import("../../../client/src/demo/index.js");
const { db: browserDb, insert: browserInsert } = await import("../../../client/src/demo/store.js");
type ExportDocument = import("../services/exportService.js").ExportDocument;

const inProfile = <T>(profile: string, fn: () => Promise<T>) => profileContext.run({ profile }, fn);
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));

async function wipe() {
  for (const p of PROFILES) {
    await inProfile(p, async () => {
      await prisma.transaction.deleteMany();
      await prisma.asset.deleteMany();
      await prisma.import.deleteMany();
      await prisma.rule.deleteMany();
      await prisma.budget.deleteMany();
      await prisma.goal.deleteMany();
      await prisma.tag.deleteMany();
      await prisma.merchant.deleteMany();
      await prisma.category.deleteMany();
      await prisma.account.deleteMany();
      await prisma.setting.deleteMany();
      await prisma.savedCalculation.deleteMany();
      await prisma.conversation.deleteMany();
    });
  }
}

beforeEach(wipe);

afterAll(async () => {
  for (const p of PROFILES) await inProfile(p, () => prisma.$disconnect());
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** A row in every table of the schema. */
async function fillEveryTable() {
  const chase = await prisma.account.create({ data: { name: "Chase", type: "credit" } });
  const groceries = await prisma.category.create({ data: { name: "Groceries", color: "#5b7d3f" } });
  const salary = await prisma.category.create({ data: { name: "Salary", type: "income" } });
  const kroger = await prisma.merchant.create({ data: { name: "Kroger" } });
  const maleda = await prisma.merchant.create({ data: { name: "Maleda" } });
  await prisma.merchantAlias.createMany({
    data: [{ alias: "MALEDA MARKET", merchantId: maleda.id }, { alias: "MALEDA", merchantId: maleda.id }],
  });
  const tag = await prisma.tag.create({ data: { name: "reimbursable" } });
  const imp = await prisma.import.create({
    data: { filename: "chase-june.csv", fileType: "csv", transactionCount: 2, accountId: chase.id, importedAt: new Date("2026-07-01T09:30:00.000Z") },
  });
  await prisma.transaction.create({
    data: {
      date: day("2026-06-03"), description: "KROGER #688", amount: -52.1, balance: 1234.5, type: "debit",
      refNumber: "REF-1", notes: "split", hash: "a".repeat(64), cleared: true,
      categoryId: groceries.id, merchantId: kroger.id, accountId: chase.id, importId: imp.id,
      tags: { connect: [{ id: tag.id }] },
    },
  });
  await prisma.transaction.create({
    data: {
      date: day("2026-06-04"), description: "MALEDA MARKET", amount: -20, type: "debit",
      hash: "b".repeat(64), merchantId: maleda.id, accountId: chase.id, importId: imp.id,
    },
  });
  await prisma.transaction.create({
    data: { date: day("2026-06-05"), description: "ACME PAYROLL", amount: 2500, type: "credit", hash: "c".repeat(64), categoryId: salary.id },
  });
  await prisma.rule.create({ data: { keyword: "KROGER", priority: 5, source: "learned", categoryId: groceries.id } });
  await prisma.budget.create({ data: { categoryId: groceries.id, monthlyLimit: 600 } });
  await prisma.goal.create({ data: { name: "House", icon: "🏠", targetAmount: 60000, currentSaved: 1000, monthlyContribution: 900, deadline: day("2029-01-01") } });
  await prisma.asset.create({
    data: {
      name: "Work 401k", kind: "investment", icon: "📈", accountType: "401k",
      snapshots: { create: [{ date: day("2026-03-31"), value: 1600 }, { date: day("2026-06-30"), value: 2300 }] },
      quarters: {
        create: [
          { quarter: "2026-Q1", beginning: 1000, contributed: 500, closing: 1600 },
          { quarter: "2026-Q2", beginning: 1600, contributed: 500, closing: 2300, notes: "raise" },
        ],
      },
    },
  });
  await prisma.asset.create({
    data: {
      name: "Employer RSUs", kind: "investment", accountType: "rsu",
      quarters: { create: [{ quarter: "2026-Q2", beginning: 0, contributed: 0, closing: 5000, unvested: 12000 }] },
    },
  });
  await prisma.asset.create({ data: { name: "Mortgage", kind: "mortgage", isLiability: true, ratePct: 6.1, monthlyPayment: 2100 } });
  await prisma.setting.createMany({ data: [{ key: "currency", value: "EUR" }, { key: "theme", value: "dark" }] });
  await prisma.savedCalculation.create({ data: { kind: "fire", name: "FIRE at 4%", inputs: '{"currentAge":35}' } });
  await prisma.conversation.create({ data: { title: "Buying a house", messages: "[]" } });
}

/**
 * Every table, ids and database-stamped times removed, references turned into
 * the referenced row's name: two databases compare equal exactly when they
 * hold the same data.
 */
async function comparableDb() {
  const names = {
    account: new Map((await prisma.account.findMany()).map((r) => [r.id, r.name])),
    category: new Map((await prisma.category.findMany()).map((r) => [r.id, r.name])),
    merchant: new Map((await prisma.merchant.findMany()).map((r) => [r.id, r.name])),
    asset: new Map((await prisma.asset.findMany()).map((r) => [r.id, r.name])),
    import: new Map((await prisma.import.findMany()).map((r) => [r.id, `${r.filename}@${r.importedAt.toISOString()}`])),
  };
  const ref: Record<string, Map<number, string>> = {
    accountId: names.account, categoryId: names.category, merchantId: names.merchant,
    assetId: names.asset, importId: names.import,
  };
  const clean = (rows: Record<string, unknown>[]) =>
    rows
      .map((r) => {
        const o: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r).sort(([x], [y]) => x.localeCompare(y))) {
          if (k === "id" || k === "createdAt" || k === "updatedAt") continue;
          if (k === "tags") o[k] = (v as { name: string }[]).map((t) => t.name).sort();
          else o[k] = ref[k] && v != null ? ref[k].get(v as number) ?? `missing #${String(v)}` : v instanceof Date ? v.toISOString() : v;
        }
        return JSON.stringify(o);
      })
      .sort();
  return {
    account: clean(await prisma.account.findMany()),
    category: clean(await prisma.category.findMany()),
    merchant: clean(await prisma.merchant.findMany()),
    merchantAlias: clean(await prisma.merchantAlias.findMany()),
    tag: clean(await prisma.tag.findMany()),
    transaction: clean(await prisma.transaction.findMany({ include: { tags: true } })),
    rule: clean(await prisma.rule.findMany()),
    budget: clean(await prisma.budget.findMany()),
    goal: clean(await prisma.goal.findMany()),
    import: clean(await prisma.import.findMany()),
    setting: clean(await prisma.setting.findMany()),
    asset: clean(await prisma.asset.findMany()),
    investmentQuarter: clean(await prisma.investmentQuarter.findMany()),
    assetSnapshot: clean(await prisma.assetSnapshot.findMany()),
    conversation: clean(await prisma.conversation.findMany()),
    savedCalculation: clean(await prisma.savedCalculation.findMany()),
  };
}

describe("installed app: a backup holds the whole database", () => {
  it("restores every table into a fresh database exactly", async () => {
    const before = await inProfile("ikid", async () => { await fillEveryTable(); return comparableDb(); });
    for (const [table, rows] of Object.entries(before)) expect(rows.length, table).toBeGreaterThan(0);
    const doc = json(await inProfile("ikid", () => buildExport()));

    const summary = await inProfile("fresh", () => importExport(doc, "replace"));
    expect(summary).toMatchObject({ transactions: 3, assets: 3, investmentQuarters: 3, merchantAliases: 2 });
    expect(await inProfile("fresh", comparableDb)).toEqual(before);
  });

  it("replace clears every table it restores, and keeps the database's own hash version", async () => {
    await inProfile("ikid", fillEveryTable);
    const doc = json(await inProfile("ikid", () => buildExport()));
    const smaller = json(doc);
    smaller.data.assets = smaller.data.assets.filter((a) => a.name === "Mortgage");
    smaller.data.merchants = smaller.data.merchants.map((m) => ({ ...m, aliases: [] }));
    smaller.data.settings = { currency: "USD" };

    await inProfile("fresh", async () => {
      await importExport(doc, "replace");
      await prisma.setting.createMany({ data: [{ key: "dedupeHashVersion", value: "2" }, { key: "demoMode", value: "1" }] });
      await importExport(smaller, "replace");
      expect(await prisma.investmentQuarter.count()).toBe(0);
      expect(await prisma.merchantAlias.count()).toBe(0);
      expect(await prisma.asset.count()).toBe(1);
      const settings = Object.fromEntries((await prisma.setting.findMany()).map((s) => [s.key, s.value]));
      expect(settings).toEqual({ currency: "USD", dedupeHashVersion: "2" });
    });
    expect(doc.data.settings.dedupeHashVersion).toBeUndefined();
  });

  it("merge keeps what's there: an existing account's quarters and an existing alias win", async () => {
    await inProfile("ikid", fillEveryTable);
    const doc = json(await inProfile("ikid", () => buildExport()));
    const summary = await inProfile("ikid", () => importExport(doc, "merge"));
    expect(summary).toMatchObject({ transactions: 0, duplicateTransactions: 3, assets: 0, investmentQuarters: 0, merchantAliases: 0 });

    doc.data.merchants.find((m) => m.name === "Kroger")!.aliases = ["MALEDA", "KROGER #688"];
    const again = await inProfile("ikid", () => importExport(doc, "merge"));
    expect(again.merchantAliases).toBe(1);
    const aliases = await inProfile("ikid", () => prisma.merchantAlias.findMany({ include: { merchant: true } }));
    expect(Object.fromEntries(aliases.map((a) => [a.alias, a.merchant.name]))).toEqual({
      "MALEDA MARKET": "Maleda", MALEDA: "Maleda", "KROGER #688": "Kroger",
    });
  });

  it("still restores a version-1 file, which has none of the new fields", async () => {
    await inProfile("ikid", fillEveryTable);
    const doc = json(await inProfile("ikid", () => buildExport())) as unknown as Record<string, any>;
    doc.version = 1;
    for (const m of doc.data.merchants) delete m.aliases;
    for (const t of doc.data.transactions) delete t.cleared;
    for (const a of doc.data.assets) { delete a.quarters; delete a.accountType; }

    const summary = await inProfile("fresh", () => importExport(doc, "replace"));
    expect(summary).toMatchObject({ transactions: 3, assets: 3, investmentQuarters: 0 });
    const hashes = await inProfile("fresh", () => prisma.transaction.findMany({ select: { hash: true } }));
    expect(hashes.map((t) => t.hash).sort()).toEqual(["a", "b", "c"].map((c) => c.repeat(64)));
  });
});

describe("between the browser version and the installed app", () => {
  const exportFromBrowser = () => demo.handle("GET", "/api/settings/export.json", undefined) as Promise<ExportDocument>;
  const restoreInBrowser = (doc: unknown) => {
    const f = new FormData();
    f.append("file", new File([JSON.stringify(doc)], "backup.json", { type: "application/json" }));
    return demo.handle("POST", "/api/settings/import.json?mode=replace", f);
  };
  /** The parts that legitimately differ between two exports of the same data. */
  const dataOf = (d: ExportDocument) => json(d.data);

  async function browserWithEverything() {
    demo.setPersistBackend(demo.memoryBackend());
    await demo.startEmpty();
    const post = (url: string, body?: unknown) => demo.handle("POST", url, body);
    const f = new FormData();
    f.append("file", new File([
      "Date,Description,Amount\n2026-10-01,STARBUCKS #12,-5.75\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00",
    ], "oct.csv", { type: "text/csv" }));
    const p = (await post("/api/imports/preview", f)) as { rows: Record<string, unknown>[] };
    await post("/api/imports/commit", { filename: "oct.csv", fileType: "csv", accountId: null, rows: p.rows });
    browserDb().transaction[0].cleared = true;
    const a = browserInsert("merchant", { name: "Maleda Market" });
    const b = browserInsert("merchant", { name: "Maleda" });
    await post("/api/merchants/merge", { ids: [b.id, a.id] });
    const asset = (await post("/api/networth/assets", { name: "Roth", kind: "investment", accountType: "roth", value: 0 })) as { id: number };
    await post(`/api/networth/assets/${asset.id}/quarters`, { quarter: "2026-Q1", beginning: 1000, contributed: 500, closing: 1600 });
    await post("/api/goals", { name: "Roof", targetAmount: 12000, deadline: "2028-04-01" });
  }

  it("a browser backup restores into the installed app, and comes back out the same", async () => {
    await browserWithEverything();
    const fromBrowser = json(await exportFromBrowser());
    await inProfile("fresh", () => importExport(fromBrowser, "replace"));
    const fromInstall = json(await inProfile("fresh", () => buildExport()));

    expect(dataOf(fromInstall)).toEqual(dataOf(fromBrowser));
    expect(fromInstall.data.assets.find((a) => a.name === "Roth")).toMatchObject({
      accountType: "roth", quarters: [{ quarter: "2026-Q1", beginning: 1000, contributed: 500, closing: 1600 }],
    });
  }, slow(60_000));

  it("an installed app's backup restores into the browser, and comes back out the same", async () => {
    await inProfile("ikid", fillEveryTable);
    const fromInstall = json(await inProfile("ikid", () => buildExport()));
    demo.setPersistBackend(demo.memoryBackend());
    await restoreInBrowser(fromInstall);
    const fromBrowser = json(await exportFromBrowser());

    // The browser version keeps tag names but has no per-transaction tags yet.
    const withoutTxnTags = (d: ExportDocument) => ({
      ...dataOf(d), transactions: d.data.transactions.map((t) => ({ ...t, tags: [] })),
    });
    expect(withoutTxnTags(fromBrowser)).toEqual(withoutTxnTags(fromInstall));
  }, slow(60_000));

  it("an old browser backup gets SHA-256 hashes, so the same statement is flagged on re-import", async () => {
    await browserWithEverything();
    const doc = json(await exportFromBrowser());
    doc.version = 1; // what the old build wrote, with its stand-in hashes
    for (const t of doc.data.transactions) {
      t.hash = legacyTransactionHash({
        date: t.date, amount: t.amount, description: t.description,
        merchant: extractMerchant(t.description), accountId: null,
      });
    }

    await inProfile("fresh", async () => {
      await importExport(doc, "replace");
      for (const t of await prisma.transaction.findMany()) {
        expect(t.hash).toBe(transactionHash({
          date: t.date.toISOString().slice(0, 10), amount: t.amount, description: t.description,
          merchant: extractMerchant(t.description), accountId: null,
        }));
      }
      const p = await previewCsv("oct.csv", "Date,Description,Amount\n2026-10-01,STARBUCKS #12,-5.75\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00", null);
      expect(p.rows.map((r) => r.duplicate)).toEqual([true, true, true]);
    });
  }, slow(60_000));
});

describe("createProfile", () => {
  it("starts a new profile with none of the copied profile's rows, even in free pages", async () => {
    const { createProfile } = await import("../lib/prisma.js");
    await inProfile("ikid", fillEveryTable);
    const name = await inProfile("ikid", () => createProfile("leak check"));
    const counts = await inProfile(name, async () => ({
      transaction: await prisma.transaction.count(),
      import: await prisma.import.count(),
      budget: await prisma.budget.count(),
      goal: await prisma.goal.count(),
      tag: await prisma.tag.count(),
      merchant: await prisma.merchant.count(),
      merchantAlias: await prisma.merchantAlias.count(),
      account: await prisma.account.count(),
      asset: await prisma.asset.count(),
      assetSnapshot: await prisma.assetSnapshot.count(),
      investmentQuarter: await prisma.investmentQuarter.count(),
      conversation: await prisma.conversation.count(),
      savedCalculation: await prisma.savedCalculation.count(),
    }));
    expect(Object.values(counts).every((n) => n === 0), JSON.stringify(counts)).toBe(true);
    await inProfile(name, () => prisma.$disconnect());
    const bytes = fs.readFileSync(path.join(TMP, `${name}.db`)).toString("latin1");
    for (const marker of ["Employer RSUs", "Work 401k", "chase-june.csv", "FIRE at 4%"]) {
      expect(bytes.includes(marker), marker).toBe(false);
    }
  }, slow(20_000));
});

describe("a locked backup and the installed app (phase3-spec §3 J10)", () => {
  const PHRASE = "our kitchen table";

  /** The browser app with its own data, App lock on, and a locked backup of it — and the plain export inside. */
  async function lockedBrowserBackup() {
    const { setIterationsForTests } = await import("../services/lockCore.js");
    setIterationsForTests(2_000);
    demo.setPersistBackend(demo.memoryBackend());
    await demo.startEmpty();
    const post = (url: string, body?: unknown) => demo.handle("POST", url, body);
    const f = new FormData();
    f.append("file", new File([
      "Date,Description,Amount\n2026-10-01,SAFEWAY #1234,-64.20\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00",
    ], "checking.csv", { type: "text/csv" }));
    const p = (await post("/api/imports/preview", f)) as { rows: Record<string, unknown>[] };
    await post("/api/imports/commit", { filename: "checking.csv", fileType: "csv", accountId: null, rows: p.rows });
    await post("/api/goals", { name: "Roof", targetAmount: 12000, deadline: "2028-04-01" });
    const plain = json(await demo.handle("GET", "/api/settings/export.json", undefined)) as ExportDocument;
    const prep = await demo.prepareLock(PHRASE);
    if (!prep.ok) throw new Error(prep.reason);
    const on = await demo.confirmLock(prep.recoveryCode.slice(-4));
    if (!on.ok) throw new Error(on.reason);
    const locked = json(await demo.handle("GET", "/api/settings/export.json", undefined));
    setIterationsForTests(null);
    return { plain, locked, recoveryCode: prep.recoveryCode };
  }

  it("opened in the page, a locked browser backup restores into the installed app exactly", async () => {
    const { openLockedBackup, plainBackupFile } = await import("../../../client/src/lib/lockedBackup.js");
    const { plain, locked, recoveryCode } = await lockedBrowserBackup();
    expect((locked as { format: string }).format).toBe("ikid-export-locked");

    for (const secret of [{ phrase: PHRASE }, { recoveryCode }]) {
      const out = await openLockedBackup(locked, secret);
      if (!out.ok) throw new Error(out.message);
      // What the page sends the server: the plain export, nothing locked.
      const sent = JSON.parse(await plainBackupFile(out.doc, "ikid-backup-2026-12-22-locked.json").text());
      expect(sent.format).toBe("ikid-export");
      await inProfile("fresh", () => importExport(sent, "replace"));
      const fromInstall = json(await inProfile("fresh", () => buildExport()));
      expect(dataOfDoc(fromInstall)).toEqual(dataOfDoc(plain));
    }
  }, slow(60_000));

  it("the server answers a raw locked file with a 400 that says what to do, and changes nothing", async () => {
    const { createApp } = await import("../app.js");
    const { LOCKED_FILE_REFUSED } = await import("../services/exportService.js");
    const { locked } = await lockedBrowserBackup();
    await inProfile("ikid", fillEveryTable);
    const before = await inProfile("ikid", () => prisma.transaction.count());

    const server = createApp().listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", () => r()));
    try {
      const { port } = server.address() as { port: number };
      const form = new FormData();
      form.append("file", new File([JSON.stringify(locked)], "ikid-backup-2026-12-22-locked.json", { type: "application/json" }));
      const res = await fetch(`http://127.0.0.1:${port}/api/settings/import.json?mode=replace`, { method: "POST", body: form });
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).toContain(LOCKED_FILE_REFUSED);
      // Sent as a JSON body instead: the same answer.
      const asJson = await fetch(`http://127.0.0.1:${port}/api/settings/import.json?mode=replace`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(locked),
      });
      expect(asJson.status).toBe(400);
    } finally {
      await new Promise((r) => server.close(r));
    }
    expect(await inProfile("ikid", () => prisma.transaction.count())).toBe(before);
  }, slow(60_000));
});

const dataOfDoc = (d: ExportDocument) => json(d.data);
