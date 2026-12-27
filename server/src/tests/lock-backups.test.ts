/**
 * Locked backups (phase3-spec §3 J9, J10; §7 item 6).
 *
 *  - With App lock on, every backup file the browser app saves is a locked
 *    backup (`ikid-export-locked`): none of the data is readable in it, and
 *    it opens with the phrase it was saved under or the recovery code —
 *    including after the phrase changes.
 *  - Restored into a fresh browser, it comes back exactly, and Ikid is then
 *    locked with the same phrase and code (an iPhone's Home Screen app keeps
 *    its data apart from Safari's).
 *  - A wrong phrase changes nothing; a save that fails keeps nothing of the
 *    file, and never writes it in plain text.
 *  - The restore route refuses a locked file sent as it is (the installed
 *    app's server: backup-restore.test.ts).
 *
 * A "reload" is `setPersistBackend(sameBackend)`: a fresh page, no key.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import {
  DemoHttpError, changeLockPhrase, confirmLock, flush, handle, lockState, memoryBackend, persistStatus, prepareLock,
  restoreLockedBackup, restoreOverLocked, setPersistBackend, startEmpty, unlock,
} from "../../../client/src/demo/index.js";
import type { PersistBackend } from "../../../client/src/demo/persist.js";
import { setAskOnFirstVisit } from "../../../client/src/demo/store.js";
import {
  backupFilename, lockedFileProblem, openLockedBackup, plainBackupFile,
} from "../../../client/src/lib/lockedBackup.js";
import * as copy from "../../../client/src/lib/lockCopy.js";
import {
  EXPORT_FORMAT, LOCKED_EXPORT_FORMAT, looksLikeBackupFile, looksLikeLockedBackupFile,
} from "../services/backupFileCheck.js";
import { LOCKED_FILE_REFUSED, parseExportDocument, ImportFormatError, type ExportDocument } from "../services/exportService.js";
import {
  ENVELOPE_VERSION, createLock, inspectEnvelope, inspectLockedExport, isLockedEnvelope, sealExport, setIterationsForTests,
  unlockExport, type LockedExportFile,
} from "../services/lockCore.js";

const PHRASE = "our kitchen table";
const NEW_PHRASE = "a sunny morning in may";
const OTHER_PHRASE = "a different lock entirely";

const CSV =
  "Date,Description,Amount\n2026-10-01,SAFEWAY #1234,-64.20\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00";

let backend: ReturnType<typeof memoryBackend>;
const reload = (b: PersistBackend = backend) => setPersistBackend(b);
/** A fresh page on `b`, opened: what's stored is read, as the app's first request does. */
const openPage = async (b: PersistBackend) => {
  reload(b);
  await handle("GET", "/api/demo/status", undefined);
};
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const exportFile = async () => json(await handle("GET", "/api/settings/export.json", undefined)) as unknown;
/** The parts of two exports of the same data that legitimately differ. */
const comparable = (d: ExportDocument) => ({ ...d, exportedAt: undefined });

/** Someone's own data: a statement, a goal and an asset. */
async function ownData(): Promise<void> {
  await startEmpty();
  const f = new FormData();
  f.append("file", new File([CSV], "checking.csv", { type: "text/csv" }));
  const p = (await handle("POST", "/api/imports/preview", f)) as { rows: { suggestedCategoryId: number | null }[] };
  await handle("POST", "/api/imports/commit", {
    filename: "checking.csv", fileType: "csv", accountId: null,
    rows: p.rows.map((r) => ({ ...r, categoryId: r.suggestedCategoryId })),
  });
  await handle("POST", "/api/goals", { name: "Roof", targetAmount: 12000, deadline: "2028-04-01" });
  await handle("POST", "/api/networth/assets", { name: "Car", kind: "vehicle", isLiability: false, value: 9000, date: "2026-10-01" });
}

