/**
 * Backup and restore in the browser version.
 *
 * The export is the installed app's lossless `ikid-export` document, so it is
 * checked against the server's own validator, and a round trip through it has
 * to reproduce the data exactly.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import type { ImportPreview } from "@shared/types";
import {
  DemoHttpError, LAST_EXPORT_KEY, flush, handle, memoryBackend, ready, setPersistBackend,
} from "../../../client/src/demo/index.js";
import { db, insert, type DemoStore, type Row } from "../../../client/src/demo/store.js";
import { extractMerchant } from "../services/categorization.js";
import { transactionHash } from "../services/dedupe.js";
import { legacyTransactionHash } from "../services/hashRecovery.js";
import { parseExportDocument, type ExportDocument } from "../services/exportService.js";

const exportDoc = () => handle("GET", "/api/settings/export.json", undefined) as Promise<ExportDocument>;
const restore = (doc: unknown, mode: "merge" | "replace") => {
  const f = new FormData();
  f.append("file", new File([JSON.stringify(doc)], "backup.json", { type: "application/json" }));
  return handle("POST", `/api/settings/import.json?mode=${mode}`, f) as Promise<{
    summary: { transactions: number; duplicateTransactions: number; goals: number; assets: number };
  }>;
};
const status = () => handle("GET", "/api/demo/status", undefined) as Promise<{
  isDemo: boolean; browserStorage: { lastExportAt: string | null };
}>;
/** The document minus the parts that legitimately differ between two exports. */
const comparable = (d: ExportDocument) => ({ ...d, exportedAt: undefined });

async function ownDataWithSomeOfEverything() {
  await handle("POST", "/api/demo/start-own", undefined);
  const f = new FormData();
  f.append("file", new File([
    "Date,Description,Amount\n2026-10-01,STARBUCKS #12,-5.75\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00",
  ], "oct.csv", { type: "text/csv" }));
  const p = (await handle("POST", "/api/imports/preview", f)) as { rows: { date: string; description: string; amount: number; suggestedCategoryId: number | null }[] };
  await handle("POST", "/api/imports/commit", {
    filename: "oct.csv", fileType: "csv", accountId: null,
    rows: p.rows.map((r) => ({ ...r, categoryId: r.suggestedCategoryId })),
  });
  await handle("POST", "/api/goals", { name: "Roof", targetAmount: 12000, deadline: "2028-04-01" });
  await handle("POST", "/api/networth/assets", { name: "Car", kind: "vehicle", isLiability: false, value: 9000, date: "2026-10-01" });
}

beforeEach(() => {
  setPersistBackend(memoryBackend());
});

