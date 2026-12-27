/**
 * Turning App lock on and off, and changing the phrase (phase3-spec §7 item
 * 3): each is the verified migration of §5.4 — sealed and checked in memory,
 * one compare-and-set, read back and checked, and the previous record put
 * back from memory if anything fails.
 *
 * The lock turns on only once the recovery code is confirmed (§3 J1):
 * `prepareLock` writes nothing; `confirmLock(last four)` does it.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import {
  cancelPreparedLock, changeLockPhrase, confirmLock, disableLock, flush, handle, lockState, memoryBackend,
  persistStatus, prepareLock, readOnlyState, setPersistBackend, startEmpty, unlock,
} from "../../../client/src/demo/index.js";
import { type PersistBackend, type Snapshot, type StoredRecord } from "../../../client/src/demo/persist.js";
import { setAskOnFirstVisit } from "../../../client/src/demo/store.js";
import {
  createLock, isLockedEnvelope, seal, setIterationsForTests, unlock as unlockEnvelope, type LockedEnvelope,
} from "../services/lockCore.js";

const PHRASE = "our kitchen table";
const NEW_PHRASE = "the garden gate at dusk";

type Goal = { id: number; name: string };
const goalNames = async () => ((await handle("GET", "/api/goals", undefined)) as Goal[]).map((g) => g.name);
const addGoal = (name: string) => handle("POST", "/api/goals", { name, targetAmount: 100 });

let inner: ReturnType<typeof memoryBackend>;
const stored = async () => (await inner.load()) as unknown as StoredRecord | null;
const lastFour = (code: string) => code.slice(-4);

/**
 * The memory backend with a hook in front of every save. `onSave` may throw
 * (a failed write), return a record to write instead (a write that lands
 * wrong), or do something else first (another tab).
 */
function hookedBackend(onSave: (r: StoredRecord, g: number | null) => Promise<StoredRecord | void> | StoredRecord | void): PersistBackend {
  return {
    load: () => inner.load(),
    save: async (r, g) => inner.save((await onSave(r, g)) ?? r, g),
    generation: () => inner.generation(),
    clear: () => inner.clear(),
    keepAside: (r) => inner.keepAside(r),
    keptAside: () => inner.keptAside(),
  };
}

/** Someone's own data with two goals, saved plain. */
async function ownData(): Promise<Snapshot> {
  await startEmpty();
  await addGoal("MY REAL GOAL");
  await addGoal("Second goal");
  await flush();
  return (await inner.load())!;
}

async function turnOn(phrase = PHRASE): Promise<string> {
  const prep = await prepareLock(phrase);
  if (!prep.ok) throw new Error(`prepare: ${prep.reason}`);
  const out = await confirmLock(lastFour(prep.recoveryCode));
  if (!out.ok) throw new Error(`confirm: ${out.reason}`);
  return prep.recoveryCode;
}

async function opened(raw: unknown, secret: { phrase: string } | { recoveryCode: string }): Promise<Snapshot> {
  const out = await unlockEnvelope<Snapshot>(raw, secret);
  if (!out.ok) throw new Error(`couldn't open: ${out.reason}`);
  return out.payload;
}

const flipped = (env: LockedEnvelope): LockedEnvelope => {
  const bytes = Uint8Array.from(atob(env.ciphertext), (c) => c.charCodeAt(0));
  bytes[0] ^= 1;
  return { ...env, ciphertext: btoa(String.fromCharCode(...bytes)) };
};

beforeEach(() => {
  setIterationsForTests(2_000);
  inner = memoryBackend();
  setPersistBackend(inner);
});
afterEach(() => {
  setIterationsForTests(null);
  setAskOnFirstVisit();
});