/** Turn the lock on through the real steps; returns the recovery code. */
async function turnOn(phrase = PHRASE): Promise<string> {
  const prep = await prepareLock(phrase);
  if (!prep.ok) throw new Error(prep.reason);
  const out = await confirmLock(prep.recoveryCode.slice(-4));
  if (!out.ok) throw new Error(out.reason);
  return prep.recoveryCode;
}

/** Own data, locked, and a locked backup of it — plus the plain export it holds. */
async function lockedBackup(): Promise<{ file: unknown; plain: ExportDocument; recoveryCode: string }> {
  reload();
  await ownData();
  const plain = (await exportFile()) as ExportDocument;
  const recoveryCode = await turnOn();
  const file = await exportFile();
  return { file, plain, recoveryCode };
}

async function opened(file: unknown, secret: { phrase: string } | { recoveryCode: string }): Promise<ExportDocument> {
  const out = await unlockExport<ExportDocument>(file, secret);
  if (!out.ok) throw new Error(`couldn't open: ${out.reason}`);
  return out.payload;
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

describe("saving a backup with App lock on", () => {
  it("saves a locked backup: none of the data is readable, and the name says it's locked", async () => {
    const { file, plain } = await lockedBackup();
    const text = JSON.stringify(file);
    expect((file as { format: string }).format).toBe(LOCKED_EXPORT_FORMAT);
    expect(Object.keys(file as object).sort()).toEqual(["cipher", "ciphertext", "envVersion", "format", "keyId", "slots"]);
    for (const readable of ["SAFEWAY", "KROGER", "ACME", "Roof", "Car", "checking.csv", "2026-10-01", "transactions"]) {
      // Not inside a run of base64: random ciphertext spells a short word like
      // "Car" now and then (about 1 run in 13), which is chance, not a leak.
      // Data that leaked would stand on its own, between quotes or spaces.
      expect(text).not.toMatch(new RegExp(`(?<![A-Za-z0-9+/=])${readable.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9+/=])`));
    }
    expect(inspectLockedExport(file).kind).toBe("locked");
    // A file is never mistaken for a stored record, nor the other way round.
    expect(isLockedEnvelope(file)).toBe(false);
    expect(inspectEnvelope(file).kind).toBe("notLocked");

    const at = new Date("2026-12-22T10:00:00Z");
    expect(backupFilename(file, at)).toBe("ikid-backup-2026-12-22-locked.json");
    expect(backupFilename(plain, at)).toBe("ikid-backup-2026-12-22.json");

    // Inside: the same export as before the lock, which the server's validator accepts.
    const inside = await opened(file, { phrase: PHRASE });
    expect(() => parseExportDocument(inside)).not.toThrow();
    expect(comparable(inside)).toEqual(comparable(plain));
  }, slow(30_000));

  it("opens with the recovery code too, and every file gets a fresh IV", async () => {
    const { file, plain, recoveryCode } = await lockedBackup();
    expect(comparable(await opened(file, { recoveryCode: recoveryCode.toLowerCase().replace(/-/g, " ") })))
      .toEqual(comparable(plain));
    const again = (await exportFile()) as LockedExportFile;
    expect(again.cipher.iv).not.toBe((file as LockedExportFile).cipher.iv);
    expect(again.keyId).toBe((file as LockedExportFile).keyId);
  }, slow(30_000));

  it("a file made before a phrase change opens with the old phrase and with the code", async () => {
    const { file: before, plain, recoveryCode } = await lockedBackup();
    expect((await changeLockPhrase({ phrase: PHRASE }, NEW_PHRASE)).ok).toBe(true);
    const after = await exportFile();

    expect(comparable(await opened(before, { phrase: PHRASE }))).toEqual(comparable(plain));
    expect(comparable(await opened(before, { recoveryCode }))).toEqual(comparable(plain));
    expect(await unlockExport(before, { phrase: NEW_PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });

    expect(comparable(await opened(after, { phrase: NEW_PHRASE }))).toEqual(comparable(plain));
    expect(comparable(await opened(after, { recoveryCode }))).toEqual(comparable(plain));
    expect(await unlockExport(after, { phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });

    // And both restore into a fresh browser with either secret.
    for (const [file, secret] of [[before, { phrase: PHRASE }], [after, { recoveryCode }]] as const) {
      reload(memoryBackend());
      const out = await restoreLockedBackup(file, secret, "replace");
      expect(out).toMatchObject({ ok: true, adopted: true });
    }
  }, slow(60_000));

  it("with the lock off, the backup is the plain export, as before", async () => {
    await ownData();
    const file = await exportFile();
    expect((file as { format: string }).format).toBe(EXPORT_FORMAT);
    expect(JSON.stringify(file)).toContain("SAFEWAY");
  }, slow(30_000));
});

describe("restoring a locked backup in the browser app", () => {
  it("restores into a fresh browser exactly, and Ikid is locked with the same phrase and code", async () => {
    const { file, plain, recoveryCode } = await lockedBackup();

    // Another browser, or an iPhone's Home Screen app: nothing stored, the welcome screen.
    const other = memoryBackend();
    await openPage(other);
    expect(persistStatus().firstRun).toBe(true);
    const out = await restoreLockedBackup(file, { phrase: PHRASE }, "replace");
    expect(out).toMatchObject({ ok: true, adopted: true, summary: { transactions: 3 } });
    expect(persistStatus().firstRun).toBe(false);
    expect(lockState()).toBe("unlocked");

    // Saved locked from the first write: nothing readable was ever stored.
    const stored = await other.load();
    expect(isLockedEnvelope(stored)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain("SAFEWAY");
    expect((stored as unknown as LockedExportFile).keyId).toBe((file as LockedExportFile).keyId);

    // A fresh page: locked; the backup's phrase opens it, and so does its code.
    reload(other);
    await handle("GET", "/api/demo/status", undefined);
    expect(lockState()).toBe("locked");
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
    const again = await opened(await exportFile(), { phrase: PHRASE });
    expect(comparable(again)).toEqual(comparable(plain));
    reload(other);
    await handle("GET", "/api/demo/status", undefined);
    expect(await unlock({ recoveryCode })).toEqual({ ok: true });
  }, slow(60_000));

  it("a wrong phrase or code changes nothing", async () => {
    const { file } = await lockedBackup();
    const other = memoryBackend();
    await openPage(other);
    expect(await restoreLockedBackup(file, { phrase: "not the phrase" }, "replace")).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await restoreLockedBackup(file, { recoveryCode: "0000-0000-0000-0000-0000-0000" }, "replace"))
      .toEqual({ ok: false, reason: "wrongSecret" });
    expect(await other.load()).toBeNull();
    expect(persistStatus()).toMatchObject({ firstRun: true, lock: "off" });

    // And the words for it name the secret that was tried.
    expect(lockedFileProblem({ reason: "wrongSecret" }, { phrase: "x" })).toBe(copy.LOCKED_FILE_WRONG_PHRASE);
    expect(lockedFileProblem({ reason: "wrongSecret" }, { recoveryCode: "x" })).toBe(copy.LOCKED_FILE_WRONG_CODE);
  }, slow(30_000));

  it("a damaged file is refused as damaged, never as a wrong phrase", async () => {
    const { file } = await lockedBackup();
    const tampered = { ...(file as LockedExportFile), keyId: (file as LockedExportFile).keyId.replace(/^./, (c) => (c === "A" ? "B" : "A")) };
    await openPage(memoryBackend());
    expect(await restoreLockedBackup(tampered, { phrase: PHRASE }, "replace"))
      .toMatchObject({ ok: false, reason: "damaged", message: copy.LOCKED_FILE_DAMAGED });
    const newer = { ...(file as LockedExportFile), envVersion: ENVELOPE_VERSION + 1 };
    expect(await restoreLockedBackup(newer, { phrase: PHRASE }, "replace"))
      .toMatchObject({ ok: false, reason: "newer", message: copy.LOCKED_FILE_NEWER });
    expect(persistStatus()).toMatchObject({ firstRun: true, lock: "off" });
  }, slow(30_000));

  it("if the save fails, nothing of the file is kept, and nothing of it is written in plain text", async () => {
    const { file } = await lockedBackup();
    const inner = memoryBackend();
    const writes: unknown[] = [];
    const failing: PersistBackend = {
      ...inner,
      load: () => inner.load(),
      async save(record) {
        writes.push(record);
        throw new Error("The disk is full.");
      },
    };
    await openPage(failing);
    const out = await restoreLockedBackup(file, { phrase: PHRASE }, "replace");
    expect(out).toEqual({ ok: false, reason: "failed", error: "The disk is full." });
    // The one attempted write was already locked.
    expect(writes).toHaveLength(1);
    expect(isLockedEnvelope(writes[0])).toBe(true);
    await flush();
    expect(writes).toHaveLength(1);
    expect(persistStatus()).toMatchObject({ firstRun: true, lock: "off" });
  }, slow(30_000));

  it("where the lock is already on, this device's lock stays: its phrase keeps working", async () => {
    const { file, plain } = await lockedBackup();
    const other = memoryBackend();
    reload(other);
    await startEmpty();
    await turnOn(OTHER_PHRASE);
    const out = await restoreLockedBackup(file, { phrase: PHRASE }, "replace");
    expect(out).toMatchObject({ ok: true, adopted: false });
    reload(other);
    await handle("GET", "/api/demo/status", undefined);
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await unlock({ phrase: OTHER_PHRASE })).toEqual({ ok: true });
    const doc = (await exportFile()) as LockedExportFile;
    expect(comparable(await opened(doc, { phrase: OTHER_PHRASE })).data).toEqual(comparable(plain).data);
  }, slow(60_000));

  it("from the lock screen (forgot both): the locked data is kept aside and the file's lock is taken on", async () => {
    const { file, plain } = await lockedBackup();
    // A second browser, locked with a lock nobody remembers.
    const other = memoryBackend();
    reload(other);
    await startEmpty();
    await turnOn(OTHER_PHRASE);
    const forgotten = await other.load();
    reload(other);
    await handle("GET", "/api/demo/status", undefined);
    expect(lockState()).toBe("locked");

    expect(await restoreOverLocked(file, { phrase: "not it at all" })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await other.load()).toEqual(forgotten);
    expect(await other.keptAside()).toEqual([]);

    const out = await restoreOverLocked(file, { phrase: PHRASE });
    expect(out).toMatchObject({ ok: true, adopted: true, summary: { transactions: 3 } });
    expect((await other.keptAside())[0]?.record).toEqual(forgotten);
    expect(isLockedEnvelope(await other.load())).toBe(true);

    reload(other);
    await handle("GET", "/api/demo/status", undefined);
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: true });
    expect(comparable(await opened(await exportFile(), { phrase: PHRASE }))).toEqual(comparable(plain));
  }, slow(60_000));

  it("the restore route refuses a locked file sent as it is, with a clear message", async () => {
    const { file } = await lockedBackup();
    reload(memoryBackend());
    const f = new FormData();
    f.append("file", new File([JSON.stringify(file)], "ikid-backup-2026-12-22-locked.json", { type: "application/json" }));
    const err = await handle("POST", "/api/settings/import.json?mode=replace", f).catch((e) => e);
    expect(err).toBeInstanceOf(DemoHttpError);
    expect((err as DemoHttpError).status).toBe(400);
    expect((err as DemoHttpError).message).toBe(LOCKED_FILE_REFUSED);
    expect(() => parseExportDocument(file)).toThrow(ImportFormatError);
  }, slow(30_000));
});

