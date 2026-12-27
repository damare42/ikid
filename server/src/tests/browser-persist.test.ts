/**
 * The browser build keeps its data across reloads.
 *
 * A "reload" here is `setPersistBackend(sameBackend)`: it drops the in-memory
 * store's cached startup, so the next request starts the way a fresh page
 * would — from whatever the backend holds. The memory backend structured-
 * clones on save and load exactly like IndexedDB, so a test can't pass by the
 * live store and the "saved" one sharing references.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import {
  DemoHttpError, flush, handle, memoryBackend, persistStatus, ready, reset, setPersistBackend,
  setSnapshotSchema, SNAPSHOT_VERSION, startEmpty,
} from "../../../client/src/demo/index.js";
import { classifySnapshot, type PersistBackend, type Snapshot } from "../../../client/src/demo/persist.js";
import { noteOtherTabSaved, setAskOnFirstVisit } from "../../../client/src/demo/store.js";

type Goal = { id: number; name: string; deadline: string | null };
const goals = () => handle("GET", "/api/goals", undefined) as Promise<Goal[]>;
const txnTotal = async () =>
  ((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total;

let backend: ReturnType<typeof memoryBackend>;
const reload = () => setPersistBackend(backend);
/** A first visit holds nothing until the person chooses; most of these choose the sample data. */
const sample = () => handle("POST", "/api/demo/load", undefined);

beforeEach(() => {
  backend = memoryBackend();
  setPersistBackend(backend);
});

describe("browser persistence", () => {
  it("saves the sample data once chosen, so the second visit opens on the same data", async () => {
    await sample();
    await flush();
    const saved = await backend.load();
    expect(saved?.version).toBe(SNAPSHOT_VERSION);
    const before = await txnTotal();

    reload();
    expect(await txnTotal()).toBe(before);
    expect(persistStatus()).toMatchObject({ enabled: true, error: null });
    expect(persistStatus().lastSavedAt).not.toBeNull();
  }, slow(30_000));

  it("keeps a change across a reload, with dates still dates", async () => {
    await sample();
    await handle("POST", "/api/goals", { name: "Persist-test fund", targetAmount: 5000, deadline: "2027-06-01" });
    await flush();

    reload();
    const g = (await goals()).find((x) => x.name === "Persist-test fund");
    expect(g).toBeDefined();
    // goalDTO formats the deadline; if the snapshot had turned the Date into a
    // string the formatting path is where it would break.
    expect(String(g!.deadline)).toContain("2027-06-01");
    // And underneath the DTO, the stored value really is a Date again.
    const saved = await backend.load();
    const row = (saved!.store as { goal: { name: string; deadline: unknown }[] }).goal
      .find((r) => r.name === "Persist-test fund");
    expect(row!.deadline).toBeInstanceOf(Date);
  }, slow(30_000));

  it("keeps ids unique after a reload", async () => {
    await sample();
    const a = (await handle("POST", "/api/goals", { name: "A" })) as Goal;
    await flush();
    reload();
    const b = (await handle("POST", "/api/goals", { name: "B" })) as Goal;
    expect(b.id).toBeGreaterThan(a.id);
  }, slow(30_000));

  it("collapses a burst of changes into one write", async () => {
    await sample();
    await flush();
    const savesBefore = backend.saves;
    await Promise.all([
      handle("POST", "/api/goals", { name: "One" }),
      handle("POST", "/api/goals", { name: "Two" }),
      handle("POST", "/api/goals", { name: "Three" }),
    ]);
    await flush();
    expect(backend.saves - savesBefore).toBe(1);
  }, slow(30_000));

  it("doesn't write on reads", async () => {
    await sample();
    await flush();
    const savesBefore = backend.saves;
    await goals();
    await txnTotal();
    await flush();
    expect(backend.saves).toBe(savesBefore);
  }, slow(30_000));

  it("reset replaces the saved data too, not just the in-memory copy", async () => {
    await sample();
    await handle("POST", "/api/goals", { name: "Gone after reset" });
    await flush();
    await reset();

    reload();
    expect((await goals()).some((g) => g.name === "Gone after reset")).toBe(false);
  }, slow(30_000));

  it("keeps working, and says so, when the browser refuses to save", async () => {
    const failing: PersistBackend = {
      load: async () => null,
      save: async () => {
        throw new Error("QuotaExceededError");
      },
      generation: async () => null,
      clear: async () => {},
      keepAside: async () => {},
      keptAside: async () => [],
    };
    setPersistBackend(failing);
    await startEmpty();
    await handle("POST", "/api/goals", { name: "Still works" });
    await flush();
    expect((await goals()).some((g) => g.name === "Still works")).toBe(true);
    expect(persistStatus().error).toContain("Quota");

    const status = (await handle("GET", "/api/demo/status", undefined)) as {
      browserStorage: { error: string | null };
    };
    expect(status.browserStorage.error).toContain("Quota");
  }, slow(30_000));

  it("reports persistence as off where there's no storage", async () => {
    setPersistBackend(null);
    await ready();
    expect(persistStatus().enabled).toBe(false);
  }, slow(30_000));
});

