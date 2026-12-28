/**
 * "Forgot it?" (phase3-spec §3 J4, J5; §7 item 5).
 *
 *  - The recovery code opens Ikid and a new phrase is set straight away;
 *    the code keeps working, the old phrase doesn't.
 *  - "Start over" needs `erase` typed, and a restore from a backup file can
 *    replace locked data too. Before either, the locked record is kept
 *    aside under a second key, byte for byte, and only then replaced —
 *    through the compare-and-set, so another tab's save is never lost.
 *  - Nothing stored means nothing locked: `clear()` drops the lock too.
 *
 * A "reload" is `setPersistBackend(sameBackend)`: a fresh page, no key.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import {
  changeLockPhrase, confirmLock, flush, handle, lockState, memoryBackend, persistStatus, prepareLock,
  restoreOverLocked, setPersistBackend, startEmpty, startOver, unlock,
} from "../../../client/src/demo/index.js";
import { encryptedBackend, type PersistBackend, type StoredRecord } from "../../../client/src/demo/persist.js";
import { LockedError, setAskOnFirstVisit } from "../../../client/src/demo/store.js";
import * as copy from "../../../client/src/lib/lockCopy.js";

const { confirmsErase } = copy;
import {
  isLockedEnvelope, setIterationsForTests, unlock as unlockEnvelope, type LockedEnvelope,
} from "../services/lockCore.js";

const PHRASE = "our kitchen table";
const NEW_PHRASE = "a sunny morning in may";

type Goal = { id: number; name: string };
const goalNames = async () => ((await handle("GET", "/api/goals", undefined)) as Goal[]).map((g) => g.name);
const addGoal = (name: string) => handle("POST", "/api/goals", { name, targetAmount: 100 });

let backend: ReturnType<typeof memoryBackend>;
const reload = (b: PersistBackend = backend) => setPersistBackend(b);
const stored = async () => (await backend.load()) as unknown as StoredRecord | null;

/** Own data with one goal, locked through the real steps, then a fresh (locked) page. Returns the code. */
async function lockedOwnData(): Promise<{ recoveryCode: string; envelope: LockedEnvelope }> {
  reload();
  await startEmpty();
  await addGoal("MY REAL GOAL");
  await flush();
  const prep = await prepareLock(PHRASE);
  if (!prep.ok) throw new Error(prep.reason);
  const out = await confirmLock(prep.recoveryCode.slice(-4));
  if (!out.ok) throw new Error(out.reason);
  reload();
  await handle("GET", "/api/demo/status", undefined); // the page opens: locked
  expect(lockState()).toBe("locked");
  const envelope = (await stored()) as LockedEnvelope;
  expect(isLockedEnvelope(envelope)).toBe(true);
  return { recoveryCode: prep.recoveryCode, envelope };
}

/** A backup file of someone's own data with three goals, made in another browser. */
async function backupFile(): Promise<unknown> {
  setPersistBackend(memoryBackend());
  await startEmpty();
  for (const g of ["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3"]) await addGoal(g);
  return JSON.parse(JSON.stringify(await handle("GET", "/api/settings/export.json", undefined)));
}

async function namesInEnvelope(raw: unknown, secret: { phrase: string } | { recoveryCode: string }): Promise<string[]> {
  const out = await unlockEnvelope<{ store: { goal: Goal[] } }>(raw, secret);
  if (!out.ok) throw new Error(`couldn't open: ${out.reason}`);
  return out.payload.store.goal.map((g) => g.name);
}

beforeEach(() => {
  setIterationsForTests(2_000);
  backend = memoryBackend();
  reload();
});
afterEach(() => {
  setIterationsForTests(null);
  setAskOnFirstVisit();
});

describe("Use my recovery code", () => {
  it("opens Ikid, then a new phrase is set; the code still works and the old phrase doesn't", async () => {
    const { recoveryCode } = await lockedOwnData();
    // Dashes and case don't matter.
    const typed = recoveryCode.replace(/-/g, "").toLowerCase();
    expect(await unlock({ recoveryCode: typed })).toEqual({ ok: true });
    expect(await goalNames()).toEqual(["MY REAL GOAL"]);
    expect(await changeLockPhrase({ recoveryCode: typed }, NEW_PHRASE)).toEqual({ ok: true });
    await flush();

    reload();
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await unlock({ phrase: NEW_PHRASE })).toEqual({ ok: true });
    expect(await goalNames()).toEqual(["MY REAL GOAL"]);
    reload();
    expect(await unlock({ recoveryCode })).toEqual({ ok: true });
  }, slow(30_000));

  it("a short new phrase is refused and the old one still opens it", async () => {
    const { recoveryCode } = await lockedOwnData();
    expect(await unlock({ recoveryCode })).toEqual({ ok: true });
    expect(await changeLockPhrase({ recoveryCode }, "short")).toMatchObject({ ok: false, reason: "phrase" });
    reload();
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
  }, slow(30_000));
});

