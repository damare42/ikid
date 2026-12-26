/**
 * App lock in the browser store: what's stored is locked (encryptedBackend in
 * persist.ts), and the page is `locked` until the phrase or the recovery code
 * opens it.
 *
 * The risk this guards against above all (phase3-spec §5.1): a locked record
 * read as "no data" and written over. So a locked page is never a first run,
 * never generates sample data and never writes; a damaged one is read-only;
 * and a build from before the lock sees "newer".
 *
 * A "reload" is `setPersistBackend(sameBackend)`, as in browser-persist: a
 * fresh page, holding no key.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import {
  DemoHttpError, flush, handle, lockNow, lockState, memoryBackend, persistStatus, readOnlyState, reset,
  setPersistBackend, SNAPSHOT_VERSION, startEmpty, unlock,
} from "../../../client/src/demo/index.js";
import {
  classifySnapshot, CURRENT_SCHEMA, encryptedBackend, LockedSaveError, type PersistBackend, type Snapshot,
  type StoredRecord,
} from "../../../client/src/demo/persist.js";
import { db, LockedError, setAskOnFirstVisit } from "../../../client/src/demo/store.js";
import {
  createLock, isLockedEnvelope, LOCKED_RECORD_VERSION, seal, setIterationsForTests, unlock as unlockEnvelope,
  type LockedEnvelope, type LockKey,
} from "../services/lockCore.js";

const PHRASE = "our kitchen table";

type Goal = { id: number; name: string };
const goals = () => handle("GET", "/api/goals", undefined) as Promise<Goal[]>;
const goalNames = async () => (await goals()).map((g) => g.name);
const addGoal = (name: string) => handle("POST", "/api/goals", { name, targetAmount: 100 });
type Status = { browserStorage: { firstRun: boolean; lock: string; readOnly: unknown }; canLoadHere: boolean };
const status = () => handle("GET", "/api/demo/status", undefined) as Promise<Status>;

let backend: ReturnType<typeof memoryBackend>;
const reload = () => setPersistBackend(backend);
const stored = async () => (await backend.load()) as unknown as StoredRecord | null;

/** The goal names inside a stored envelope, opened with the phrase. */
async function namesInEnvelope(raw: unknown, phrase = PHRASE): Promise<string[]> {
  const out = await unlockEnvelope<Snapshot<{ goal: Goal[] }>>(raw, { phrase });
  if (!out.ok) throw new Error(`couldn't open: ${out.reason}`);
  return out.payload.store.goal.map((g) => g.name);
}

/**
 * Someone's own data with one goal, saved, then locked: the same snapshot
 * sealed one generation on and saved over the plain one through the
 * compare-and-set. Leaves a fresh, locked page.
 */
async function lockedOwnData(phrase = PHRASE): Promise<{ key: LockKey; recoveryCode: string; envelope: LockedEnvelope }> {
  setPersistBackend(backend);
  await startEmpty();
  await addGoal("MY REAL GOAL");
  await flush();
  const plain = (await backend.load())!;
  const { key, recoveryCode } = await createLock(phrase);
  const generation = (plain.generation ?? 0) + 1;
  const envelope = await seal(key, { ...plain, generation }, generation);
  expect(await backend.save(envelope, plain.generation ?? 0)).toEqual({ ok: true });
  reload();
  return { key, recoveryCode, envelope };
}

/** What another tab would store with the same key: what's there, plus a goal. */
async function otherTabSaves(key: LockKey, goal: string): Promise<void> {
  const out = await unlockEnvelope<Snapshot<{ goal: Goal[] }>>(await stored(), { phrase: PHRASE });
  if (!out.ok) throw new Error("other tab couldn't open it");
  const snap = out.payload;
  const generation = (snap.generation ?? 0) + 1;
  snap.store.goal.push({ id: 99_999, name: goal });
  await backend.put(await seal(key, { ...snap, generation }, generation));
}

const status409or423 = async (p: Promise<unknown>, code: number) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(DemoHttpError);
  expect((e as DemoHttpError).status).toBe(code);
};

beforeEach(() => {
  setIterationsForTests(2_000);
  backend = memoryBackend();
  setPersistBackend(backend);
});
afterEach(() => {
  setIterationsForTests(null);
  setAskOnFirstVisit();
});

