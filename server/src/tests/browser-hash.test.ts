/**
 * The browser version and the server compute the same duplicate hash.
 *
 * They didn't: the browser build swapped `node:crypto` for a non-SHA stand-in,
 * so the same transaction had one hash on the server and another in the
 * browser. Re-importing a statement after moving data between them counted
 * every row twice. `dedupe.ts` now uses SHA-256 from @noble/hashes in both,
 * and snapshot migration 1 → 2 rehashes what the old browser build stored.
 *
 * `node:crypto` is used below as the reference — it is what the server hashed
 * with until now, so matching it also means existing server data still matches.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import type { ImportPreview } from "@shared/types";
import {
  flush, handle, memoryBackend, persistStatus, setPersistBackend, SNAPSHOT_VERSION, startEmpty,
} from "../../../client/src/demo/index.js";
import { classifySnapshot, type Snapshot } from "../../../client/src/demo/persist.js";
import {
  legacyBrowserDigest, legacyTransactionHash, rehashTransactions,
} from "../../../client/src/demo/rehash.js";
import { extractMerchant } from "../services/categorization.js";
import { transactionHash, uniqueHash } from "../services/dedupe.js";

const norm = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/\s+/g, " ").trim();
/** The server's hash as it was computed before this change, with node:crypto. */
const nodeHash = (t: { date: string; amount: number; description: string; merchant?: string | null; accountId?: number | null }) =>
  createHash("sha256")
    .update([t.date, t.amount.toFixed(2), norm(t.description), norm(t.merchant), t.accountId != null ? String(t.accountId) : ""].join("|"))
    .digest("hex");

const CASES = [
  { date: "2026-10-01", amount: -5.75, description: "STARBUCKS STORE 1234 ATLANTA GA", merchant: "Starbucks", accountId: null },
  { date: "2026-03-09", amount: -12.4, description: "café žďár 東京 ☕", merchant: "Café Žďár", accountId: 7 },
  { date: "2024-02-29", amount: 2500, description: "ACME PAYROLL DIRECT DEP", merchant: null, accountId: 1 },
  { date: "1999-12-31", amount: -0.01, description: "  Maleda   Market  ", merchant: "  maleda market", accountId: 12 },
  { date: "2026-01-01", amount: -1234567.891, description: "Ünïcödé 🎉 refund — “quoted”", merchant: "Ünïcödé 🎉", accountId: 3 },
  { date: "2026-06-15", amount: 0, description: "", merchant: "", accountId: 0 },
];