describe("what counts as a change", () => {
  it("the page-view ping doesn't re-save the whole store", async () => {
    const backend = memoryBackend();
    setPersistBackend(backend);
    await ready();
    await flush();
    const before = backend.saves;
    await handle("POST", "/api/track", { event: "view" });
    await flush();
    expect(backend.saves).toBe(before);
  }, slow(30_000));
});

/**
 * Saved data this build can't use must never be replaced. Before this, a
 * snapshot from another version — or a read that merely failed — counted as
 * "nothing saved", and the sample data was generated and saved over it.
 */
describe("saved data this page can't use is never written over", () => {
  afterEach(() => setSnapshotSchema());

  /** Someone's own data: an empty start plus one goal, saved. */
  async function ownData(b: PersistBackend): Promise<Snapshot> {
    setPersistBackend(b);
    await startEmpty();
    await handle("POST", "/api/goals", { name: "MY REAL GOAL", targetAmount: 5000 });
    await flush();
    return (await b.load()) as Snapshot;
  }

  const goalNames = (snap: Snapshot | null) =>
    ((snap!.store as { goal: { name: string }[] }).goal).map((g) => g.name);

  /** Every way a page could replace what's stored, each expected to be refused. */
  async function expectEveryChangeRefused(): Promise<void> {
    const attempts: [string, string, unknown][] = [
      ["POST", "/api/goals", { name: "Should not land" }],
      ["POST", "/api/demo/reset", undefined],
      ["POST", "/api/demo/load", { target: "current" }],
      ["POST", "/api/demo/start-own", undefined],
      ["POST", "/api/settings/import.json?mode=replace", { format: "ikid-export" }],
    ];
    // Damaged data: a replace restore is let through to put a backup in its
    // place (restore-over-damaged.test.ts), and this file isn't a backup:
    // refused as such, nothing written. Never let through for `newer`.
    const damaged = persistStatus().readOnly?.reason === "unreadable";
    for (const [method, url, body] of attempts) {
      const err = await handle(method, url, body).then(() => null, (e: unknown) => e);
      expect(err, `${method} ${url}`).toBeInstanceOf(DemoHttpError);
      expect((err as DemoHttpError).status).toBe(damaged && url.includes("mode=replace") ? 400 : 409);
    }
    await expect(handle("POST", "/api/settings/import.json?mode=merge", { format: "ikid-export" }))
      .rejects.toMatchObject({ status: 409 });
    await expect(reset()).rejects.toThrow(/nothing has been changed|hasn't touched it/);
    await expect(startEmpty()).rejects.toThrow(/nothing has been changed|hasn't touched it/);
    await flush();
  }

  it("migrates data from an older version forward, keeps it, and saves it in the new shape", async () => {
    const b = memoryBackend();
    await ownData(b);
    // This build is now "version N+1", with one migration step from N.
    setSnapshotSchema({
      version: SNAPSHOT_VERSION + 1,
      migrations: {
        [SNAPSHOT_VERSION]: (store) => ({
          ...store,
          goal: (store.goal as { name: string }[]).map((g) => ({ ...g, name: `${g.name} (migrated)` })),
        }),
      },
    });
    setPersistBackend(b);

    const names = ((await handle("GET", "/api/goals", undefined)) as { name: string }[]).map((g) => g.name);
    expect(names).toContain("MY REAL GOAL (migrated)");
    expect(persistStatus().readOnly).toBeNull();
    await flush();
    const saved = await b.load();
    expect(saved!.version).toBe(SNAPSHOT_VERSION + 1);
    expect(goalNames(saved)).toContain("MY REAL GOAL (migrated)");
  }, slow(30_000));

  it("leaves data from a newer version untouched, opens read-only and refuses every change", async () => {
    const b = memoryBackend();
    const before = await ownData(b);
    const newer = { ...before, version: SNAPSHOT_VERSION + 1 };
    await b.put(newer);
    const savesBefore = b.saves;

    setPersistBackend(b);
    await ready();
    expect(persistStatus().readOnly).toMatchObject({ reason: "newer" });
    expect(persistStatus().readOnly!.message).toMatch(/newer version of Ikid/);
    // Empty rather than generated: no sample data appears in its place.
    expect(((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total).toBe(0);
    await expectEveryChangeRefused();

    expect(b.saves).toBe(savesBefore);
    expect(await b.load()).toEqual(newer);

    const status = (await handle("GET", "/api/demo/status", undefined)) as {
      canLoadHere: boolean; browserStorage: { readOnly: { reason: string } | null };
    };
    expect(status.browserStorage.readOnly?.reason).toBe("newer");
    expect(status.canLoadHere).toBe(false);
  }, slow(30_000));

  it("writes nothing when the stored data can't be read, and a later good read picks it back up", async () => {
    const b = memoryBackend();
    const before = await ownData(b);
    let failing = true;
    let writes = 0;
    const flaky: PersistBackend = {
      load: async () => {
        if (failing) throw new Error("UnknownError: internal IndexedDB error");
        return b.load();
      },
      save: async (s, expected) => { writes++; return b.save(s, expected); },
      generation: async () => {
        if (failing) throw new Error("UnknownError: internal IndexedDB error");
        return b.generation();
      },
      clear: async () => { writes++; await b.clear(); },
      keepAside: async (r) => { writes++; await b.keepAside(r); },
      keptAside: () => b.keptAside(),
    };

    setPersistBackend(flaky);
    await ready();
    expect(persistStatus().readOnly).toMatchObject({ reason: "unreadable" });
    expect(persistStatus().readOnly!.detail).toContain("internal IndexedDB error");
    await expectEveryChangeRefused();
    expect(writes).toBe(0);
    expect(await b.load()).toEqual(before);

    // "Reload to try again" works once the storage does.
    failing = false;
    setPersistBackend(flaky);
    const names = ((await handle("GET", "/api/goals", undefined)) as { name: string }[]).map((g) => g.name);
    expect(names).toContain("MY REAL GOAL");
    expect(persistStatus().readOnly).toBeNull();
  }, slow(30_000));

  it("treats a migration that throws as unreadable and leaves the record as it was", async () => {
    const b = memoryBackend();
    const before = await ownData(b);
    setSnapshotSchema({
      version: SNAPSHOT_VERSION + 1,
      migrations: { [SNAPSHOT_VERSION]: () => { throw new Error("boom"); } },
    });
    const savesBefore = b.saves;
    setPersistBackend(b);
    await ready();
    expect(persistStatus().readOnly).toMatchObject({ reason: "unreadable" });
    await expectEveryChangeRefused();
    expect(b.saves).toBe(savesBefore);
    expect(await b.load()).toEqual(before);
  }, slow(30_000));

  it("a first visit saves nothing and reports firstRun", async () => {
    const b = memoryBackend();
    setPersistBackend(b);
    expect(await txnTotal()).toBe(0);
    expect(persistStatus().readOnly).toBeNull();
    expect(persistStatus().firstRun).toBe(true);
    // Even a change made before choosing isn't saved.
    await handle("POST", "/api/goals", { name: "Before choosing" });
    await flush();
    expect(await b.load()).toBeNull();
    expect(b.saves).toBe(0);
  }, slow(30_000));

  it("with the first-visit question switched off, still generates and saves the sample data", async () => {
    const b = memoryBackend();
    setAskOnFirstVisit(false);
    try {
      setPersistBackend(b);
      expect(await txnTotal()).toBeGreaterThan(500);
      expect(persistStatus()).toMatchObject({ readOnly: null, firstRun: false });
      await flush();
      expect((await b.load())?.version).toBe(SNAPSHOT_VERSION);

      setPersistBackend(b); // reload: the same data, not a regeneration
      expect(await txnTotal()).toBeGreaterThan(500);
      expect(persistStatus().lastSavedAt).not.toBeNull();
    } finally {
      setAskOnFirstVisit();
    }
  }, slow(30_000));
});

/**
 * Two tabs of the same browser share one stored record. Before generations,
 * whichever saved last won: a tab working on stale data — or two tabs saving
 * at the same moment — erased the other's changes without a word. Where there
 * was no BroadcastChannel, a stale tab wasn't even noticed.
 *
 * Only one store module exists in a test, so "the other tab" is a write to
 * the backend behind this page's back — exactly what another tab's save is,
 * from this tab's side: the same record, one generation further on.
 */
describe("two tabs", () => {
  type GoalRow = { id: number; name: string };
  const storedGoals = (snap: Snapshot | null) => ((snap!.store as { goal: GoalRow[] }).goal).map((g) => g.name);
  const shownGoals = async () => (await goals()).map((g) => g.name);

  /** This tab: an empty start plus one goal, saved. */
  async function thisTab(): Promise<Snapshot> {
    await startEmpty();
    await handle("POST", "/api/goals", { name: "FIRST" });
    await flush();
    return (await backend.load())!;
  }

  /** The other tab saves a goal on top of what's stored, the way its own save would. */
  async function otherTabSaves(name: string): Promise<Snapshot> {
    const now = (await backend.load())!;
    const store = structuredClone(now.store) as { goal: GoalRow[] };
    const id = now.nextId + 1;
    store.goal.push({ ...store.goal[0], id, name });
    const next = { ...now, nextId: id, generation: (now.generation ?? 0) + 1, store };
    const outcome = await backend.save(next, now.generation ?? 0);
    expect(outcome.ok).toBe(true);
    return next;
  }

  it("every save moves the generation on by one", async () => {
    const first = await thisTab();
    await handle("POST", "/api/goals", { name: "SECOND" });
    await flush();
    expect((await backend.load())!.generation).toBe(first.generation! + 1);
  }, slow(30_000));

  it("a stale tab picks up the other tab's save before changing anything — no BroadcastChannel needed", async () => {
    await thisTab();
    await otherTabSaves("FROM THE OTHER TAB");
    // No announcement: as in a browser without BroadcastChannel.

    await handle("POST", "/api/goals", { name: "FROM THIS TAB" });
    await flush();

    const stored = storedGoals(await backend.load());
    expect(stored).toEqual(expect.arrayContaining(["FIRST", "FROM THE OTHER TAB", "FROM THIS TAB"]));
    expect(await shownGoals()).toEqual(expect.arrayContaining(["FROM THE OTHER TAB", "FROM THIS TAB"]));
    // Two different goals, two different ids: this tab's id came after the other tab's.
    const rows = (await backend.load())!.store as { goal: GoalRow[] };
    expect(new Set(rows.goal.map((g) => g.id)).size).toBe(rows.goal.length);
    expect(persistStatus().otherTab).toMatchObject({ lostChange: false });
    expect(persistStatus().otherTab!.message).toMatch(/open in another tab.*latest data/);
  }, slow(30_000));

  it("two tabs saving at the same moment: the second save is refused, the tab reloads and says its change wasn't kept", async () => {
    await thisTab();
    // This tab's change is made and on its way to disk…
    await handle("POST", "/api/goals", { name: "MINE" });
    // …when the other tab's save lands first.
    const theirs = await otherTabSaves("THEIRS");
    const savesBefore = backend.saves;
    await flush();

    // Nothing written over the other tab's save.
    expect(backend.saves).toBe(savesBefore);
    expect(await backend.load()).toEqual(theirs);
    // This tab now shows what's stored, and says plainly what happened.
    expect(await shownGoals()).toEqual(expect.arrayContaining(["FIRST", "THEIRS"]));
    expect(await shownGoals()).not.toContain("MINE");
    expect(persistStatus().otherTab).toMatchObject({ lostChange: true });
    expect(persistStatus().otherTab!.message).toMatch(/couldn't be kept/);
    const status = (await handle("GET", "/api/demo/status", undefined)) as {
      browserStorage: { otherTab: { lostChange: boolean } | null };
    };
    expect(status.browserStorage.otherTab?.lostChange).toBe(true);

    // And it carries on from there: the next change is saved on top of theirs.
    await handle("POST", "/api/goals", { name: "AGAIN" });
    await flush();
    const after = await backend.load();
    expect(storedGoals(after)).toEqual(expect.arrayContaining(["FIRST", "THEIRS", "AGAIN"]));
    expect(after!.generation).toBe(theirs.generation! + 1);
  }, slow(30_000));

  it("an announced save from another tab shows up on the next read", async () => {
    await thisTab();
    await otherTabSaves("ANNOUNCED");
    noteOtherTabSaved();
    expect(await shownGoals()).toContain("ANNOUNCED");
  }, slow(30_000));

  it("a reset that lost the race to another tab is refused, and the other tab's save is kept", async () => {
    await thisTab();
    const theirs = await otherTabSaves("THEIRS");
    await expect(reset()).rejects.toThrow(/another tab/);
    expect(await backend.load()).toEqual(theirs);
    expect(await shownGoals()).toContain("THEIRS");
  }, slow(30_000));

  it("another tab running a newer build: this tab goes read-only instead of writing over it", async () => {
    await thisTab();
    const now = (await backend.load())!;
    const newer = { ...now, version: SNAPSHOT_VERSION + 1, generation: now.generation! + 1 };
    await backend.put(newer);
    const savesBefore = backend.saves;

    const err = await handle("POST", "/api/goals", { name: "Should not land" }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(DemoHttpError);
    expect((err as DemoHttpError).status).toBe(409);
    await flush();
    expect(persistStatus().readOnly).toMatchObject({ reason: "newer" });
    expect(backend.saves).toBe(savesBefore);
    expect(await backend.load()).toEqual(newer);
  }, slow(30_000));

  it("a snapshot saved before generations existed loads as generation 0 and is saved as 1", async () => {
    const saved = await thisTab();
    const legacy: Snapshot = { ...saved };
    delete legacy.generation;
    await backend.put(legacy);
    expect(await backend.generation()).toBe(0);

    reload();
    expect(await shownGoals()).toContain("FIRST");
    expect(persistStatus().otherTab).toBeNull();
    await handle("POST", "/api/goals", { name: "AFTER" });
    await flush();
    const after = await backend.load();
    expect(after!.generation).toBe(1);
    expect(storedGoals(after)).toEqual(expect.arrayContaining(["FIRST", "AFTER"]));
  }, slow(30_000));

  it("the memory backend's save is a compare-and-set, like the IndexedDB one", async () => {
    const b = memoryBackend();
    const snap = (generation?: number): Snapshot => ({ version: SNAPSHOT_VERSION, savedAt: "x", nextId: 1, generation, store: {} });
    expect(await b.generation()).toBeNull();
    expect(await b.save(snap(1), 0)).toEqual({ ok: false, storedGeneration: null });
    expect(await b.save(snap(1), null)).toEqual({ ok: true });
    expect(await b.save(snap(2), null)).toEqual({ ok: false, storedGeneration: 1 });
    expect(await b.save(snap(2), 1)).toEqual({ ok: true });
    expect(await b.generation()).toBe(2);
    await b.put(snap(undefined));
    expect(await b.generation()).toBe(0);
    expect(b.saves).toBe(2);
  });
});

describe("classifySnapshot", () => {
  const good = { version: 1, savedAt: "2026-01-01T00:00:00.000Z", nextId: 3, store: { goal: [] } };
  const schema = (version: number, migrations = {}) => ({ version, migrations });

  it("tells absent, current, older, newer and malformed apart", () => {
    expect(classifySnapshot(null, schema(1)).kind).toBe("absent");
    expect(classifySnapshot(undefined, schema(1)).kind).toBe("absent");
    expect(classifySnapshot(good, schema(1))).toMatchObject({ kind: "ok", snapshot: { version: 1, nextId: 3 } });
    expect(classifySnapshot(good, schema(1))).not.toHaveProperty("migratedFrom");
    expect(classifySnapshot({ ...good, version: 2 }, schema(1))).toEqual({ kind: "newer", version: 2 });
    for (const bad of [
      "a string", [], { ...good, version: "1" }, { ...good, version: 1.5 }, { ...good, store: null },
      { ...good, nextId: undefined }, { ...good, store: { goal: "not rows" } },
    ]) {
      expect(classifySnapshot(bad, schema(1)).kind, JSON.stringify(bad)).toBe("unreadable");
    }
  });

  it("runs each step in order from the stored version to the current one", () => {
    const seen: number[] = [];
    const step = (v: number) => (s: Record<string, unknown>) => { seen.push(v); return { ...s, [`v${v + 1}`]: [] }; };
    const r = classifySnapshot(good, schema(3, { 1: step(1), 2: step(2) }));
    expect(seen).toEqual([1, 2]);
    expect(r).toMatchObject({ kind: "ok", migratedFrom: 1, snapshot: { version: 3, store: { goal: [], v2: [], v3: [] } } });
  });

  it("reads a missing generation as 0 and keeps one that's there", () => {
    expect(classifySnapshot(good, schema(1))).toMatchObject({ kind: "ok", snapshot: { generation: 0 } });
    expect(classifySnapshot({ ...good, generation: 7 }, schema(1))).toMatchObject({ kind: "ok", snapshot: { generation: 7 } });
    expect(classifySnapshot({ ...good, generation: "7" }, schema(1))).toMatchObject({ kind: "ok", snapshot: { generation: 0 } });
  });

  it("is unreadable when a step is missing", () => {
    expect(classifySnapshot(good, schema(3, { 1: (s: Record<string, unknown>) => s })).kind).toBe("unreadable");
  });
});