describe("turning App lock on", () => {
  it("plaintext → locked → plaintext gives back exactly the same data", async () => {
    const before = await ownData();
    const recoveryCode = await turnOn();

    const raw = await stored();
    expect(isLockedEnvelope(raw)).toBe(true);
    expect(JSON.stringify(raw)).not.toContain("MY REAL GOAL");
    expect((raw as LockedEnvelope).generation).toBe(before.generation! + 1);
    expect((await opened(raw, { phrase: PHRASE })).store).toEqual(before.store);
    expect((await opened(raw, { recoveryCode })).store).toEqual(before.store);
    expect(lockState()).toBe("unlocked");
    expect(await goalNames()).toEqual(["MY REAL GOAL", "Second goal"]);

    expect(await disableLock({ phrase: PHRASE })).toEqual({ ok: true });
    const back = (await inner.load())!;
    expect(isLockedEnvelope(back)).toBe(false);
    expect(back.store).toEqual(before.store);
    expect(back.nextId).toBe(before.nextId);
    expect(back.generation).toBe(before.generation! + 2);
    expect(lockState()).toBe("off");
  }, slow(30_000));

  it("writes nothing until the end of the recovery code is typed back", async () => {
    const before = await ownData();
    const prep = await prepareLock(PHRASE);
    if (!prep.ok) throw new Error(prep.reason);
    expect(prep.recoveryCode).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    expect(await stored()).toEqual(before);
    expect(lockState()).toBe("off");

    const wrong = lastFour(prep.recoveryCode) === "0000" ? "1111" : "0000";
    expect(await confirmLock(wrong)).toEqual({ ok: false, reason: "codeMismatch" });
    expect(await stored()).toEqual(before);

    // Lower case and a stray dash are fine.
    expect(await confirmLock(`-${lastFour(prep.recoveryCode).toLowerCase()}`)).toEqual({ ok: true });
    expect(isLockedEnvelope(await stored())).toBe(true);
  }, slow(30_000));

  it("Not now forgets the prepared lock", async () => {
    const before = await ownData();
    const prep = await prepareLock(PHRASE);
    if (!prep.ok) throw new Error(prep.reason);
    cancelPreparedLock();
    expect(await confirmLock(lastFour(prep.recoveryCode))).toEqual({ ok: false, reason: "notPrepared" });
    expect(await stored()).toEqual(before);
  }, slow(30_000));

  it("refuses a short phrase, a first visit, and turning on twice", async () => {
    expect(await prepareLock(PHRASE)).toEqual({ ok: false, reason: "firstRun" });
    await ownData();
    expect(await prepareLock("short")).toEqual({ ok: false, reason: "phrase", message: "At least 8 characters." });
    await turnOn();
    expect(await prepareLock(PHRASE)).toEqual({ ok: false, reason: "alreadyOn" });
  }, slow(30_000));

  it("a failed write leaves the original readable, and the same code can be confirmed again", async () => {
    const before = await ownData();
    let fail = true;
    setPersistBackend(hookedBackend((r) => {
      if (fail && isLockedEnvelope(r)) throw new Error("QuotaExceededError");
    }));
    await goalNames();
    const prep = await prepareLock(PHRASE);
    if (!prep.ok) throw new Error(prep.reason);
    expect(await confirmLock(lastFour(prep.recoveryCode))).toEqual({ ok: false, reason: "failed", error: "QuotaExceededError" });
    expect(await stored()).toEqual(before);
    expect(lockState()).toBe("off");
    expect(await goalNames()).toEqual(["MY REAL GOAL", "Second goal"]);
    // Still working, still saving plain.
    await addGoal("After the failure");
    await flush();
    expect(isLockedEnvelope(await stored())).toBe(false);

    fail = false;
    expect(await confirmLock(lastFour(prep.recoveryCode))).toEqual({ ok: true });
    expect(((await opened(await stored(), { recoveryCode: prep.recoveryCode })).store as { goal: Goal[] }).goal).toHaveLength(3);
  }, slow(30_000));

  it("a write that lands wrong is caught on reading back, and the plain data put back", async () => {
    const before = await ownData();
    setPersistBackend(hookedBackend((r) => (isLockedEnvelope(r) ? flipped(r as LockedEnvelope) : undefined)));
    await goalNames();
    const prep = await prepareLock(PHRASE);
    if (!prep.ok) throw new Error(prep.reason);
    expect(await confirmLock(lastFour(prep.recoveryCode))).toMatchObject({ ok: false, reason: "failed" });
    const raw = (await inner.load())!;
    expect(isLockedEnvelope(raw)).toBe(false);
    expect(raw.store).toEqual(before.store);
    // Put back one generation further on, so no stale save can land on it.
    expect(raw.generation).toBe(before.generation! + 2);
    expect(lockState()).toBe("off");
    // And this tab carries on from the restored copy without a conflict.
    await addGoal("Carrying on");
    await flush();
    expect(((await inner.load())!.store as { goal: Goal[] }).goal.map((g) => g.name)).toContain("Carrying on");
  }, slow(30_000));

  it("another tab saving during turn-on: the compare-and-set refuses, nothing is locked over it", async () => {
    await ownData();
    let sneak = true;
    setPersistBackend(hookedBackend(async (r, g) => {
      if (sneak && isLockedEnvelope(r)) {
        sneak = false;
        // Another tab's plain save lands first.
        const plain = (await inner.load())!;
        const store = plain.store as { goal: Goal[] };
        await inner.save({ ...plain, generation: g! + 1, store: { ...store, goal: [...store.goal, { id: 9_999, name: "From the other tab" }] } }, g);
      }
    }));
    await goalNames();
    const prep = await prepareLock(PHRASE);
    if (!prep.ok) throw new Error(prep.reason);
    expect(await confirmLock(lastFour(prep.recoveryCode))).toEqual({ ok: false, reason: "otherTab" });
    const raw = await stored();
    expect(isLockedEnvelope(raw)).toBe(false);
    expect(await goalNames()).toContain("From the other tab");
    expect(lockState()).toBe("off");

    // Confirming again locks the latest data, the other tab's included.
    expect(await confirmLock(lastFour(prep.recoveryCode))).toEqual({ ok: true });
    expect((await opened(await stored(), { phrase: PHRASE })).store).toMatchObject({
      goal: expect.arrayContaining([expect.objectContaining({ name: "From the other tab" })]),
    });
  }, slow(30_000));

  it("turned on in another tab meanwhile: this tab's prepared lock is dropped, not written", async () => {
    const before = await ownData();
    const prep = await prepareLock(PHRASE);
    if (!prep.ok) throw new Error(prep.reason);
    // Another tab turns it on first, with its own phrase.
    const theirs = await createLock("another tab's phrase");
    const g = before.generation! + 1;
    const locked = await seal(theirs.key, { ...before, generation: g }, g);
    expect(await inner.save(locked, before.generation!)).toEqual({ ok: true });

    expect(await confirmLock(lastFour(prep.recoveryCode))).toEqual({ ok: false, reason: "locked" });
    expect(lockState()).toBe("locked");
    expect(await stored()).toEqual(locked);
    expect(await confirmLock(lastFour(prep.recoveryCode))).toEqual({ ok: false, reason: "notPrepared" });
  }, slow(30_000));
});