describe("browser backup", () => {
  it("exports a document the server's own validator accepts", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();
    expect(() => parseExportDocument(JSON.parse(JSON.stringify(doc)))).not.toThrow();
    expect(doc.data.transactions).toHaveLength(3);
    expect(doc.data.imports).toHaveLength(1);
    expect(doc.data.transactions[0].import?.filename).toBe("oct.csv");
    expect(doc.data.goals.map((g) => g.name)).toContain("Roof");
    expect(doc.data.assets.find((a) => a.name === "Car")?.snapshots).toEqual([{ date: "2026-10-01", value: 9000 }]);
  }, slow(30_000));

  it("round-trips exactly: export, wipe, restore, export again", async () => {
    await ownDataWithSomeOfEverything();
    const before = await exportDoc();

    setPersistBackend(memoryBackend()); // a different browser, on its first visit
    await restore(JSON.parse(JSON.stringify(before)), "replace");
    const after = await exportDoc();

    expect(comparable(after)).toEqual(comparable(before));
    expect((await status()).isDemo).toBe(false);
  }, slow(30_000));

  it("a restore over the demo is still not demo after a reload", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();
    const backend = memoryBackend();
    setPersistBackend(backend);
    await handle("POST", "/api/demo/load", undefined);
    expect((await status()).isDemo).toBe(true);
    await restore(doc, "replace");
    await flush();
    setPersistBackend(backend); // reload
    expect((await status()).isDemo).toBe(false);
    const total = ((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total;
    expect(total).toBe(3);
  }, slow(30_000));

  it("a restore the browser can't save says so and keeps the old data", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();
    const backend = memoryBackend();
    setPersistBackend(backend);
    await handle("POST", "/api/demo/start-own", undefined);
    await handle("POST", "/api/accounts", { name: "Kept", type: "checking" });
    await flush();
    const before = JSON.stringify(await backend.load());
    const realSave = backend.save.bind(backend);
    backend.save = async () => { throw new Error("QuotaExceededError"); };
    const err = await restore(doc, "replace").catch((e) => e);
    expect(err).toBeInstanceOf(DemoHttpError);
    expect((err as DemoHttpError).status).toBe(507);
    expect((err as Error).message).toMatch(/nothing was replaced/);
    backend.save = realSave;
    expect(JSON.stringify(await backend.load())).toBe(before);
    const accounts = (await handle("GET", "/api/accounts", undefined)) as { name: string }[];
    expect(accounts.map((a) => a.name)).toContain("Kept");
  }, slow(30_000));

  it("re-importing the same backup with merge adds nothing", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();
    const r = await restore(doc, "merge");
    expect(r.summary).toMatchObject({ transactions: 0, duplicateTransactions: 3, goals: 0, assets: 0 });
  }, slow(30_000));

  it("records when a backup was made, without putting that in the file", async () => {
    await ownDataWithSomeOfEverything();
    expect((await status()).browserStorage.lastExportAt).toBeNull();
    const doc = await exportDoc();
    expect((await status()).browserStorage.lastExportAt).toBe(doc.exportedAt);
    expect(doc.data.settings[LAST_EXPORT_KEY]).toBeUndefined();

    // …and the GET that recorded it is saved, though GETs normally aren't.
    const backend = memoryBackend();
    setPersistBackend(backend);
    await ownDataWithSomeOfEverything();
    await exportDoc();
    await flush();
    setPersistBackend(backend);
    expect((await status()).browserStorage.lastExportAt).not.toBeNull();
  }, slow(30_000));

  it("won't merge a backup into the demo, but replace restores over it", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();

    setPersistBackend(memoryBackend());
    await handle("POST", "/api/demo/load", undefined);
    expect((await status()).isDemo).toBe(true);
    await expect(restore(doc, "merge")).rejects.toThrow(/Restore from a backup file/);
    await restore(doc, "replace");
    const total = ((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total;
    expect(total).toBe(3);
  }, slow(30_000));

  it("rejects files that aren't an Ikid export, readably", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await expect(restore({ hello: "world" }, "merge")).rejects.toThrow(/doesn't look like an ikid export/);
    const f = new FormData();
    f.append("file", new File(["{not json"], "x.json"));
    await expect(handle("POST", "/api/settings/import.json", f)).rejects.toBeInstanceOf(DemoHttpError);
  }, slow(30_000));
});

// ---------------------------------------------------------------------------
// Whole-store fidelity
// ---------------------------------------------------------------------------

const post = (url: string, body?: unknown) => handle("POST", url, body);
const CSV = "Date,Description,Amount\n2026-10-01,STARBUCKS #12,-5.75\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00";
const csvForm = () => {
  const f = new FormData();
  f.append("file", new File([CSV], "oct.csv", { type: "text/csv" }));
  return f;
};