describe("a locked backup restored in this tab opens without asking again", () => {
  type Goal = { name: string };
  const goals = async () => ((await handle("GET", "/api/goals", undefined)) as Goal[]).map((g) => g.name);

  it("with the phrase: a fresh browser ends unlocked, the key held — data readable, backups locked — and nothing plain stored", async () => {
    const { file, plain } = await lockedBackup();
    const other = memoryBackend();
    await openPage(other);
    const out = await restoreLockedBackup(file, { phrase: PHRASE }, "replace");
    expect(out).toMatchObject({ ok: true, adopted: true, choosePhrase: false });

    // No reload, no unlock: this page holds the data, open.
    expect(persistStatus()).toMatchObject({ firstRun: false, lock: "unlocked" });
    expect(await goals()).toEqual(["Roof"]);
    // The key is held: a backup saved now is locked, with the same phrase and code.
    const again = await exportFile();
    expect((again as { format: string }).format).toBe(LOCKED_EXPORT_FORMAT);
    expect(comparable(await opened(again, { phrase: PHRASE })).data).toEqual(comparable(plain).data);
    // A change is saved locked, like any other while unlocked.
    await handle("POST", "/api/goals", { name: "Holiday", targetAmount: 900 });
    await flush();
    const stored = await other.load();
    expect(isLockedEnvelope(stored)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain("Holiday");
  }, slow(60_000));

  it("with the recovery code: open too, and a new phrase is asked for first; afterwards the code still opens it, the file's phrase doesn't", async () => {
    const { file, recoveryCode } = await lockedBackup();
    const other = memoryBackend();
    await openPage(other);
    const out = await restoreLockedBackup(file, { recoveryCode }, "replace");
    expect(out).toMatchObject({ ok: true, adopted: true, choosePhrase: true });
    expect(lockState()).toBe("unlocked");
    expect(await goals()).toEqual(["Roof"]);

    // The new-phrase step, with the code just typed — no unlock in between.
    expect(await changeLockPhrase({ recoveryCode }, NEW_PHRASE)).toEqual({ ok: true });
    reload(other);
    await handle("GET", "/api/demo/status", undefined);
    expect(await unlock({ phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await unlock({ phrase: NEW_PHRASE })).toEqual({ ok: true });
    reload(other);
    await handle("GET", "/api/demo/status", undefined);
    expect(await unlock({ recoveryCode })).toEqual({ ok: true });
  }, slow(60_000));

  it("only a lock taken on from the file asks for a new phrase: where this device's lock stays, its phrase does too", async () => {
    const { file, recoveryCode } = await lockedBackup();
    const other = memoryBackend();
    reload(other);
    await startEmpty();
    await turnOn(OTHER_PHRASE);
    const out = await restoreLockedBackup(file, { recoveryCode }, "replace");
    expect(out).toMatchObject({ ok: true, adopted: false, choosePhrase: false });
    expect(lockState()).toBe("unlocked");
  }, slow(60_000));

  it("from the lock screen: open with the file's lock and key, the forgotten record kept aside; with the code, a new phrase first", async () => {
    const { file, recoveryCode } = await lockedBackup();
    for (const [secret, choosePhrase] of [[{ phrase: PHRASE }, false], [{ recoveryCode }, true]] as const) {
      const other = memoryBackend();
      reload(other);
      await startEmpty();
      await turnOn(OTHER_PHRASE);
      const forgotten = await other.load();
      reload(other);
      await handle("GET", "/api/demo/status", undefined);
      expect(lockState()).toBe("locked");

      const out = await restoreOverLocked(file, secret);
      expect(out).toMatchObject({ ok: true, adopted: true, choosePhrase });
      expect(lockState()).toBe("unlocked");
      expect(await goals()).toEqual(["Roof"]);
      expect((await other.keptAside())[0]?.record).toEqual(forgotten);
      expect(isLockedEnvelope(await other.load())).toBe(true);
      expect(JSON.stringify(await other.load())).not.toContain("Roof");
    }
  }, slow(90_000));

  it("the screens open it in place: no reload after a locked restore, and the code goes only to the new-phrase step", () => {
    const client = (p: string) => readFileSync(path.resolve(__dirname, "../../../client/src", p), "utf8");
    for (const [file, fn] of [
      ["pages/Start.tsx", "async function openLocked"],
      ["pages/Settings.tsx", "async function openLocked"],
      ["components/LockScreen.tsx", "async function openLocked"],
    ] as const) {
      const src = client(file);
      const body = src.slice(src.indexOf(fn), src.indexOf("\n  }\n", src.indexOf(fn)));
      expect([file, body]).not.toEqual([file, expect.stringMatching(/reload|openFresh|openDashboard/)]);
      expect([file, body]).toEqual([file, expect.stringMatching(
        /if \(out\.choosePhrase && "recoveryCode" in secret\) openRestored\w*\(line, secret\.recoveryCode\);\s*else openRestored\w*\(out\.adopted \? restoredLockedLine\(line\) : line\);/,
      )]);
    }
    const open = client("lib/openRestored.ts").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(open).toMatch(/setFlash\(message\)/);
    expect(open).not.toMatch(/sessionStorage|localStorage|reload/);
  });
});

describe("opening a locked backup in the page (the installed app's import)", () => {
  it("gives the plain export, and a file named without -locked to send to the server", async () => {
    const { file, plain, recoveryCode } = await lockedBackup();
    const byPhrase = await openLockedBackup(file, { phrase: PHRASE });
    expect(byPhrase.ok && comparable(byPhrase.doc as ExportDocument)).toEqual(comparable(plain));
    const byCode = await openLockedBackup(file, { recoveryCode });
    expect(byCode.ok).toBe(true);
    expect(await openLockedBackup(file, { phrase: "nope nope nope" })).toEqual({ ok: false, message: copy.LOCKED_FILE_WRONG_PHRASE });

    const upload = plainBackupFile((byPhrase as { doc: unknown }).doc, "ikid-backup-2026-12-22-locked.json");
    expect(upload.name).toBe("ikid-backup-2026-12-22.json");
    const sent = JSON.parse(await upload.text());
    expect(sent.format).toBe(EXPORT_FORMAT);
    expect(comparable(sent)).toEqual(comparable(plain));
  }, slow(30_000));
});

describe("is this a backup file?", () => {
  it("recognises plain and locked backups, and tells them apart", async () => {
    const { file, plain } = await lockedBackup();
    expect(looksLikeBackupFile(JSON.stringify(plain))).toBe(true);
    expect(looksLikeBackupFile(JSON.stringify(file))).toBe(true);
    expect(looksLikeLockedBackupFile(JSON.stringify(file))).toBe(true);
    expect(looksLikeLockedBackupFile(JSON.stringify(plain))).toBe(false);
  }, slow(30_000));

  it("a statement, a stored record, other JSON or nothing is neither", () => {
    for (const text of [CSV, "", "%PDF-1.7", "null", "[]", JSON.stringify([{ format: LOCKED_EXPORT_FORMAT }]),
      '{"format":"ikid-locked","version":1000}', '{"format":"ikid-export-locked-2"}']) {
      expect(looksLikeBackupFile(text)).toBe(false);
      expect(looksLikeLockedBackupFile(text)).toBe(false);
    }
  });

  it("a minimal locked file round-trips through the engine alone; a changed header doesn't open", async () => {
    const { key, recoveryCode } = await createLock(PHRASE);
    const sealed = await sealExport(key, { hello: "world" });
    expect(await unlockExport(sealed, { phrase: PHRASE })).toMatchObject({ ok: true, payload: { hello: "world" } });
    expect(await unlockExport(sealed, { recoveryCode })).toMatchObject({ ok: true, payload: { hello: "world" } });
    expect(await unlockExport({ ...sealed, extra: 1 }, { phrase: PHRASE })).toMatchObject({ ok: false, reason: "damaged" });
    expect(await unlockExport({ ...sealed, format: "ikid-locked" }, { phrase: PHRASE })).toMatchObject({ ok: false, reason: "damaged" });
  });
});