describe("turning App lock off", () => {
  it("a wrong phrase is refused and nothing changes", async () => {
    await ownData();
    await turnOn();
    const locked = await stored();
    expect(await disableLock({ phrase: "our kitchen tables" })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await disableLock({ recoveryCode: "0000-0000-0000-0000-0000-0000" })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await stored()).toEqual(locked);
    expect(lockState()).toBe("unlocked");
  }, slow(30_000));

  it("the recovery code turns it off too", async () => {
    const before = await ownData();
    const recoveryCode = await turnOn();
    expect(await disableLock({ recoveryCode })).toEqual({ ok: true });
    expect((await inner.load())!.store).toEqual(before.store);
  }, slow(30_000));

  it("a failed write leaves it locked and readable with the phrase", async () => {
    const before = await ownData();
    await turnOn();
    const locked = await stored();
    setPersistBackend(hookedBackend((r) => {
      if (!isLockedEnvelope(r)) throw new Error("QuotaExceededError");
    }));
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
    expect(await disableLock({ phrase: PHRASE })).toMatchObject({ ok: false, reason: "failed" });
    expect(await stored()).toEqual(locked);
    expect((await opened(await stored(), { phrase: PHRASE })).store).toEqual(before.store);
    expect(lockState()).toBe("unlocked");
  }, slow(30_000));

  it("needs the page unlocked", async () => {
    await ownData();
    expect(await disableLock({ phrase: PHRASE })).toEqual({ ok: false, reason: "notOn" });
  }, slow(30_000));
});

