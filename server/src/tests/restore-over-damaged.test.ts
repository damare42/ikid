/**
 * Restoring a backup file over saved data this page can't read.
 *
 * Read-only `unreadable` says "Restore a backup file", but every change was
 * refused, the restore included: a dead end. Now a replace restore runs
 * there — a plain backup through the import route, a locked one through
 * `restoreLockedBackup` — and nothing else does. Before writing, the damaged
 * record is kept aside exactly as stored; the backup's data then goes in
 * through the compare-and-set, one generation above it. Data from a newer
 * build (`newer`) is never replaced, and merge stays refused.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import {
  DemoHttpError, confirmLock, flush, handle, lockState, memoryBackend, persistStatus, prepareLock, readOnlyState,
  restoreLockedBackup, setPersistBackend, startEmpty, unlock,
} from "../../../client/src/demo/index.js";
import type { PersistBackend, StoredRecord } from "../../../client/src/demo/persist.js";
import { setAskOnFirstVisit } from "../../../client/src/demo/store.js";
import { isLockedEnvelope, setIterationsForTests, type LockedEnvelope } from "../services/lockCore.js";

const PHRASE = "our kitchen table";
const FILE_PHRASE = "the phrase the file was saved under";

type Goal = { id: number; name: string };
const goalNames = async () => ((await handle("GET", "/api/goals", undefined)) as Goal[]).map((g) => g.name);
const addGoal = (name: string) => handle("POST", "/api/goals", { name, targetAmount: 100 });
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const exportFile = async () => json(await handle("GET", "/api/settings/export.json", undefined)) as unknown;
const importReplace = (doc: unknown, mode = "replace") => handle("POST", `/api/settings/import.json?mode=${mode}`, doc);
const status409 = (p: Promise<unknown>) =>
  p.then(() => "ok", (e) => (e instanceof DemoHttpError ? e.status : `threw ${String(e)}`));

let backend: ReturnType<typeof memoryBackend>;
const stored = async () => (await backend.load()) as unknown as StoredRecord | null;
const openPage = async (b: PersistBackend = backend) => {
  setPersistBackend(b);
  await handle("GET", "/api/demo/status", undefined);
};

/** A backup file of three goals, made in another browser; locked with `FILE_PHRASE` if asked. */
async function backupFile(locked = false): Promise<unknown> {
  setPersistBackend(memoryBackend());
  await startEmpty();
  for (const g of ["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3"]) await addGoal(g);
  await flush();
  if (locked) {
    const prep = await prepareLock(FILE_PHRASE);
    if (!prep.ok) throw new Error(prep.reason);
    const out = await confirmLock(prep.recoveryCode.slice(-4));
    if (!out.ok) throw new Error(out.reason);
  }
  return exportFile();
}

/** Own data with one goal, saved, at a few generations in. */
async function ownData(): Promise<void> {
  await openPage();
  await startEmpty();
  await addGoal("MY REAL GOAL");
  await flush();
}

/** Own data, locked with `PHRASE`, then damaged on disk: the phrase opens it, the data doesn't decrypt. */
async function damagedLocked(): Promise<LockedEnvelope> {
  await ownData();
  const prep = await prepareLock(PHRASE);
  if (!prep.ok) throw new Error(prep.reason);
  const out = await confirmLock(prep.recoveryCode.slice(-4));
  if (!out.ok) throw new Error(out.reason);
  const envelope = (await stored()) as LockedEnvelope;
  const bytes = Uint8Array.from(atob(envelope.ciphertext), (c) => c.charCodeAt(0));
  bytes[3] ^= 1;
  const damaged = { ...envelope, ciphertext: btoa(String.fromCharCode(...bytes)) };
  await backend.put(damaged);
  await openPage();
  expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "damaged" });
  expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
  return damaged;
}

beforeEach(() => {
  setIterationsForTests(2_000);
  backend = memoryBackend();
});
afterEach(() => {
  setIterationsForTests(null);
  setAskOnFirstVisit();
});