describe("one duplicate hash for server and browser", () => {
  it("is SHA-256 of the key, byte-for-byte what node:crypto gives", () => {
    for (const c of CASES) expect(transactionHash(c), c.description).toBe(nodeHash(c));
    // A published SHA-256 vector, so this can't pass by both sides being wrong the same way.
    expect(createHash("sha256").update("abc").digest("hex")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("an import in the browser stores the hash the server would", async () => {
    const b = memoryBackend();
    setPersistBackend(b);
    await startEmpty();
    const csv = ["Date,Description,Amount", ...CASES.slice(0, 2).map((c) => `${c.date},${c.description},${c.amount}`)].join("\n");
    const f = new FormData();
    f.append("file", new File([csv], "s.csv", { type: "text/csv" }));
    const p = (await handle("POST", "/api/imports/preview", f)) as ImportPreview;
    await handle("POST", "/api/imports/commit", {
      filename: p.filename, fileType: p.fileType, accountId: null,
      rows: p.rows.map((r) => ({ date: r.date, description: r.description, amount: r.amount, merchant: r.merchant })),
    });
    await flush();
    const saved = (await b.load()) as Snapshot<{ transaction: { hash: string }[] }>;
    const stored = saved.store.transaction.map((t) => t.hash).sort();
    const expected = CASES.slice(0, 2)
      .map((c) => nodeHash({ ...c, merchant: extractMerchant(c.description), accountId: null }))
      .sort();
    expect(stored).toEqual(expected);
  }, slow(30_000));
});

describe("the old browser digest, kept only to recognise what it wrote", () => {
  it("matches what the removed node:crypto shim produced", () => {
    // Captured from client/src/demo/node-crypto-shim.ts before it was deleted.
    expect(legacyBrowserDigest("")).toBe("00000000cbf29ce49e3779ba4b3d18f93c6ef373ca87950edaa66d2d49d21123");
    expect(legacyBrowserDigest("2026-10-01|-5.75|STARBUCKS STORE 1234 ATLANTA GA|STARBUCKS||")).toBe(
      "9012775d2e610961888f783f854415722da0599a97da67d9ec6cac13a85978ef",
    );
    expect(legacyBrowserDigest("2026-03-09|-12.40|CAFÉ ŽĎÁR 東京 ☕|CAFÉ ŽĎÁR|7")).toBe(
      "e5ca5ff4c272faf21ad27a55932c833686526455e3c35084b96811100173bd29",
    );
  });
});

describe("uniqueHash", () => {
  it("suffixes a repeat with the forced-duplicate marker and records what it hands out", () => {
    const used = new Set<string>();
    expect(uniqueHash("abc", used)).toBe("abc");
    expect(uniqueHash("abc", used)).toBe("abc:dup-2");
    expect(uniqueHash("abc", used)).toBe("abc:dup-3");
    expect([...used]).toEqual(["abc", "abc:dup-2", "abc:dup-3"]);
  });
});

describe("rehashTransactions (snapshot 1 → 2)", () => {
  const row = (id: number, over: Record<string, unknown>): Record<string, unknown> => ({
    id, date: new Date("2026-10-01"), description: "KROGER #456", amount: -82.1, accountId: 4, merchantId: 50, ...over,
  });
  const key = { date: "2026-10-01", description: "KROGER #456", amount: -82.1, accountId: 4 };

  it("recovers the import-time merchant from the old hash, even after a rename", () => {
    const imported = legacyTransactionHash({ ...key, merchant: extractMerchant("KROGER #456") });
    const out = rehashTransactions({
      merchant: [{ id: 50, name: "Renamed by a merge" }],
      transaction: [row(1, { hash: imported })],
    }).transaction as { hash: string }[];
    expect(out[0].hash).toBe(nodeHash({ ...key, merchant: extractMerchant("KROGER #456") }));
  });

  it("keeps suffixes, manual keys and existing SHA-256 hashes, and keeps every hash unique", () => {
    const merchant = extractMerchant("KROGER #456");
    const sha = nodeHash({ ...key, merchant });
    const legacy = legacyTransactionHash({ ...key, merchant });
    const store = {
      merchant: [{ id: 50, name: "Kroger" }],
      transaction: [
        row(3, { hash: `${legacy}:dup-1700000000000-0` }), // "import anyway"
        row(1, { hash: legacy }),
        row(2, { hash: legacy }), // a second copy the old key couldn't tell apart
        row(4, { hash: "demo-manual-1-0.5" }),
        row(5, { hash: sha, description: "Edited after import", merchantId: null }), // unrecognised
        row(6, { hash: "x", date: new Date("not a date") }),
      ],
    };
    const before = structuredClone(store);
    const out = rehashTransactions(store).transaction as { id: number; hash: string }[];
    const byId = new Map(out.map((t) => [t.id, t.hash]));
    expect(byId.get(1)).toBe(sha);
    expect(byId.get(2)).toBe(`${sha}:dup-2`);
    expect(byId.get(3)).toBe(`${sha}:dup-1700000000000-0`);
    expect(byId.get(4)).toBe("demo-manual-1-0.5");
    expect(byId.get(5)).toBe(nodeHash({ ...key, description: "Edited after import", merchant: extractMerchant("Edited after import") }));
    expect(new Set(out.map((t) => t.hash)).size).toBe(out.length);
    // Same rows, same order, only the hash touched; the input isn't mutated.
    expect(out.map(({ hash: _h, ...r }) => r)).toEqual(before.transaction.map(({ hash: _h, ...r }) => r));
    expect(store).toEqual(before);
  });

  it("is the registered step from version 1", () => {
    const legacy = legacyTransactionHash({ ...key, merchant: "KROGER" });
    const r = classifySnapshot({
      version: 1, savedAt: "2026-01-01T00:00:00.000Z", nextId: 60,
      store: { merchant: [{ id: 50, name: "Kroger" }], transaction: [row(1, { hash: legacy })] },
    });
    expect(SNAPSHOT_VERSION).toBeGreaterThanOrEqual(2);
    expect(r).toMatchObject({ kind: "ok", migratedFrom: 1 });
    const hash = (r as unknown as { snapshot: Snapshot<{ transaction: { hash: string }[] }> }).snapshot.store.transaction[0].hash;
    expect(hash).toBe(nodeHash({ ...key, merchant: "KROGER" }));
  });
});

describe("data saved by the old browser build", () => {
  const CSV = [
    "Date,Description,Amount,Balance",
    "2026-10-01,STARBUCKS STORE 1234 ATLANTA GA,-5.75,994.25",
    "2026-10-02,KROGER #456,-82.10,912.15",
    "2026-10-03,ACME PAYROLL DIRECT DEP,2500.00,3412.15",
    "2026-10-04,CAFÉ ŽĎÁR 東京,-31.00,3381.15",
  ].join("\n");
  const form = () => {
    const f = new FormData();
    f.append("file", new File([CSV], "october.csv", { type: "text/csv" }));
    return f;
  };
  const preview = () => handle("POST", "/api/imports/preview", form()) as Promise<ImportPreview>;
  const commit = (p: ImportPreview) =>
    handle("POST", "/api/imports/commit", {
      filename: p.filename, fileType: p.fileType, accountId: null,
      rows: p.rows.map((r) => ({ date: r.date, description: r.description, amount: r.amount, merchant: r.merchant })),
    }) as Promise<{ created: number; duplicates: number }>;

  type Txn = { id: number; hash: string; date: Date; description: string; amount: number; merchantId: number | null; accountId: number | null };
  type Store = { transaction: Txn[]; merchant: { id: number; name: string }[] };

  let b: ReturnType<typeof memoryBackend>;
  let v1: Snapshot<Store>;

  /** A version-1 snapshot as the old build wrote it: own data, one import, shim hashes. */
  beforeEach(async () => {
    b = memoryBackend();
    setPersistBackend(b);
    await startEmpty();
    await commit(await preview());
    await flush();
    const now = (await b.load()) as Snapshot<Store>;
    const store = structuredClone(now.store);
    for (const t of store.transaction) {
      t.hash = legacyTransactionHash({
        date: t.date.toISOString().slice(0, 10), amount: t.amount, description: t.description,
        merchant: extractMerchant(t.description), accountId: t.accountId,
      });
    }
    // A merchant renamed since import: the stored name no longer feeds the hash.
    const kroger = store.transaction.find((t) => t.description.startsWith("KROGER"))!;
    store.merchant.find((m) => m.id === kroger.merchantId)!.name = "Neighbourhood grocer";
    v1 = { ...now, version: 1, store };
    await b.put(v1);
  });

  it("is brought forward to SHA-256, saved at the current version, otherwise unchanged", async () => {
    setPersistBackend(b);
    const list = (await handle("GET", "/api/transactions?pageSize=50", undefined)) as { total: number };
    expect(list.total).toBe(4);
    expect(persistStatus().readOnly).toBeNull();
    await flush();

    const saved = (await b.load()) as Snapshot<Store>;
    expect(saved.version).toBe(SNAPSHOT_VERSION);
    for (const t of saved.store.transaction) {
      expect(t.hash).toBe(nodeHash({
        date: t.date.toISOString().slice(0, 10), amount: t.amount, description: t.description,
        merchant: extractMerchant(t.description), accountId: t.accountId,
      }));
    }
    const strip = (s: Store) => s.transaction.map(({ hash: _h, ...r }) => r);
    expect(strip(saved.store)).toEqual(strip(v1.store));
    expect(saved.store.merchant).toEqual(v1.store.merchant);
    expect(saved.nextId).toBe(v1.nextId);
  }, slow(30_000));

  it("flags every row of the same statement as a duplicate on re-import", async () => {
    setPersistBackend(b);
    const p = await preview();
    expect(p.rows.map((r) => r.duplicate)).toEqual([true, true, true, true]);
    const r = await commit(p);
    expect(r).toMatchObject({ created: 0, duplicates: 4 });
  }, slow(30_000));
});
