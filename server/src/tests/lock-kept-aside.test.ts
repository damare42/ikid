/**
 * The copies kept aside before "Start over" or a restore replaces locked
 * data (phase3-spec §3 J5): the last three, newest first, each exactly as it
 * was stored — so a second start over no longer loses the first copy.
 *
 * Run against both backends: the in-memory one the other tests use, and the
 * real IndexedDB backend over a small in-Node IndexedDB (fakeIndexedDb.ts),
 * which is where the generation index lives. A copy kept aside must never
 * be in that index: only the current record's generation counts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import { installFakeIndexedDb, type FakeIndexedDb } from "./fakeIndexedDb.js";
import {
  confirmLock, flush, handle, lockState, memoryBackend, prepareLock, setPersistBackend, startEmpty, startOver,
} from "../../../client/src/demo/index.js";
import {
  KEPT_ASIDE_COPIES, indexedDbBackend, keptAsideList, type KeptAside, type PersistBackend, type StoredRecord,
} from "../../../client/src/demo/persist.js";
import { setAskOnFirstVisit } from "../../../client/src/demo/store.js";
import { STORAGE } from "../../../client/src/lib/build.js";
import { isLockedEnvelope, setIterationsForTests, unlock as unlockEnvelope } from "../services/lockCore.js";

const PHRASE = "our kitchen table";
type Goal = { id: number; name: string };
const addGoal = (name: string) => handle("POST", "/api/goals", { name, targetAmount: 100 });
const goalNames = async () => ((await handle("GET", "/api/goals", undefined)) as Goal[]).map((g) => g.name);

let idb: FakeIndexedDb;
beforeAll(() => {
  idb = installFakeIndexedDb();
});
afterAll(() => idb.uninstall());
beforeEach(() => setIterationsForTests(2_000));
afterEach(() => {
  setIterationsForTests(null);
  setAskOnFirstVisit();
});

/** A fresh IndexedDB database for each test: wipe what the last one left. */
async function freshIdb(): Promise<PersistBackend> {
  await indexedDbBackend.clear();
  for (const key of ["keptAsideCopies", "keptAside"]) idb.putRaw(STORAGE.database, "snapshots", key, undefined);
  return indexedDbBackend;
}

const backends: [string, () => Promise<PersistBackend>][] = [
  ["in memory", async () => memoryBackend() as unknown as PersistBackend],
  ["IndexedDB", freshIdb],
];

async function namesIn(record: StoredRecord): Promise<string[]> {
  const out = await unlockEnvelope<{ store: { goal: Goal[] } }>(record, { phrase: PHRASE });
  if (!out.ok) throw new Error(`couldn't open: ${out.reason}`);
  return out.payload.store.goal.map((g) => g.name);
}

/**
 * Add a goal named `name` to what's open, lock it, reload (a fresh page, so
 * it's locked and the phrase forgotten), and start over. Returns the locked
 * record exactly as it was stored before start over replaced it.
 */
async function lockForgetAndStartOver(b: PersistBackend, name: string): Promise<string> {
  await addGoal(name);
  await flush();
  const prep = await prepareLock(PHRASE);
  if (!prep.ok) throw new Error(prep.reason);
  const done = await confirmLock(prep.recoveryCode.slice(-4));
  if (!done.ok) throw new Error(done.reason);
  setPersistBackend(b);
  await handle("GET", "/api/demo/status", undefined);
  expect(lockState()).toBe("locked");
  const before = await b.load();
  expect(isLockedEnvelope(before)).toBe(true);
  expect(await startOver("erase")).toEqual({ ok: true });
  // Only the current record's generation counts: the one start over just wrote.
  const now = await b.load();
  expect(isLockedEnvelope(now)).toBe(false);
  expect(await b.generation()).toBe((now as { generation: number }).generation);
  expect(await b.generation()).toBe((before as { generation: number }).generation + 1);
  return JSON.stringify(before);
}