describe("a plain backup over damaged data", () => {
  it("restores it: the damaged record kept aside exactly, read-only gone, and a fresh page loads the backup", async () => {
    const doc = await backupFile();
    await ownData();
    const generation = (await backend.generation())!;
    // Damaged: incomplete, but its generation still reads.
    const damaged = { version: 3, savedAt: "x", nextId: "not a number", generation, store: null };
    await backend.put(damaged as unknown as StoredRecord);
    await openPage();
    expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
    const before = JSON.stringify(await stored());

    const out = (await importReplace(doc)) as { ok: boolean; summary: { goals: number }; lockOff: boolean };
    expect(out.ok).toBe(true);
    expect(out.lockOff).toBe(false); // the damaged record wasn't locked
    expect(readOnlyState()).toBeNull();
    expect(persistStatus()).toMatchObject({ readOnly: null, firstRun: false, lock: "off" });
    expect(await goalNames()).toEqual(["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3"]);

    const kept = await backend.keptAside();
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept[0].record)).toBe(before);
    // Through the compare-and-set, one generation above the damaged record.
    expect((await stored() as { generation: number }).generation).toBe(generation + 1);

    // Carries on normally, and a fresh page loads it.
    await addGoal("AFTER");
    await flush();
    await openPage();
    expect(readOnlyState()).toBeNull();
    expect(await goalNames()).toEqual(["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3", "AFTER"]);
  }, slow(30_000));

  it("a damaged record with no generation of its own: replaced at generation 1, kept aside as it was", async () => {
    const doc = await backupFile();
    await backend.put("not a snapshot at all" as unknown as StoredRecord);
    await openPage();
    expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
    expect(await backend.generation()).toBe(0);

    expect(await importReplace(doc)).toMatchObject({ ok: true });
    expect((await backend.keptAside())[0].record).toBe("not a snapshot at all");
    expect((await stored() as { generation: number }).generation).toBe(1);
    await openPage();
    expect(await goalNames()).toEqual(["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3"]);
  }, slow(30_000));

  it("over damaged data that was locked: App lock ends off, and the answer says so", async () => {
    const doc = await backupFile();
    const damaged = await damagedLocked();
    const out = (await importReplace(doc)) as { ok: boolean; lockOff: boolean };
    expect(out).toMatchObject({ ok: true, lockOff: true });
    expect(persistStatus()).toMatchObject({ readOnly: null, lock: "off" });
    expect((await backend.keptAside())[0].record).toEqual(damaged);
  }, slow(30_000));

  it("the screens add the lock-off line after a plain restore over locked or damaged-locked data", () => {
    const src = (f: string) => readFileSync(path.resolve(__dirname, "../../../client/src/components", f), "utf8");
    expect(src("LockScreen.tsx")).toMatch(/out\.lockOff \? restoredLockOffLine\(line\) : line/);
    expect(src("RestoreOverDamaged.tsx")).toMatch(/r\.lockOff \? restoredLockOffLine\(line\) : line/);
  });

  it("a file that isn't a backup changes nothing and keeps nothing aside", async () => {
    await ownData();
    await backend.put({ version: 3, store: null } as unknown as StoredRecord);
    await openPage();
    const before = JSON.stringify(await stored());
    expect(await status409(importReplace({ format: "ikid-export", nope: true }))).toBe(400);
    expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
    expect(JSON.stringify(await stored())).toBe(before);
    expect(await backend.keptAside()).toEqual([]);
  }, slow(30_000));
});

describe("a locked backup over damaged data", () => {
  it("restores it with the file's lock: unlocked here with its key, stored locked, the damaged record kept aside", async () => {
    const file = await backupFile(true);
    const damaged = await damagedLocked();
    const before = JSON.stringify(damaged);

    const out = await restoreLockedBackup(file, { phrase: FILE_PHRASE }, "replace");
    expect(out).toMatchObject({ ok: true, adopted: true, choosePhrase: false });
    expect(readOnlyState()).toBeNull();
    expect(lockState()).toBe("unlocked");
    expect(await goalNames()).toEqual(["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3"]);
    const now = await stored();
    expect(isLockedEnvelope(now)).toBe(true);
    expect(JSON.stringify(now)).not.toContain("FROM BACKUP");
    expect((now as LockedEnvelope).generation).toBe(damaged.generation + 1);
    expect(JSON.stringify((await backend.keptAside())[0].record)).toBe(before);

    // A fresh page: locked with the file's phrase, not the damaged data's.
    await openPage();
    expect(lockState()).toBe("locked");
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await unlock({ phrase: FILE_PHRASE })).toEqual({ ok: true });
    expect(await goalNames()).toEqual(["FROM BACKUP 1", "FROM BACKUP 2", "FROM BACKUP 3"]);
  }, slow(30_000));

  it("a wrong phrase for the file changes nothing", async () => {
    const file = await backupFile(true);
    const damaged = await damagedLocked();
    expect(await restoreLockedBackup(file, { phrase: "not the phrase at all" }, "replace")).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await stored()).toEqual(damaged);
    expect(await backend.keptAside()).toEqual([]);
    expect(readOnlyState()).toMatchObject({ reason: "unreadable" });
  }, slow(30_000));

  it("a locked file sent to the route as it is: refused, nothing changed", async () => {
    const file = await backupFile(true);
    const damaged = await damagedLocked();
    expect(await status409(importReplace(file))).toBe(400);
    expect(await stored()).toEqual(damaged);
  }, slow(30_000));
});