/** Own data with a row in every table the store has. */
async function everyTableFilled() {
  await ownDataWithSomeOfEverything();
  const acct = (await post("/api/accounts", { name: "Everyday", type: "checking" })) as { id: number };
  await post("/api/transactions/assign-account", { ids: [db().transaction[0].id], accountId: acct.id });
  db().transaction[1].cleared = true; // reconciled

  const groceries = db().category.find((c) => c.name === "Groceries")!;
  await post("/api/rules", { keyword: "maleda", categoryId: groceries.id });
  await handle("PUT", "/api/budgets", { categoryId: groceries.id, monthlyLimit: 450 });

  // A merge, remembered as aliases.
  const a = insert("merchant", { name: "Maleda Market" });
  const b = insert("merchant", { name: "Maleda" });
  await post("/api/merchants/merge", { ids: [b.id, a.id] });

  // Investment accounts with a type, and their quarters.
  for (const [name, accountType] of [["Work 401k", "401k"], ["Roth", "roth"]] as const) {
    const asset = (await post("/api/networth/assets", { name, kind: "investment", accountType, value: 0 })) as { id: number };
    await post(`/api/networth/assets/${asset.id}/quarters`, { quarter: "2026-Q1", beginning: 1000, contributed: 500, closing: 1600 });
    await post(`/api/networth/assets/${asset.id}/quarters`, { quarter: "2026-Q2", contributed: 500, closing: 2300, unvested: 100 });
  }

  insert("tag", { name: "reimbursable" });
  await post("/api/calc/saved", { kind: "fire", name: "FIRE at 4%", inputs: { currentAge: 35 } });
  await post("/api/planner/conversations", { title: "House", messages: [{ role: "user", content: "hi" }] });
  await handle("PATCH", "/api/settings", { currency: "EUR" });

  for (const [table, rows] of Object.entries(db())) expect(rows.length, table).toBeGreaterThan(0);
}

/**
 * The store with ids and database-stamped times taken out: every reference to
 * another row becomes that row's name, so two stores built by different
 * restores compare equal exactly when they hold the same data. Calendar dates
 * compare by day, which is what the file records (a quarter's snapshot is
 * stamped at noon); a missing column and a null one are the same.
 */
function comparableStore(store: DemoStore) {
  const all = new Map<number, Row>();
  for (const rows of Object.values(store)) for (const r of rows) if (r.id != null) all.set(r.id, r);
  const label = (id: unknown) => {
    const r = all.get(id as number);
    return r ? String(r.name ?? r.filename ?? r.alias) : `missing #${String(id)}`;
  };
  const out: Record<string, string[]> = {};
  for (const [table, rows] of Object.entries(store) as [string, Row[]][]) {
    out[table] = rows
      .filter((r) => !(table === "setting" && r.key === LAST_EXPORT_KEY))
      .map((r) => {
        const o: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r).sort(([x], [y]) => x.localeCompare(y))) {
          if (k === "id" || k === "createdAt" || k === "updatedAt" || v == null) continue;
          o[k] = k.endsWith("Id") ? label(v)
            : v instanceof Date ? (k === "importedAt" ? v.toISOString() : v.toISOString().slice(0, 10))
            : v;
        }
        return JSON.stringify(o);
      })
      .sort();
  }
  return out;
}

