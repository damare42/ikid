/**
 * The browser build's first visit.
 *
 * A first visit used to generate two years of sample data and save it before
 * the person had said what they wanted. Now nothing is saved until they pick
 * one of three ways to start — their own data, the sample data, or a backup
 * file — and the welcome screen is driven by `browserStorage.firstRun`.
 *
 * What these pin: the first visit writes nothing; each choice leaves the
 * right thing stored; a private window (no storage) can still get past the
 * welcome screen; and saved data the page can't read still opens read-only,
 * never as a first visit that could be saved over it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import {
  flush, handle, memoryBackend, persistStatus, ready, setPersistBackend, SNAPSHOT_VERSION,
} from "../../../client/src/demo/index.js";
import type { PersistBackend, Snapshot } from "../../../client/src/demo/persist.js";
import { DEFAULT_CATEGORIES } from "../services/defaults.js";

type Status = {
  isDemo: boolean;
  browserStorage: { enabled: boolean; firstRun: boolean; readOnly: { reason: string } | null };
};
const status = () => handle("GET", "/api/demo/status", undefined) as Promise<Status>;
const txnTotal = async () =>
  ((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total;
type Stored = { transaction: unknown[]; category: unknown[]; goal: { name: string }[]; setting: { key: string }[] };
const stored = (snap: Snapshot | null) => snap!.store as unknown as Stored;

const restoreReplace = (doc: unknown, filename = "ikid-backup-2026-12-20.json") => {
  const f = new FormData();
  f.append("file", new File([JSON.stringify(doc)], filename, { type: "application/json" }));
  return handle("POST", "/api/settings/import.json?mode=replace", f) as Promise<{
    summary: { transactions: number; goals: number };
  }>;
};

/** A backup file made the way a person would: their own data, exported. */
async function fixtureBackup() {
  setPersistBackend(memoryBackend());
  await handle("POST", "/api/demo/start-own", undefined);
  const f = new FormData();
  f.append("file", new File([
    "Date,Description,Amount\n2026-10-01,STARBUCKS #12,-5.75\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00",
  ], "oct.csv", { type: "text/csv" }));
  const p = (await handle("POST", "/api/imports/preview", f)) as {
    rows: { suggestedCategoryId: number | null }[];
  };
  await handle("POST", "/api/imports/commit", {
    filename: "oct.csv", fileType: "csv", accountId: null,
    rows: p.rows.map((r) => ({ ...r, categoryId: r.suggestedCategoryId })),
  });
  await handle("POST", "/api/goals", { name: "Roof", targetAmount: 12000 });
  return JSON.parse(JSON.stringify(await handle("GET", "/api/settings/export.json", undefined)));
}

let backend: ReturnType<typeof memoryBackend>;
beforeEach(() => {
  backend = memoryBackend();
  setPersistBackend(backend);
});

describe("first visit", () => {
  it("saves nothing and reports firstRun, with the default categories ready", async () => {
    const s = await status();
    expect(s.browserStorage.firstRun).toBe(true);
    expect(s.browserStorage.readOnly).toBeNull();
    expect(s.isDemo).toBe(false);
    expect(await txnTotal()).toBe(0);
    await flush();
    expect(await backend.load()).toBeNull();
    expect(backend.saves).toBe(0);

    // Leaving without choosing: the next visit is a first visit again.
    setPersistBackend(backend);
    expect((await status()).browserStorage.firstRun).toBe(true);
  }, slow(30_000));

  it("Start with my own data: saves an empty Ikid with the default categories", async () => {
    await status();
    await handle("POST", "/api/demo/start-own", undefined);
    expect((await status()).browserStorage.firstRun).toBe(false);
    await flush();
    const snap = await backend.load();
    expect(snap?.version).toBe(SNAPSHOT_VERSION);
    expect(stored(snap).transaction).toHaveLength(0);
    expect(stored(snap).category).toHaveLength(DEFAULT_CATEGORIES.length);
    expect(DEFAULT_CATEGORIES).toHaveLength(23);

    // Remembered: a reload opens on the dashboard, not the welcome screen.
    setPersistBackend(backend);
    expect((await status()).browserStorage.firstRun).toBe(false);
  }, slow(30_000));

  it("Try with sample data: saves the sample data", async () => {
    await handle("POST", "/api/demo/load", undefined);
    const s = await status();
    expect(s.browserStorage.firstRun).toBe(false);
    expect(s.isDemo).toBe(true);
    await flush();
    expect(stored(await backend.load()).transaction.length).toBeGreaterThan(500);

    setPersistBackend(backend);
    const after = await status();
    expect(after).toMatchObject({ isDemo: true, browserStorage: { firstRun: false } });
  }, slow(30_000));

  it("I have a backup file: saves exactly what the file holds", async () => {
    const doc = await fixtureBackup();
    setPersistBackend(backend);
    expect((await status()).browserStorage.firstRun).toBe(true);

    const r = await restoreReplace(doc);
    expect(r.summary.transactions).toBe(doc.data.transactions.length);
    // Already saved when it answers — the page reloads straight away, so
    // there's no waiting for the usual delayed save.
    expect(stored(await backend.load()).transaction).toHaveLength(3);
    expect((await status()).browserStorage.firstRun).toBe(false);
    await flush();
    const snap = stored(await backend.load());
    expect(snap.transaction).toHaveLength(3);
    expect(snap.transaction).toHaveLength(doc.data.transactions.length);
    expect(snap.goal.map((g) => g.name)).toEqual(["Roof"]);

    setPersistBackend(backend);
    expect(await status()).toMatchObject({ isDemo: false, browserStorage: { firstRun: false } });
    expect(await txnTotal()).toBe(3);
  }, slow(30_000));

  it("a file that isn't a backup leaves it a first visit, with nothing saved", async () => {
    await expect(restoreReplace({ hello: "world" }, "notes.json")).rejects.toThrow();
    expect((await status()).browserStorage.firstRun).toBe(true);
    await flush();
    expect(await backend.load()).toBeNull();
  }, slow(30_000));

  it("a merge import doesn't count as a choice", async () => {
    const doc = await fixtureBackup();
    setPersistBackend(backend);
    await handle("POST", "/api/settings/import.json?mode=merge", doc);
    expect((await status()).browserStorage.firstRun).toBe(true);
  }, slow(30_000));
});

