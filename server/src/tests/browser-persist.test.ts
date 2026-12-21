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
import {
  DemoHttpError, flush, handle, memoryBackend, persistStatus, ready, reset, setPersistBackend,
  setSnapshotSchema, SNAPSHOT_VERSION, startEmpty,
} from "../../../client/src/demo/index.js";
import { classifySnapshot, type PersistBackend, type Snapshot } from "../../../client/src/demo/persist.js";

type Goal = { id: number; name: string; deadline: string | null };
const goals = () => handle("GET", "/api/goals", undefined) as Promise<Goal[]>;
const txnTotal = async () =>
  ((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total;

let backend: ReturnType<typeof memoryBackend>;
const reload = () => setPersistBackend(backend);

beforeEach(() => {
  backend = memoryBackend();
  setPersistBackend(backend);
});

describe("browser persistence", () => {
  it("saves the generated world on first visit, so the second opens on the same data", async () => {
    await ready();
    await flush();
    const saved = await backend.load();
    expect(saved?.version).toBe(SNAPSHOT_VERSION);
    const before = await txnTotal();

    reload();
    expect(await txnTotal()).toBe(before);
    expect(persistStatus()).toMatchObject({ enabled: true, error: null });
    expect(persistStatus().lastSavedAt).not.toBeNull();
  }, 30_000);

  it("keeps a change across a reload, with dates still dates", async () => {
    await ready();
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
  }, 30_000);

  it("keeps ids unique after a reload", async () => {
    await ready();
    const a = (await handle("POST", "/api/goals", { name: "A" })) as Goal;
    await flush();
    reload();
    const b = (await handle("POST", "/api/goals", { name: "B" })) as Goal;
    expect(b.id).toBeGreaterThan(a.id);
  }, 30_000);

  it("collapses a burst of changes into one write", async () => {
    await ready();
    await flush();
    const savesBefore = backend.saves;
    await Promise.all([
      handle("POST", "/api/goals", { name: "One" }),
      handle("POST", "/api/goals", { name: "Two" }),
      handle("POST", "/api/goals", { name: "Three" }),
    ]);
    await flush();
    expect(backend.saves - savesBefore).toBe(1);
  }, 30_000);

  it("doesn't write on reads", async () => {
    await ready();
    await flush();
    const savesBefore = backend.saves;
    await goals();
    await txnTotal();
    await flush();
    expect(backend.saves).toBe(savesBefore);
  }, 30_000);

  it("reset replaces the saved data too, not just the in-memory copy", async () => {
    await ready();
    await handle("POST", "/api/goals", { name: "Gone after reset" });
    await flush();
    await reset();

    reload();
    expect((await goals()).some((g) => g.name === "Gone after reset")).toBe(false);
  }, 30_000);

  it("keeps working, and says so, when the browser refuses to save", async () => {
    const failing: PersistBackend = {
      load: async () => null,
      save: async () => {
        throw new Error("QuotaExceededError");
      },
      clear: async () => {},
    };
    setPersistBackend(failing);
    await ready();
    await handle("POST", "/api/goals", { name: "Still works" });
    await flush();
    expect((await goals()).some((g) => g.name === "Still works")).toBe(true);
    expect(persistStatus().error).toContain("Quota");

    const status = (await handle("GET", "/api/demo/status", undefined)) as {
      browserStorage: { error: string | null };
    };
    expect(status.browserStorage.error).toContain("Quota");
  }, 30_000);

  it("reports persistence as off where there's no storage", async () => {
    setPersistBackend(null);
    await ready();
    expect(persistStatus().enabled).toBe(false);
  }, 30_000);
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
  }, 30_000);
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
    return (await b.load())!;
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
    for (const [method, url, body] of attempts) {
      const err = await handle(method, url, body).then(() => null, (e: unknown) => e);
      expect(err, `${method} ${url}`).toBeInstanceOf(DemoHttpError);
      expect((err as DemoHttpError).status).toBe(409);
    }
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
  }, 30_000);

  it("leaves data from a newer version untouched, opens read-only and refuses every change", async () => {
    const b = memoryBackend();
    const before = await ownData(b);
    const newer = { ...before, version: SNAPSHOT_VERSION + 1 };
    await b.save(newer);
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
  }, 30_000);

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
      save: async (s) => { writes++; await b.save(s); },
      clear: async () => { writes++; await b.clear(); },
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
  }, 30_000);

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
  }, 30_000);

  it("still generates the sample data when nothing is stored at all", async () => {
    const b = memoryBackend();
    setPersistBackend(b);
    expect(await txnTotal()).toBeGreaterThan(500);
    expect(persistStatus().readOnly).toBeNull();
    await flush();
    expect((await b.load())?.version).toBe(SNAPSHOT_VERSION);
  }, 30_000);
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

  it("is unreadable when a step is missing", () => {
    expect(classifySnapshot(good, schema(3, { 1: (s: Record<string, unknown>) => s })).kind).toBe("unreadable");
  });
});
