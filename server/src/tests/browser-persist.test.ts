/**
 * The browser build keeps its data across reloads.
 *
 * A "reload" here is `setPersistBackend(sameBackend)`: it drops the in-memory
 * store's cached startup, so the next request starts the way a fresh page
 * would — from whatever the backend holds. The memory backend structured-
 * clones on save and load exactly like IndexedDB, so a test can't pass by the
 * live store and the "saved" one sharing references.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  flush, handle, memoryBackend, persistStatus, ready, reset, setPersistBackend, SNAPSHOT_VERSION,
} from "../../../client/src/demo/index.js";
import type { PersistBackend } from "../../../client/src/demo/persist.js";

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

  it("ignores a snapshot from an incompatible version instead of loading it", async () => {
    await backend.save({
      version: SNAPSHOT_VERSION + 1,
      savedAt: new Date().toISOString(),
      nextId: 1,
      store: { transaction: [] },
    });
    reload();
    expect(await txnTotal()).toBeGreaterThan(500);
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