describe("a backup holds the whole store", () => {
  it("restores every table into a fresh store exactly, including quarters, account types and merges", async () => {
    await everyTableFilled();
    const before = comparableStore(db());
    const doc = JSON.parse(JSON.stringify(await exportDoc()));
    expect(doc.data.assets.filter((a: { accountType?: string }) => a.accountType)).toHaveLength(2);

    setPersistBackend(memoryBackend());
    await handle("POST", "/api/demo/start-own", undefined); // a fresh, empty store
    await restore(doc, "replace");

    expect(comparableStore(db())).toEqual(before);
    expect(db().investmentQuarter).toHaveLength(4);
    expect(db().merchantAlias.map((a) => a.alias).sort()).toEqual(["MALEDA", "MALEDA MARKET"]);
  }, slow(30_000));

  it("keeps a merge after a restore: the next statement lands on the merged merchant", async () => {
    await everyTableFilled();
    const doc = await exportDoc();
    setPersistBackend(memoryBackend());
    await restore(doc, "replace");
    const f = new FormData();
    f.append("file", new File(["Date,Description,Amount\n2026-11-01,MALEDA MARKET,-12.00"], "nov.csv", { type: "text/csv" }));
    const p = (await post("/api/imports/preview", f)) as ImportPreview;
    await post("/api/imports/commit", { filename: "nov.csv", fileType: "csv", accountId: null, rows: p.rows });
    expect(db().merchant.filter((m) => String(m.name).startsWith("Maleda")).map((m) => m.name)).toEqual(["Maleda"]);
  }, slow(30_000));

  it("replace leaves nothing behind: no orphaned quarters, aliases or snapshots", async () => {
    await everyTableFilled();
    const doc = await exportDoc();
    setPersistBackend(memoryBackend());
    await ready();
    await handle("POST", "/api/demo/load", undefined); // the sample data, which has quarters of its own
    expect(db().investmentQuarter.length).toBeGreaterThan(0);

    await restore(doc, "replace");
    const assets = new Set(db().asset.map((a) => a.id));
    const merchants = new Set(db().merchant.map((m) => m.id));
    expect(db().investmentQuarter.filter((q) => !assets.has(q.assetId as number))).toEqual([]);
    expect(db().assetSnapshot.filter((s) => !assets.has(s.assetId as number))).toEqual([]);
    expect(db().merchantAlias.filter((a) => !merchants.has(a.merchantId as number))).toEqual([]);
    expect(db().investmentQuarter).toHaveLength(4);
  }, slow(30_000));

  it("merge adds the file's quarters with a new account, and leaves an existing one alone", async () => {
    await everyTableFilled();
    const doc = JSON.parse(JSON.stringify(await exportDoc()));
    const r = (await restore(doc, "merge")) as unknown as { summary: Record<string, number> };
    expect(r.summary).toMatchObject({ assets: 0, investmentQuarters: 0, merchantAliases: 0 });

    doc.data.assets.find((a: { name: string }) => a.name === "Roth").name = "Roth (old job)";
    const r2 = (await restore(doc, "merge")) as unknown as { summary: Record<string, number> };
    expect(r2.summary).toMatchObject({ assets: 1, investmentQuarters: 2 });
    expect(db().investmentQuarter).toHaveLength(6);
  }, slow(30_000));

  it("still restores a version-1 file, which has none of the new fields", async () => {
    await ownDataWithSomeOfEverything();
    const doc = JSON.parse(JSON.stringify(await exportDoc()));
    doc.version = 1;
    doc.appVersion = "0.7.0"; // from an install: hashes are SHA-256 already
    for (const m of doc.data.merchants) delete m.aliases;
    for (const t of doc.data.transactions) delete t.cleared;
    for (const a of doc.data.assets) { delete a.quarters; delete a.accountType; }

    setPersistBackend(memoryBackend());
    const r = await restore(doc, "replace");
    expect(r.summary.transactions).toBe(3);
    expect(db().transaction.map((t) => t.hash).sort()).toEqual(doc.data.transactions.map((t: { hash: string }) => t.hash).sort());
    expect(db().asset.find((a) => a.name === "Car")).toMatchObject({ accountType: null });
    expect(db().transaction.every((t) => t.cleared === false)).toBe(true);
  }, slow(30_000));
});

describe("a backup from the old browser build", () => {
  /** What that build exported: version 1, and its stand-in hashes, not SHA-256. */
  async function oldBrowserBackup() {
    await ownDataWithSomeOfEverything();
    const doc = JSON.parse(JSON.stringify(await exportDoc())) as ExportDocument;
    doc.version = 1;
    for (const t of doc.data.transactions) {
      t.hash = legacyTransactionHash({
        date: t.date, amount: t.amount, description: t.description,
        merchant: extractMerchant(t.description), accountId: null,
      });
    }
    return doc;
  }

  it("gets real SHA-256 hashes on restore, so the same statement is recognised", async () => {
    const doc = await oldBrowserBackup();
    setPersistBackend(memoryBackend());
    await restore(doc, "replace");

    for (const t of db().transaction) {
      expect(t.hash).toBe(transactionHash({
        date: (t.date as Date).toISOString().slice(0, 10), amount: Number(t.amount),
        description: String(t.description), merchant: extractMerchant(String(t.description)), accountId: null,
      }));
    }
    const p = (await post("/api/imports/preview", csvForm())) as ImportPreview;
    expect(p.rows.map((r) => r.duplicate)).toEqual([true, true, true]);
  }, slow(30_000));

  it("merging it twice adds nothing the second time", async () => {
    const doc = await oldBrowserBackup();
    setPersistBackend(memoryBackend());
    await restore(doc, "replace");
    const r = await restore(doc, "merge");
    expect(r.summary).toMatchObject({ transactions: 0, duplicateTransactions: 3 });
  }, slow(30_000));
});