describe("Start over on this device", () => {
  it("needs erase typed: anything else changes nothing", async () => {
    const { envelope } = await lockedOwnData();
    const saves = backend.saves;
    for (const t of ["", "eras", "erase please", "delete", "ERASE!"]) {
      expect(await startOver(t)).toEqual({ ok: false, reason: "notConfirmed" });
    }
    expect(lockState()).toBe("locked");
    expect(backend.saves).toBe(saves);
    expect(await stored()).toEqual(envelope);
    expect(await backend.keptAside()).toEqual([]);
    // Spaces either side and capitals are fine.
    expect(confirmsErase(" Erase ")).toBe(true);
    expect(confirmsErase("erase")).toBe(true);
  }, slow(30_000));

  it("keeps the locked record aside, byte for byte, then starts empty", async () => {
    const { envelope } = await lockedOwnData();
    const before = JSON.stringify(await stored());

    expect(await startOver("erase")).toEqual({ ok: true });
    const [kept] = await backend.keptAside();
    expect(kept).not.toBeNull();
    expect(JSON.stringify(kept!.record)).toBe(before);
    expect(kept!.record).toEqual(envelope);
    // It still opens with the phrase, for a later version that offers it.
    expect(await namesInEnvelope(kept!.record, { phrase: PHRASE })).toEqual(["MY REAL GOAL"]);

    // Now: own data, empty, lock off — not a first run, not sample data.
    expect(lockState()).toBe("off");
    expect(persistStatus()).toMatchObject({ firstRun: false, lock: "off", readOnly: null });
    expect(await goalNames()).toEqual([]);
    const now = await stored();
    expect(isLockedEnvelope(now)).toBe(false);
    expect((now as { generation: number }).generation).toBe(envelope.generation + 1);
    const cats = ((await handle("GET", "/api/categories", undefined)) as unknown[]).length;
    expect(cats).toBeGreaterThan(0);

    reload();
    expect(await goalNames()).toEqual([]);
    expect(lockState()).toBe("off");
    // Kept aside still.
    expect(JSON.stringify((await backend.keptAside())[0].record)).toBe(before);
  }, slow(30_000));

  it("is the only way past the lock: startEmpty still refuses while locked, and start over refuses unless locked", async () => {
    await lockedOwnData();
    await expect(startEmpty()).rejects.toBeInstanceOf(LockedError);
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
    expect(await startOver("erase")).toEqual({ ok: false, reason: "notLocked" });
    expect(await goalNames()).toEqual(["MY REAL GOAL"]);
    expect(await backend.keptAside()).toEqual([]);
  }, slow(30_000));

  it("another tab saving meanwhile: nothing replaced, its record stays, the page is locked again", async () => {
    const { envelope } = await lockedOwnData();
    const newer = { ...envelope, generation: envelope.generation + 1 };
    // Another tab writes right after the record is kept aside.
    const racing: PersistBackend = {
      load: () => backend.load(),
      save: (r, g) => backend.save(r, g),
      generation: () => backend.generation(),
      clear: () => backend.clear(),
      keepAside: async (r) => {
        await backend.keepAside(r);
        await backend.put(newer);
      },
      keptAside: () => backend.keptAside(),
    };
    reload(racing);
    expect(await startOver("erase")).toEqual({ ok: false, reason: "otherTab" });
    expect(await stored()).toEqual(newer);
    expect(lockState()).toBe("locked");
  }, slow(30_000));

  it("a save that fails leaves the locked record in place and the page locked", async () => {
    const { envelope } = await lockedOwnData();
    const failing: PersistBackend = {
      load: () => backend.load(),
      save: async () => { throw new Error("QuotaExceededError"); },
      generation: () => backend.generation(),
      clear: () => backend.clear(),
      keepAside: (r) => backend.keepAside(r),
      keptAside: () => backend.keptAside(),
    };
    reload(failing);
    expect(await startOver("erase")).toEqual({ ok: false, reason: "failed", error: "QuotaExceededError" });
    expect(await stored()).toEqual(envelope);
    expect(lockState()).toBe("locked");
    expect(await goalNames().then(() => "read", () => "refused")).toBe("refused");
  }, slow(30_000));

  it("if the copy can't be kept aside, nothing else happens", async () => {
    const { envelope } = await lockedOwnData();
    const noAside: PersistBackend = {
      load: () => backend.load(),
      save: (r, g) => backend.save(r, g),
      generation: () => backend.generation(),
      clear: () => backend.clear(),
      keepAside: async () => { throw new Error("QuotaExceededError"); },
      keptAside: () => backend.keptAside(),
    };
    reload(noAside);
    expect(await startOver("erase")).toMatchObject({ ok: false, reason: "failed" });
    expect(await stored()).toEqual(envelope);
    expect(lockState()).toBe("locked");
  }, slow(30_000));
});