describe("with no storage (a private window)", () => {
  it("start-own still ends the first visit, so the welcome screen doesn't come back", async () => {
    setPersistBackend(null);
    expect((await status()).browserStorage).toMatchObject({ enabled: false, firstRun: true });
    await handle("POST", "/api/demo/start-own", undefined);
    expect((await status()).browserStorage.firstRun).toBe(false);
  }, slow(30_000));

  it("so do the sample data and a backup file", async () => {
    setPersistBackend(null);
    await handle("POST", "/api/demo/load", undefined);
    expect((await status()).browserStorage.firstRun).toBe(false);

    const doc = await fixtureBackup();
    setPersistBackend(null);
    await restoreReplace(doc);
    expect((await status()).browserStorage.firstRun).toBe(false);
  }, slow(30_000));
});

describe("saved data this page can't use still wins", () => {
  async function ownData(): Promise<Snapshot> {
    await handle("POST", "/api/demo/start-own", undefined);
    await handle("POST", "/api/goals", { name: "MY REAL GOAL" });
    await flush();
    return (await backend.load())!;
  }

  it("a newer record opens read-only, never as a first visit", async () => {
    const newer = { ...(await ownData()), version: SNAPSHOT_VERSION + 1 };
    await backend.put(newer);
    const savesBefore = backend.saves;
    setPersistBackend(backend);
    const s = await status();
    expect(s.browserStorage.readOnly?.reason).toBe("newer");
    expect(s.browserStorage.firstRun).toBe(false);
    // None of the three choices can replace it.
    for (const url of ["/api/demo/start-own", "/api/demo/load"]) {
      await expect(handle("POST", url, undefined)).rejects.toThrow(/newer version/);
    }
    await expect(restoreReplace({ format: "ikid-export" })).rejects.toThrow(/newer version/);
    await flush();
    expect(backend.saves).toBe(savesBefore);
    expect(await backend.load()).toEqual(newer);
  }, slow(30_000));

  it("an unreadable record opens read-only, never as a first visit", async () => {
    const before = await ownData();
    const broken: PersistBackend = {
      load: async () => { throw new Error("UnknownError: internal IndexedDB error"); },
      save: async () => { throw new Error("must not write"); },
      generation: async () => { throw new Error("UnknownError"); },
      clear: async () => { throw new Error("must not clear"); },
      keepAside: async () => { throw new Error("must not write"); },
      keptAside: async () => null,
    };
    setPersistBackend(broken);
    await ready();
    expect(persistStatus()).toMatchObject({ firstRun: false, readOnly: { reason: "unreadable" } });
    await expect(handle("POST", "/api/demo/start-own", undefined)).rejects.toThrow();
    expect(await backend.load()).toEqual(before);
  }, slow(30_000));
});

describe("two tabs on a first visit", () => {
  it("another tab's choice is picked up, and never written over by this tab's", async () => {
    await status(); // this tab: on the welcome screen
    // The other tab chose to start with its own data and added a goal.
    const other = memoryBackend();
    setPersistBackend(other);
    await handle("POST", "/api/demo/start-own", undefined);
    await handle("POST", "/api/goals", { name: "OTHER TAB" });
    await flush();
    const theirs = (await other.load())!;
    setPersistBackend(backend);
    await status();
    await backend.put(theirs);

    // This tab now picks "Try with sample data": the store first catches up
    // with what's stored, finds the other tab's own data, and refuses.
    await expect(handle("POST", "/api/demo/load", undefined)).rejects.toThrow(/your own data/);
    expect((await status()).browserStorage.firstRun).toBe(false);
    expect(stored(await backend.load()).goal.map((g) => g.name)).toEqual(["OTHER TAB"]);
  }, slow(30_000));

  it("a choice that loses the race to another tab's save is refused, not saved over it", async () => {
    await status(); // this tab: on the welcome screen, nothing stored yet
    const theirs: Snapshot = {
      version: SNAPSHOT_VERSION, savedAt: new Date().toISOString(), nextId: 1000, generation: 1,
      store: { ...(await (async () => {
        const other = memoryBackend();
        setPersistBackend(other);
        await handle("POST", "/api/demo/start-own", undefined);
        await handle("POST", "/api/goals", { name: "OTHER TAB" });
        await flush();
        return (await other.load())!.store as object;
      })()) },
    };
    setPersistBackend(backend);
    await status();
    // Stored between this tab's catch-up check and its write: only the
    // generation check stands in the way.
    const realSave = backend.save.bind(backend);
    let raced = false;
    backend.save = async (s, expected) => {
      if (!raced) { raced = true; await backend.put(theirs); }
      return realSave(s, expected);
    };
    await expect(handle("POST", "/api/demo/start-own", undefined)).rejects.toThrow(/another tab/);
    expect(stored(await backend.load()).goal.map((g) => g.name)).toEqual(["OTHER TAB"]);
    expect((await status()).browserStorage.firstRun).toBe(false);
  }, slow(30_000));
});