describe("changing the unlock phrase", () => {
  it("keeps the recovery code working and older envelopes readable with the old phrase", async () => {
    const before = await ownData();
    const recoveryCode = await turnOn();
    const older = (await stored()) as LockedEnvelope;

    expect(await changeLockPhrase({ phrase: PHRASE }, NEW_PHRASE)).toEqual({ ok: true });
    const now = (await stored()) as LockedEnvelope;
    // Sealed again with the new slot: a new IV and a new phrase slot, the same recovery slot.
    expect(now.generation).toBe(older.generation + 1);
    expect(now.cipher.iv).not.toBe(older.cipher.iv);
    expect(now.slots.phrase).not.toEqual(older.slots.phrase);
    expect(now.slots.recovery).toEqual(older.slots.recovery);
    expect(now.keyId).toBe(older.keyId);

    expect((await opened(now, { phrase: NEW_PHRASE })).store).toEqual(before.store);
    expect((await opened(now, { recoveryCode })).store).toEqual(before.store);
    expect(await unlockEnvelope(now, { phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    // A locked backup from before the change: the old phrase, or the code.
    expect((await opened(older, { phrase: PHRASE })).store).toEqual(before.store);
    expect((await opened(older, { recoveryCode })).store).toEqual(before.store);

    // A fresh page unlocks with the new phrase only.
    setPersistBackend(inner);
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await unlock({ phrase: NEW_PHRASE })).toEqual({ ok: true });
  }, slow(30_000));

  it("with the recovery code instead of the phrase", async () => {
    await ownData();
    const recoveryCode = await turnOn();
    expect(await changeLockPhrase({ recoveryCode }, NEW_PHRASE)).toEqual({ ok: true });
    await opened(await stored(), { phrase: NEW_PHRASE });
  }, slow(30_000));

  it("refuses a wrong current phrase or a short new one, and writes nothing", async () => {
    await ownData();
    await turnOn();
    const locked = await stored();
    expect(await changeLockPhrase({ phrase: "not it at all" }, NEW_PHRASE)).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await changeLockPhrase({ phrase: PHRASE }, "short")).toEqual({ ok: false, reason: "phrase", message: "At least 8 characters." });
    expect(await stored()).toEqual(locked);
  }, slow(30_000));

  it("a write that lands wrong puts back the envelope with the old phrase", async () => {
    const before = await ownData();
    const recoveryCode = await turnOn();
    const older = (await stored()) as LockedEnvelope;
    let corruptNext = false;
    setPersistBackend(hookedBackend((r) => {
      if (!corruptNext || !isLockedEnvelope(r)) return undefined;
      corruptNext = false;
      return flipped(r as LockedEnvelope);
    }));
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
    corruptNext = true;
    expect(await changeLockPhrase({ phrase: PHRASE }, NEW_PHRASE)).toMatchObject({ ok: false, reason: "failed" });
    const now = (await stored()) as LockedEnvelope;
    expect(now.generation).toBe(older.generation + 2);
    expect(now.slots.phrase).toEqual(older.slots.phrase);
    expect((await opened(now, { phrase: PHRASE })).store).toEqual(before.store);
    expect((await opened(now, { recoveryCode })).store).toEqual(before.store);
    expect(await unlockEnvelope(now, { phrase: NEW_PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(lockState()).toBe("unlocked");
  }, slow(30_000));
});

/**
 * When putting the old form back fails too (the change's `failed` with
 * `generation: null`), the page must not carry on over what's stored
 * unchecked. It reads it back at once: the new form, intact, is kept (the
 * change happened); anything that doesn't round-trip makes the page
 * read-only, with the damaged wording, and is never written over.
 */
describe("when the new write and the write putting the old form back both fail", () => {
  type Op = "turn on" | "turn off" | "change phrase";
  const ops: Op[] = ["turn on", "turn off", "change phrase"];

  /** The first armed save writes `mangle(record)` and then fails (or reports ok); every later armed save fails without writing. */
  function doubleFailure(opts: { mangle?: (r: StoredRecord) => StoredRecord; firstReports: "error" | "ok" }) {
    const state = { armed: false, saves: 0 };
    const backend: PersistBackend = {
      load: () => inner.load(),
      async save(r, g) {
        if (!state.armed) return inner.save(r, g);
        state.saves++;
        if (state.saves > 1) throw new Error("QuotaExceededError");
        const out = await inner.save(opts.mangle ? opts.mangle(r) : r, g);
        if (opts.firstReports === "error") throw new Error("AbortError");
        return out;
      },
      generation: () => inner.generation(),
      clear: () => inner.clear(),
      keepAside: (r) => inner.keepAside(r),
      keptAside: () => inner.keptAside(),
    };
    return { backend, state };
  }

  /** Own data, in the form `op` starts from, on a page using `backend` (unlocked where the lock is on). */
  async function ready(op: Op, backend: PersistBackend): Promise<void> {
    await ownData();
    if (op !== "turn on") await turnOn();
    setPersistBackend(backend);
    if (op === "turn on") await goalNames();
    else expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
  }

  async function run(op: Op, prep: { recoveryCode: string } | null) {
    if (op === "turn on") return confirmLock(lastFour(prep!.recoveryCode));
    if (op === "turn off") return disableLock({ phrase: PHRASE });
    return changeLockPhrase({ phrase: PHRASE }, NEW_PHRASE);
  }

  /** A plain snapshot whose data was changed on the way in, or an envelope with a flipped bit. */
  const corrupt = (r: StoredRecord): StoredRecord => {
    if (isLockedEnvelope(r)) return flipped(r as LockedEnvelope);
    const snap = r as Snapshot;
    const store = snap.store as { goal: Goal[] };
    return { ...snap, store: { ...store, goal: store.goal.slice(1) } };
  };

  for (const op of ops) {
    it(`${op}: the new form landed intact after all — the page carries on with it, and so does a fresh page`, async () => {
      const { backend, state } = doubleFailure({ firstReports: "error" });
      await ready(op, backend);
      const prep = op === "turn on" ? await prepareLock(PHRASE) : null;
      if (prep && !prep.ok) throw new Error(prep.reason);
      state.armed = true;
      expect(await run(op, prep)).toEqual({ ok: true });
      expect(state.saves).toBe(2);
      expect(persistStatus().readOnly).toBeNull();
      expect(lockState()).toBe(op === "turn off" ? "off" : "unlocked");
      expect(await goalNames()).toEqual(["MY REAL GOAL", "Second goal"]);
      const now = await stored();
      expect(isLockedEnvelope(now)).toBe(op !== "turn off");

      // Saving carries on from there.
      state.armed = false;
      await addGoal("Carrying on");
      await flush();
      expect(persistStatus().error).toBeNull();
      setPersistBackend(inner);
      if (op !== "turn off") {
        expect(await unlock({ phrase: op === "change phrase" ? NEW_PHRASE : PHRASE })).toEqual({ ok: true });
      }
      expect(await goalNames()).toEqual(["MY REAL GOAL", "Second goal", "Carrying on"]);
    }, slow(30_000));

    for (const firstReports of ["error", "ok"] as const) {
      it(`${op}: the new form landed damaged (${firstReports === "ok" ? "reported saved" : "reported failed"}) — read-only, damaged, and never written over`, async () => {
        const { backend, state } = doubleFailure({ mangle: corrupt, firstReports });
        await ready(op, backend);
        const prep = op === "turn on" ? await prepareLock(PHRASE) : null;
        if (prep && !prep.ok) throw new Error(prep.reason);
        state.armed = true;
        expect(await run(op, prep)).toMatchObject({ ok: false, reason: "failed" });
        const damaged = JSON.stringify(await stored());

        // Never carried on from: read-only straight away, with the §4 damaged wording.
        expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
        expect(readOnlyState()!.message).toContain("the saved data is damaged");
        expect(readOnlyState()!.message).toContain("Restore a backup file");
        expect(await goalNames()).toEqual([]);

        // Nothing goes over it: a change is refused, no save is tried.
        state.armed = false;
        const saves = inner.saves;
        expect(await addGoal("Over the damage").then(() => "saved", () => "refused")).toBe("refused");
        await flush();
        expect(inner.saves).toBe(saves);
        expect(JSON.stringify(await stored())).toBe(damaged);
        expect(state.saves).toBe(2);
      }, slow(30_000));
    }
  }

  it("another tab's record, stored after the failure, is held once it checks out", async () => {
    const { backend, state } = doubleFailure({ firstReports: "error" });
    await ready("turn off", backend);
    const mine = await unlockEnvelope<Snapshot>(await stored(), { phrase: PHRASE });
    if (!mine.ok) throw new Error(mine.reason);
    const at = mine.payload.generation! + 5;
    const theirs = await seal(mine.key, { ...mine.payload, generation: at }, at);
    // The new (plain) form lands, then another tab's save, locked with the same key, goes over it.
    backend.save = async (r, g) => {
      if (!state.armed) return inner.save(r, g);
      state.saves++;
      if (state.saves > 1) throw new Error("QuotaExceededError");
      await inner.save(r, g);
      await inner.put(theirs);
      throw new Error("AbortError");
    };
    state.armed = true;
    expect(await disableLock({ phrase: PHRASE })).toMatchObject({ ok: false, reason: "failed" });
    expect(readOnlyState()).toBeNull();
    expect(lockState()).toBe("unlocked");
    expect(await goalNames()).toEqual(["MY REAL GOAL", "Second goal"]);
    expect(await stored()).toEqual(theirs);
  }, slow(30_000));

  it("a tampered envelope of another tab's generation is not taken either", async () => {
    const { backend, state } = doubleFailure({ firstReports: "error" });
    await ready("turn off", backend);
    const locked = (await stored()) as LockedEnvelope;
    backend.save = async (r, g) => {
      if (!state.armed) return inner.save(r, g);
      state.saves++;
      if (state.saves > 1) throw new Error("QuotaExceededError");
      await inner.save(r, g);
      // The generation is in the authenticated header: changing it is damage.
      await inner.put({ ...locked, generation: locked.generation + 5 });
      throw new Error("AbortError");
    };
    state.armed = true;
    expect(await disableLock({ phrase: PHRASE })).toMatchObject({ ok: false, reason: "failed" });
    expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
    expect(await stored()).toEqual({ ...locked, generation: locked.generation + 5 });
  }, slow(30_000));
});