describe("Restore from a backup file, while locked", () => {
  it("keeps the locked record aside too, then holds the file's data, unlocked", async () => {
    const doc = await backupFile();
    const { envelope } = await lockedOwnData();
    const before = JSON.stringify(await stored());

    const out = await restoreOverLocked(doc);
    // A plain backup: the lock goes with the locked data, and the screens say so.
    expect(out).toMatchObject({ ok: true, adopted: false, lockOff: true });
    expect(JSON.stringify((await backend.keptAside())[0].record)).toBe(before);
    expect((await backend.keptAside())[0].record).toEqual(envelope);
    expect(lockState()).toBe("off");
    expect(await goalNames()).toEqual(["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3"]);

    reload();
    expect(await goalNames()).toEqual(["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3"]);
    expect(persistStatus()).toMatchObject({ firstRun: false, lock: "off" });
  }, slow(30_000));

  it("a file that isn't a backup changes nothing, and keeps nothing aside", async () => {
    const { envelope } = await lockedOwnData();
    const out = await restoreOverLocked({ hello: "a bank statement" });
    expect(out).toMatchObject({ ok: false, reason: "notBackup" });
    expect(await stored()).toEqual(envelope);
    expect(await backend.keptAside()).toEqual([]);
    expect(lockState()).toBe("locked");
  }, slow(30_000));
});

describe("clear()", () => {
  it("nothing stored means nothing locked: the key and the lock both go", async () => {
    await lockedOwnData();
    const wrapped = encryptedBackend(backend);
    expect(await wrapped.unlock({ phrase: PHRASE })).toEqual({ ok: true });
    expect(wrapped.lockState()).toBe("unlocked");
    await wrapped.clear();
    expect(wrapped.lockState()).toBe("off");
    expect(wrapped.heldKey()).toBeNull();
    // A plain save goes through now, as on a first visit.
    const snap = { version: 3, savedAt: "", nextId: 1, generation: 1, store: { goal: [] } };
    expect(await wrapped.save(snap, null)).toEqual({ ok: true });
    expect(isLockedEnvelope(await backend.load())).toBe(false);
  }, slow(30_000));

  it("forget() lets a plain save replace the locked record, but a read that finds it locked turns the lock back on", async () => {
    const { envelope } = await lockedOwnData();
    const wrapped = encryptedBackend(backend);
    await wrapped.load();
    expect(wrapped.lockState()).toBe("locked");
    wrapped.forget();
    expect(wrapped.lockState()).toBe("off");
    await wrapped.load();
    expect(wrapped.lockState()).toBe("locked");
    const snap = { version: 3, savedAt: "", nextId: 1, generation: envelope.generation + 1, store: { goal: [] } };
    await expect(wrapped.save(snap, envelope.generation)).rejects.toThrow(/locked/);
  }, slow(30_000));
});

describe("the Forgot screens (spec §4)", () => {
  const screen = readFileSync(path.resolve(__dirname, "../../../client/src/components/LockScreen.tsx"), "utf8");

  it("use the spec's words", () => {
    expect(copy.FORGOT_TITLE).toBe("Forgot your unlock phrase?");
    expect(copy.USE_CODE).toBe("Use my recovery code");
    expect(copy.RESTORE_FILE).toBe("Restore from a backup file");
    expect(copy.START_OVER_LINK).toBe("Start over on this device");
    expect(copy.START_OVER_TITLE).toBe("Erase everything on this device?");
    expect(copy.START_OVER_BODY).toBe(
      "Your locked data will be deleted. If you have no backup you can open, it's gone for good. Type erase to confirm.",
    );
    expect(copy.START_OVER_BUTTON).toBe("Erase and start over");
  });

  it("the code leads to a new phrase before Ikid opens, and Erase waits for the word", () => {
    expect(screen).toMatch(/out\.ok && "recoveryCode" in secret\) \{\s*go\("newPhrase"\)/);
    expect(screen).toMatch(/changeLockPhrase\(\{ recoveryCode: code \}, newPhrase\)/);
    expect(screen).toMatch(/disabled=\{busy \|\| !confirmed\}/);
    expect(screen).toMatch(/const confirmed = confirmsErase\(typed\)/);
    expect(screen).toMatch(/<label htmlFor="start-over-erase"/);
    // A restore over locked data goes through the store's keep-aside path, never the plain route.
    expect(screen).toMatch(/restoreOverLocked\(doc\)/);
    expect(screen).not.toMatch(/import\.json/);
  });
});