describe("a locked page", () => {
  it("is never a first run, shows nothing, refuses every read and change, and writes nothing", async () => {
    const { envelope } = await lockedOwnData();
    const savesBefore = backend.saves;

    const s = await status();
    expect(s.browserStorage.firstRun).toBe(false);
    expect(s.browserStorage.lock).toBe("locked");
    expect(s.browserStorage.readOnly).toBeNull();
    expect(s.canLoadHere).toBe(false);
    expect(lockState()).toBe("locked");
    expect(db().goal).toHaveLength(0);

    await status409or423(goals(), 423);
    await status409or423(addGoal("over the top"), 423);
    await status409or423(handle("POST", "/api/demo/load", undefined), 423);
    await status409or423(handle("POST", "/api/demo/start-own", undefined), 423);
    await expect(startEmpty()).rejects.toBeInstanceOf(LockedError);
    await expect(reset()).rejects.toBeInstanceOf(LockedError);
    await flush();

    expect(backend.saves).toBe(savesBefore);
    expect(await stored()).toEqual(envelope);
  }, slow(30_000));

  it("never generates sample data over a locked record, even where a first visit would", async () => {
    const { envelope } = await lockedOwnData();
    setAskOnFirstVisit(false);
    setPersistBackend(backend);
    expect((await status()).browserStorage.lock).toBe("locked");
    await flush();
    expect(await stored()).toEqual(envelope);
    expect(db().transaction).toHaveLength(0);
  }, slow(30_000));

  it("a wrong phrase leaves it locked; the right one opens it on the same data", async () => {
    await lockedOwnData();
    expect(await unlock({ phrase: "our kitchen tables" })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(lockState()).toBe("locked");
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
    expect(lockState()).toBe("unlocked");
    expect(await goalNames()).toContain("MY REAL GOAL");
    expect((await status()).browserStorage.lock).toBe("unlocked");
  }, slow(30_000));

  it("the recovery code opens it too", async () => {
    const { recoveryCode } = await lockedOwnData();
    expect(await unlock({ recoveryCode: recoveryCode.toLowerCase() })).toEqual({ ok: true });
    expect(await goalNames()).toContain("MY REAL GOAL");
  }, slow(30_000));

  it("once unlocked, a change is saved locked — never as plaintext", async () => {
    await lockedOwnData();
    await unlock({ phrase: PHRASE });
    await addGoal("Saved locked");
    await flush();
    const raw = await stored();
    expect(isLockedEnvelope(raw)).toBe(true);
    expect(JSON.stringify(raw)).not.toContain("Saved locked");
    expect(await namesInEnvelope(raw)).toEqual(["MY REAL GOAL", "Saved locked"]);
  }, slow(30_000));

  it("brings an older snapshot inside the envelope forward, and saves it locked", async () => {
    setPersistBackend(backend);
    await startEmpty();
    await flush();
    const plain = (await backend.load())!;
    const { key } = await createLock(PHRASE);
    // A version-2 store: its built-in rules carry the old priority.
    const generation = (plain.generation ?? 0) + 1;
    const old = { ...plain, version: 2, generation };
    await backend.put(await seal(key, old, generation));
    reload();
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
    await flush();
    const raw = await stored();
    expect(isLockedEnvelope(raw)).toBe(true);
    const out = await unlockEnvelope<Snapshot>(raw, { phrase: PHRASE });
    expect(out.ok && out.payload.version).toBe(SNAPSHOT_VERSION);
  }, slow(30_000));
});

describe("Lock now", () => {
  it("saves the last change locked first, then holds nothing", async () => {
    await lockedOwnData();
    await unlock({ phrase: PHRASE });
    // Not flushed: still waiting on the save delay when the lock comes.
    await addGoal("Made just before locking");
    expect(await lockNow()).toEqual({ ok: true });

    expect(lockState()).toBe("locked");
    expect(db().goal).toHaveLength(0);
    await status409or423(goals(), 423);
    expect(await namesInEnvelope(await stored())).toContain("Made just before locking");

    // And a fresh page opens on it.
    reload();
    await unlock({ phrase: PHRASE });
    expect(await goalNames()).toContain("Made just before locking");
  }, slow(30_000));

  /** The memory backend, with saves that fail while `fail.on`. */
  function flakyBackend(inner: ReturnType<typeof memoryBackend>, fail: { on: boolean }): PersistBackend {
    return {
      load: () => inner.load(),
      save: async (r, g) => {
        if (fail.on) throw new Error("QuotaExceededError");
        return inner.save(r, g);
      },
      generation: () => inner.generation(),
      clear: () => inner.clear(),
      keepAside: (r) => inner.keepAside(r),
      keptAside: () => inner.keptAside(),
    };
  }

  it("locks even when the last change couldn't be saved, keeping it locked to save later", async () => {
    const fail = { on: false };
    const inner = memoryBackend();
    backend = inner;
    await lockedOwnData();
    setPersistBackend(flakyBackend(inner, fail));
    await unlock({ phrase: PHRASE });
    fail.on = true;
    await addGoal("Not saved yet");
    expect(await lockNow()).toEqual({ ok: true, pendingSave: true });
    expect(lockState()).toBe("locked");
    expect(db().goal).toHaveLength(0);
    expect(await namesInEnvelope(await stored())).not.toContain("Not saved yet");

    // Storage works again: the next flush saves the kept change, still locked.
    fail.on = false;
    await flush();
    const raw = await stored();
    expect(JSON.stringify(raw)).not.toContain("Not saved yet");
    expect(await namesInEnvelope(raw)).toContain("Not saved yet");
    expect(persistStatus().error).toBeNull();
  }, slow(30_000));

  it("a kept change still unsaved at unlock is held again, then saved", async () => {
    const fail = { on: false };
    const inner = memoryBackend();
    backend = inner;
    await lockedOwnData();
    setPersistBackend(flakyBackend(inner, fail));
    await unlock({ phrase: PHRASE });
    fail.on = true;
    await addGoal("Kept through the lock");
    await lockNow();
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
    expect(await goalNames()).toContain("Kept through the lock");
    fail.on = false;
    await flush();
    expect(await namesInEnvelope(await stored())).toContain("Kept through the lock");
  }, slow(30_000));

  it("a kept change another tab saved over is reported on the lock screen, not written", async () => {
    const fail = { on: false };
    const inner = memoryBackend();
    backend = inner;
    const { key } = await lockedOwnData();
    setPersistBackend(flakyBackend(inner, fail));
    await unlock({ phrase: PHRASE });
    fail.on = true;
    await addGoal("Lost to the other tab");
    await lockNow();
    fail.on = false;
    await otherTabSaves(key, "From the other tab");
    await flush();
    expect(await namesInEnvelope(await stored())).toEqual(["MY REAL GOAL", "From the other tab"]);
    expect(persistStatus().otherTab?.lostChange).toBe(true);
    expect((await status() as unknown as { browserStorage: { otherTab: { lostChange: boolean } } })
      .browserStorage.otherTab.lostChange).toBe(true);
  }, slow(30_000));

  it("does nothing with App lock off", async () => {
    await startEmpty();
    expect(await lockNow()).toEqual({ ok: false, reason: "off" });
    expect(lockState()).toBe("off");
  }, slow(30_000));
});

describe("the save path never writes without a key", () => {
  it("an envelope at the same generation is never overwritten by a plaintext save", async () => {
    setPersistBackend(backend);
    await startEmpty();
    await addGoal("MY REAL GOAL");
    await flush();
    const plain = (await backend.load())!;
    const g = plain.generation!;
    const { key } = await createLock(PHRASE);
    // Sealed at the generation it would replace: refused, so the stale
    // plain tab's next save can't land on a locked record.
    const same = await seal(key, plain, g);
    expect(await backend.save(same, g)).toEqual({ ok: false, storedGeneration: g });
    expect(isLockedEnvelope(await stored())).toBe(false);
    // Nor can a plain record replace one at its own generation, nor go back.
    expect((await backend.save({ ...plain, generation: g }, g)).ok).toBe(false);
    expect((await backend.save({ ...plain, generation: g - 1 }, g)).ok).toBe(false);
    // One on, it lands; then a stale tab's plain save at the old generation is refused.
    const next = await seal(key, { ...plain, generation: g + 1 }, g + 1);
    expect(await backend.save(next, g)).toEqual({ ok: true });
    expect((await backend.save({ ...plain, generation: g + 1 }, g)).ok).toBe(false);
    expect(await stored()).toEqual(next);
  }, slow(30_000));

  it("refuses a plain save over a locked record", async () => {
    const { envelope } = await lockedOwnData();
    const wrapped = encryptedBackend(backend);
    await wrapped.load();
    expect(wrapped.lockState()).toBe("locked");
    const plain: Snapshot = { version: SNAPSHOT_VERSION, savedAt: "", nextId: 1, generation: envelope.generation + 1, store: {} };
    await expect(wrapped.save(plain, envelope.generation)).rejects.toBeInstanceOf(LockedSaveError);
    expect(await stored()).toEqual(envelope);
  }, slow(30_000));
});

describe("records this page can't use", () => {
  it("a build from before the lock sees the envelope as newer, and leaves it alone", async () => {
    const { envelope } = await lockedOwnData();
    expect(LOCKED_RECORD_VERSION).toBeGreaterThan(SNAPSHOT_VERSION);
    // classifySnapshot is the pre-lock classifier, unchanged: it knows nothing of envelopes.
    expect(classifySnapshot(envelope)).toEqual({ kind: "newer", version: LOCKED_RECORD_VERSION });
    // Nor would a build many snapshot versions on, were it to forget the envelope.
    expect(classifySnapshot(envelope, { ...CURRENT_SCHEMA, version: 999 }).kind).toBe("newer");
  }, slow(30_000));

  it("damaged locked data: the phrase is right, so it goes read-only and is never written over", async () => {
    const { envelope } = await lockedOwnData();
    const bytes = Uint8Array.from(atob(envelope.ciphertext), (c) => c.charCodeAt(0));
    bytes[3] ^= 1;
    const damaged = { ...envelope, ciphertext: btoa(String.fromCharCode(...bytes)) };
    await backend.put(damaged);
    reload();
    const savesBefore = backend.saves;

    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "damaged" });
    expect(lockState()).not.toBe("unlocked");
    expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
    expect(readOnlyState()!.message).toContain("Your unlock phrase or recovery code is right, but the saved data is damaged");
    expect((await status()).browserStorage.firstRun).toBe(false);
    await status409or423(addGoal("over the top"), 409);
    await status409or423(handle("POST", "/api/demo/start-own", undefined), 409);
    await flush();
    expect(backend.saves).toBe(savesBefore);
    expect(await stored()).toEqual(damaged);
  }, slow(30_000));

  it("a malformed envelope is read-only straight away, without asking for a phrase", async () => {
    const { envelope } = await lockedOwnData();
    const { ciphertext: _gone, ...broken } = envelope;
    void _gone;
    await backend.put(broken as LockedEnvelope);
    reload();
    const s = await status();
    expect(s.browserStorage.lock).toBe("off");
    expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "notLocked" });
    await flush();
    expect(await stored()).toEqual(broken);
  }, slow(30_000));

  it("an envelope from a newer layout is read-only as newer, before asking for a phrase", async () => {
    const { envelope } = await lockedOwnData();
    const newer = { ...envelope, envVersion: envelope.envVersion + 1 };
    await backend.put(newer);
    reload();
    await status();
    expect(readOnlyState()).toMatchObject({ reason: "newer" });
    expect(lockState()).toBe("off");
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "notLocked" });
    await status409or423(addGoal("over the top"), 409);
    await flush();
    expect(await stored()).toEqual(newer);
  }, slow(30_000));
});