describe("still refused", () => {
  it("merge while the data is damaged: plain or locked", async () => {
    const plain = await backupFile();
    const locked = await backupFile(true);
    const damaged = await damagedLocked();
    expect(await status409(importReplace(plain, "merge"))).toBe(409);
    expect(await restoreLockedBackup(locked, { phrase: FILE_PHRASE }, "merge")).toMatchObject({ ok: false, reason: "refused" });
    expect(await stored()).toEqual(damaged);
    expect(await backend.keptAside()).toEqual([]);
  }, slow(30_000));

  it("data from a newer build is never replaced, plain backup or locked", async () => {
    const plain = await backupFile();
    const locked = await backupFile(true);
    await ownData();
    const newer = { ...((await stored()) as object), version: 999 };
    await backend.put(newer as unknown as StoredRecord);
    await openPage();
    expect(readOnlyState()).toMatchObject({ reason: "newer" });
    expect(await status409(importReplace(plain))).toBe(409);
    expect(await restoreLockedBackup(locked, { phrase: FILE_PHRASE }, "replace")).toMatchObject({ ok: false, reason: "refused" });
    await flush();
    expect(await stored()).toEqual(newer);
    expect(await backend.keptAside()).toEqual([]);
  }, slow(30_000));

  it("every other change is still refused while damaged", async () => {
    await damagedLocked();
    expect(await status409(addGoal("over the top"))).toBe(409);
    expect(await status409(handle("POST", "/api/demo/start-own", undefined))).toBe(409);
  }, slow(30_000));
});

describe("another tab saving first", () => {
  it("nothing is replaced: the other tab's record stays, and the page shows it", async () => {
    const doc = await backupFile();
    await ownData();
    const generation = (await backend.generation())!;
    await backend.put({ version: 3, generation, store: null } as unknown as StoredRecord);
    const theirs = { version: 3, savedAt: "x", nextId: 2, generation: generation + 1, store: { goal: [{ id: 1, name: "THEIRS" }] } };
    const racing: PersistBackend = {
      load: () => backend.load(),
      save: async (r, g) => {
        await backend.put(theirs as unknown as StoredRecord);
        return backend.save(r, g);
      },
      generation: () => backend.generation(),
      clear: () => backend.clear(),
      keepAside: (r) => backend.keepAside(r),
      keptAside: () => backend.keptAside(),
    };
    await openPage(racing);
    expect(await status409(importReplace(doc))).toBe(409);
    expect(await stored()).toEqual(theirs);
    expect(readOnlyState()).toBeNull();
    expect(await goalNames()).toEqual(["THEIRS"]);
  }, slow(30_000));
});

describe("the read-only notice", () => {
  const client = (p: string) => readFileSync(path.resolve(__dirname, "../../../client", p), "utf8");

  it("offers Restore a backup file for damaged data only, next to Reload", () => {
    const banner = client("src/components/DemoBanner.tsx");
    expect(banner).toMatch(/\{state\.reason === "unreadable" && <RestoreOverDamaged \/>\}/);
    expect(banner).toMatch(/window\.location\.reload\(\)[\s\S]*?Reload/);
    const flow = client("src/components/RestoreOverDamaged.tsx");
    expect(flow).toMatch(/RESTORE_OVER_DAMAGED_LABEL = "Restore a backup file"/);
    // The same steps as Settings: pick, "Replace everything?", then the locked dialog.
    expect(flow).toMatch(/replaceConfirmCopy\(/);
    expect(flow).toMatch(/<LockedBackupDialog/);
    expect(flow).toMatch(/restoreLockedBackup\(asking\.raw, secret, "replace"\)/);
    expect(flow).toMatch(/import\.json\?mode=replace/);
    expect(flow).not.toMatch(/mode=merge/);
    expect(flow).toMatch(/<input ref=\{input\} type="file"[^\n]*className="sr-only"/);
    expect(flow).toMatch(/if \(dialogClosed\) input\.current\?\.focus/);
  });

  it("the router lets only a replace restore through while damaged, and never while newer", () => {
    const router = client("src/demo/router.ts");
    expect(router).toMatch(/const overDamaged = locked\?\.reason === "unreadable" && !!found\.whileUnreadable\?\.\(query\);/);
    const backup = client("src/demo/backup.ts");
    expect(backup).toMatch(/\{ whileUnreadable: \(query\) => query\.get\("mode"\) === "replace" \}\);/);
    // The one route that asks.
    expect(backup.match(/\{ whileUnreadable:/g)).toHaveLength(1);
    expect(router).not.toMatch(/\{ whileUnreadable:/);
  });
});