describe.each(backends)("kept aside (%s)", (_name, make) => {
  it("three start overs keep three copies, newest first, byte for byte; a fourth drops only the oldest", async () => {
    const b = await make();
    setPersistBackend(b);
    await startEmpty();
    const copies: string[] = [];
    for (const name of ["FIRST", "SECOND", "THIRD"]) copies.unshift(await lockForgetAndStartOver(b, name));

    let kept = await b.keptAside();
    expect(kept).toHaveLength(3);
    expect(kept.map((k) => JSON.stringify(k.record))).toEqual(copies);
    // Each still opens with its phrase, holding what was there then.
    expect(await namesIn(kept[0].record)).toEqual(["THIRD"]);
    expect(await namesIn(kept[2].record)).toEqual(["FIRST"]);
    for (const k of kept) expect(typeof k.keptAt).toBe("string");

    copies.unshift(await lockForgetAndStartOver(b, "FOURTH"));
    kept = await b.keptAside();
    expect(kept).toHaveLength(KEPT_ASIDE_COPIES);
    expect(kept.map((k) => JSON.stringify(k.record))).toEqual(copies.slice(0, 3));
    expect(await namesIn(kept[0].record)).toEqual(["FOURTH"]);
    expect(await namesIn(kept[2].record)).toEqual(["SECOND"]);

    // Reloaded: the same copies, and the current record is the empty one.
    setPersistBackend(b);
    expect(await goalNames()).toEqual([]);
    expect((await b.keptAside()).map((k) => JSON.stringify(k.record))).toEqual(copies.slice(0, 3));
  }, slow(60_000));
});

describe("IndexedDB: the list never reaches the generation index", () => {
  it("copies with lower generations than the current record don't change what generation() says", async () => {
    const b = await freshIdb();
    const snap = (generation: number) => ({ version: 3, savedAt: "x", nextId: 1, generation, store: {} });
    expect(await b.save(snap(7), null)).toEqual({ ok: true });
    for (const g of [1, 2, 3, 4]) await b.keepAside(snap(g));
    // Stored as a list: an array, so no top-level generation to index.
    const raw = idb.raw(STORAGE.database, "snapshots", "keptAsideCopies");
    expect(Array.isArray(raw)).toBe(true);
    expect((raw as unknown as Record<string, unknown>).generation).toBeUndefined();
    expect((raw as KeptAside[]).map((k) => (k.record as { generation: number }).generation)).toEqual([4, 3, 2]);
    expect(await b.generation()).toBe(7);
    // And the compare-and-set still sees 7.
    expect(await b.save(snap(8), 6)).toEqual({ ok: false, storedGeneration: 7 });
    expect(await b.save(snap(8), 7)).toEqual({ ok: true });
    expect(await b.generation()).toBe(8);
  });

  it("migrates the single copy an older build kept under keptAside into the list", async () => {
    const b = await freshIdb();
    const old = { keptAt: "2026-12-01T10:00:00.000Z", record: { v: 1, generation: 3, locked: "OLD COPY" } };
    idb.putRaw(STORAGE.database, "snapshots", "keptAside", old);
    await b.save({ version: 3, savedAt: "x", nextId: 1, generation: 5, store: {} }, null);

    // Read as a list of one, exactly as it was.
    expect(await b.keptAside()).toEqual([old]);
    expect(await b.generation()).toBe(5);

    await b.keepAside({ v: 1, generation: 5, locked: "NEW COPY" } as unknown as StoredRecord);
    const kept = await b.keptAside();
    expect(kept.map((k) => (k.record as unknown as { locked: string }).locked)).toEqual(["NEW COPY", "OLD COPY"]);
    expect(kept[1]).toEqual(old);
    // Moved, not copied: the old key is gone once the list is written.
    expect(idb.raw(STORAGE.database, "snapshots", "keptAside")).toBeUndefined();
    expect(await b.generation()).toBe(5);
  });
});

describe("keptAsideList", () => {
  const copy = (keptAt: string, n: number): KeptAside => ({ keptAt, record: { n } as unknown as StoredRecord });

  it("is newest first, at most three, the legacy copy merged in by its time, anything else dropped", () => {
    const list = [copy("2026-12-05T00:00:00Z", 5), copy("2026-12-03T00:00:00Z", 3)];
    expect(keptAsideList(list, copy("2026-12-04T00:00:00Z", 4)).map((k) => (k.record as unknown as { n: number }).n)).toEqual([5, 4, 3]);
    expect(keptAsideList([...list, copy("2026-12-01T00:00:00Z", 1)], copy("2026-12-02T00:00:00Z", 2))).toHaveLength(3);
    expect(keptAsideList(undefined, undefined)).toEqual([]);
    expect(keptAsideList(null, copy("2026-12-01T00:00:00Z", 1))).toHaveLength(1);
    expect(keptAsideList([{ nope: true }, null, 7, ...list], { keptAt: 5 })).toEqual(list);
  });
});