describe("unlocking after another tab changed what's stored", () => {
  it("lock turned off elsewhere: a wrong phrase isn't 'damaged'; the page shows the data", async () => {
    await lockedOwnData();
    expect((await status()).browserStorage.lock).toBe("locked");
    const generation = (await backend.generation())! + 1;
    await backend.put({ version: SNAPSHOT_VERSION, savedAt: "", nextId: 5, generation, store: { goal: [{ id: 1, name: "Plain again" }] } });
    expect(await unlock({ phrase: "not the phrase at all" })).toEqual({ ok: false, reason: "changed" });
    expect(readOnlyState()).toBeNull();
    expect(lockState()).toBe("off");
    expect(await goalNames()).toEqual(["Plain again"]);
  }, slow(30_000));

  it("storage cleared elsewhere: not 'damaged', and nothing is written", async () => {
    await lockedOwnData();
    expect((await status()).browserStorage.lock).toBe("locked");
    await backend.clear();
    expect(await unlock({ phrase: "wrong wrong wrong" })).toEqual({ ok: false, reason: "changed" });
    expect(readOnlyState()).toBeNull();
    expect(lockState()).toBe("off");
    expect((await status()).browserStorage.firstRun).toBe(true);
    expect(await stored()).toBeNull();
  }, slow(30_000));

  it("turned off between the unlock and the load: 'changed', not 'damaged'", async () => {
    await lockedOwnData();
    const inner = backend;
    let loads = 0;
    const racing: PersistBackend = {
      load: async () => {
        // The first read is the unlock's; before the next, another tab turns the lock off.
        if (++loads === 2) {
          const generation = (await inner.generation())! + 1;
          await inner.put({ version: SNAPSHOT_VERSION, savedAt: "", nextId: 5, generation, store: { goal: [] } });
        }
        return inner.load();
      },
      save: (r, g) => inner.save(r, g),
      generation: () => inner.generation(),
      clear: () => inner.clear(),
      keepAside: (r) => inner.keepAside(r),
      keptAside: () => inner.keptAside(),
    };
    setPersistBackend(racing);
    await status();
    loads = 0;
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "changed" });
    expect(readOnlyState()).toBeNull();
    expect(lockState()).toBe("off");
  }, slow(30_000));
});

describe("a whole store, locked", () => {
  it("the fully generated sample store seals and opens back exactly", async () => {
    await reset();
    await flush();
    const plain = (await backend.load())!;
    expect((plain.store as { transaction: unknown[] }).transaction.length).toBeGreaterThan(100);
    const { key } = await createLock(PHRASE);
    const env = await seal(key, plain, (plain.generation ?? 0) + 1);
    const out = await unlockEnvelope<Snapshot>(env, { phrase: PHRASE });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.payload).toEqual(plain);
  }, slow(60_000));
});

describe("two tabs, locked", () => {
  it("a change waiting here when another tab locks afresh is reported on the lock screen", async () => {
    await lockedOwnData();
    await unlock({ phrase: PHRASE });
    await addGoal("Waiting to be saved");
    const generation = (await backend.generation())! + 1;
    const fresh = await createLock("a different phrase");
    await backend.put(await seal(fresh.key, { version: SNAPSHOT_VERSION, savedAt: "", nextId: 1, generation, store: { goal: [] } }, generation));
    await flush();
    expect(lockState()).toBe("locked");
    expect(persistStatus().otherTab).toMatchObject({ lostChange: true });
    const s = (await status()) as unknown as { browserStorage: { otherTab: { lostChange: boolean; message: string } } };
    expect(s.browserStorage.otherTab.lostChange).toBe(true);
    expect(s.browserStorage.otherTab.message).toContain("couldn't be kept");
    // And it survives the unlock, for the screen after it.
    await unlock({ phrase: "a different phrase" });
    expect(persistStatus().otherTab?.lostChange).toBe(true);
  }, slow(30_000));

  it("a stale unlocked tab picks up another tab's locked save before changing anything", async () => {
    const { key } = await lockedOwnData();
    await unlock({ phrase: PHRASE });
    await otherTabSaves(key, "From the other tab");
    await addGoal("From this tab");
    await flush();
    const names = await namesInEnvelope(await stored());
    expect(names).toEqual(expect.arrayContaining(["MY REAL GOAL", "From the other tab", "From this tab"]));
  }, slow(30_000));

  it("saving at the same moment as another tab: the generation check refuses this tab's save", async () => {
    const { key } = await lockedOwnData();
    await unlock({ phrase: PHRASE });
    await addGoal("From this tab");
    // The other tab saves while this tab's save is still waiting.
    await otherTabSaves(key, "From the other tab");
    const otherGeneration = (await backend.generation())!;
    await flush();
    expect(persistStatus().otherTab?.lostChange).toBe(true);
    expect(await backend.generation()).toBe(otherGeneration);
    expect(await namesInEnvelope(await stored())).toEqual(["MY REAL GOAL", "From the other tab"]);
    expect(await goalNames()).toContain("From the other tab");
    expect(lockState()).toBe("unlocked");
  }, slow(30_000));

  it("locked afresh in another tab (a new key): this tab asks again instead of calling it damaged", async () => {
    await lockedOwnData();
    await unlock({ phrase: PHRASE });
    const generation = (await backend.generation())! + 1;
    const fresh = await createLock("a different phrase");
    await backend.put(await seal(fresh.key, { version: SNAPSHOT_VERSION, savedAt: "", nextId: 1, generation, store: { goal: [] } }, generation));
    const savesBefore = backend.saves;

    await status409or423(addGoal("From this tab"), 423);
    expect(lockState()).toBe("locked");
    expect(readOnlyState()).toBeNull();
    expect(backend.saves).toBe(savesBefore);
    expect(await unlock({ phrase: "a different phrase" })).toEqual({ ok: true });
  }, slow(30_000));

  it("turned off in another tab: this tab follows and drops its key", async () => {
    await lockedOwnData();
    await unlock({ phrase: PHRASE });
    const generation = (await backend.generation())! + 1;
    const plain: Snapshot = { version: SNAPSHOT_VERSION, savedAt: "", nextId: 1, generation, store: { goal: [] } };
    await backend.put(plain);
    await addGoal("After it was turned off");
    await flush();
    expect(lockState()).toBe("off");
    const raw = await stored();
    expect(isLockedEnvelope(raw)).toBe(false);
  }, slow(30_000));
});
