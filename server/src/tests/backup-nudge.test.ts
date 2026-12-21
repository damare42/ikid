/**
 * "Keep it safe": the browser build's backup reminder and the request for
 * the browser to keep the data.
 *
 *  - The reminder shows only when there's something new to lose (pure rules
 *    in client/src/lib/backupNudge.ts).
 *  - The status the reminder reads (`newSinceBackup`, `persisted`) comes
 *    from the in-browser API.
 *  - The browser is asked to keep the data only from "Save a backup file",
 *    never by a save on its own.
 *  - Recording the backup time goes through the same two-tab check as every
 *    other change, so another tab's save can't drop it silently.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { slow } from "./timeouts.js";
import {
  BACKUP_STALE_DAYS, backupNudge, backupReadyLine, nudgeFingerprint, sinceLastBackupLine, type BackupNudgeInput,
} from "../../../client/src/lib/backupNudge.js";
import { requestDurableStorage, storagePersisted } from "../../../client/src/lib/durableStorage.js";
import { LAST_EXPORT_KEY, flush, handle, memoryBackend, setPersistBackend } from "../../../client/src/demo/index.js";
import { countNewSinceBackup, type Row } from "../../../client/src/demo/store.js";
import type { Snapshot } from "../../../client/src/demo/persist.js";
import type { BrowserStorageStatus } from "@shared/demo";

const DAY = 86_400_000;
const NOW = new Date("2026-12-21T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

function input(over: Partial<BackupNudgeInput["storage"]> & { transactions?: number } = {}): BackupNudgeInput {
  const { transactions = 14, ...storage } = over;
  return { transactions, storage: { lastExportAt: null, lastSavedAt: null, newSinceBackup: 0, ...storage } };
}

describe("backupNudge: when the reminder shows", () => {
  it("never with no transactions, backed up or not", () => {
    expect(backupNudge(input({ transactions: 0 }), NOW)).toBeNull();
    expect(backupNudge(input({ transactions: 0, lastExportAt: ago(40 * DAY), newSinceBackup: 3 }), NOW)).toBeNull();
  });

  it("never backed up", () => {
    const n = backupNudge(input({ newSinceBackup: 14, lastSavedAt: ago(1000) }), NOW);
    expect(n).toEqual({
      kind: "never",
      text: "Your data is only in this browser, and you haven't saved a backup file yet.",
    });
  });

  it("transactions added since the last backup, however recent the backup", () => {
    const n = backupNudge(input({ lastExportAt: ago(60_000), lastSavedAt: ago(0), newSinceBackup: 3 }), NOW);
    expect(n?.kind).toBe("new");
    expect(n?.text).toMatch(/^3 new transactions since your last backup on .+\.$/);
    expect(backupNudge(input({ lastExportAt: ago(DAY), newSinceBackup: 1 }), NOW)?.text).toMatch(/^1 new transaction since/);
  });

  it("a backup 7 days old with changes saved since", () => {
    const n = backupNudge(input({ lastExportAt: ago(7 * DAY), lastSavedAt: ago(2 * DAY) }), NOW);
    expect(n).toEqual({ kind: "stale", text: "Your last backup was 7 days ago, and you've made changes since." });
  });

  it("not at 6 days 23 hours, even with changes since", () => {
    expect(backupNudge(input({ lastExportAt: ago(7 * DAY - 3_600_000), lastSavedAt: ago(DAY) }), NOW)).toBeNull();
    expect(BACKUP_STALE_DAYS).toBe(7);
  });

  it("nothing changed since the backup → no reminder, even after 30 days", () => {
    const backup = ago(30 * DAY);
    // The save that recorded the backup time lands a moment after it.
    const savedJustAfter = new Date(Date.parse(backup) + 500).toISOString();
    expect(backupNudge(input({ lastExportAt: backup, lastSavedAt: savedJustAfter }), NOW)).toBeNull();
    expect(backupNudge(input({ lastExportAt: backup, lastSavedAt: null }), NOW)).toBeNull();
    expect(backupNudge(input({ lastExportAt: ago(400 * DAY), lastSavedAt: ago(400 * DAY) }), NOW)).toBeNull();
  });

  it("a save within a minute of the backup isn't a change; one after it is", () => {
    const backup = ago(10 * DAY);
    const at = (ms: number) => new Date(Date.parse(backup) + ms).toISOString();
    expect(backupNudge(input({ lastExportAt: backup, lastSavedAt: at(60_000) }), NOW)).toBeNull();
    expect(backupNudge(input({ lastExportAt: backup, lastSavedAt: at(61_000) }), NOW)?.kind).toBe("stale");
  });

  it("'Not now' is remembered for the reminder as it stands; a change makes a new one", () => {
    const before = input({ lastExportAt: ago(DAY), lastSavedAt: ago(0), newSinceBackup: 3 });
    const after = input({ lastExportAt: ago(DAY), lastSavedAt: ago(0), newSinceBackup: 17 });
    const fp = (i: BackupNudgeInput) => nudgeFingerprint(i, backupNudge(i, NOW)!);
    expect(fp(before)).toBe(fp({ ...before }));
    expect(fp(before)).not.toBe(fp(after));
  });

  it("done-step copy", () => {
    expect(sinceLastBackupLine(12, ago(DAY))).toMatch(/^You've added 12 transactions since your last backup \(.+\)\.$/);
    expect(backupReadyLine("ikid-backup-2026-12-21.json")).toBe(
      "Backup file ready: ikid-backup-2026-12-21.json. Check it's in your Downloads, then keep a copy off this device, " +
      "for example on a USB stick or in your own cloud storage.",
    );
  });
});

describe("countNewSinceBackup", () => {
  const row = (createdAt: unknown): Row => ({ id: 1, createdAt });
  it("counts rows created after the backup, or all of them with none", () => {
    const rows = [row(new Date(ago(3 * DAY))), row(new Date(ago(DAY))), row(ago(1000))];
    expect(countNewSinceBackup(rows, null)).toBe(3);
    expect(countNewSinceBackup(rows, ago(2 * DAY))).toBe(2);
    expect(countNewSinceBackup(rows, ago(0))).toBe(0);
  });
  it("a row with no creation time isn't counted against an existing backup", () => {
    expect(countNewSinceBackup([row(undefined)], ago(DAY))).toBe(0);
    expect(countNewSinceBackup([row(undefined)], null)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Through the in-browser API
// ---------------------------------------------------------------------------

type Status = { counts: { transactions: number }; browserStorage: BrowserStorageStatus };
const status = () => handle("GET", "/api/demo/status", undefined) as Promise<Status>;
const exportDoc = () => handle("GET", "/api/settings/export.json", undefined) as Promise<{ exportedAt: string }>;

async function importCsv(name: string, csv: string): Promise<number> {
  const f = new FormData();
  f.append("file", new File([csv], name, { type: "text/csv" }));
  const p = (await handle("POST", "/api/imports/preview", f)) as {
    rows: { date: string; description: string; amount: number; suggestedCategoryId: number | null }[];
  };
  const res = (await handle("POST", "/api/imports/commit", {
    filename: name, fileType: "csv", accountId: null,
    rows: p.rows.map((r) => ({ ...r, categoryId: r.suggestedCategoryId })),
  })) as { created: number };
  return res.created;
}

const STMT = readFileSync(path.resolve(__dirname, "../../../docs/reviews/2026-12-no-install-app/stmt.csv"), "utf8");
const DEC = "Date,Description,Amount\n2026-12-01,STARBUCKS #77,-4.50\n2026-12-02,SAFEWAY #9,-61.20\n";

/** A fake `navigator.storage` that records every call. */
function stubStorage(persisted = false) {
  const storage = {
    persisted: vi.fn(async () => persisted),
    persist: vi.fn(async () => true),
  };
  vi.stubGlobal("navigator", { storage });
  return storage;
}

let backend: ReturnType<typeof memoryBackend>;
beforeEach(() => {
  backend = memoryBackend();
  setPersistBackend(backend);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("status: newSinceBackup and persisted", () => {
  it("counts every imported transaction before a backup, none right after, and the next import's after", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    expect((await status()).browserStorage.newSinceBackup).toBe(0);
    const created = await importCsv("stmt.csv", STMT);
    expect(created).toBeGreaterThan(0);
    expect((await status()).browserStorage).toMatchObject({ newSinceBackup: created, lastExportAt: null });

    await exportDoc();
    expect((await status()).browserStorage.newSinceBackup).toBe(0);

    await new Promise((r) => setTimeout(r, 5)); // a later millisecond than the backup
    const more = await importCsv("dec.csv", DEC);
    expect(more).toBe(2);
    expect((await status()).browserStorage.newSinceBackup).toBe(2);
  }, slow(30_000));

  it("a transaction added by hand counts as new too", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await exportDoc();
    await new Promise((r) => setTimeout(r, 5));
    await handle("POST", "/api/transactions", { date: "2026-12-03", description: "Cash", amount: -20 });
    expect((await status()).browserStorage.newSinceBackup).toBe(1);
  });

  it("persisted reports the browser's answer, or null where it can't say", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    vi.stubGlobal("navigator", {});
    expect((await status()).browserStorage.persisted).toBeNull();
    stubStorage(true);
    expect((await status()).browserStorage.persisted).toBe(true);
    expect(await storagePersisted()).toBe(true);
  });

  it("the backup time stays out of the backup file", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await exportDoc();
    const doc = (await handle("GET", "/api/settings/export.json", undefined)) as { data: { settings: Record<string, string> } };
    expect(Object.keys(doc.data.settings)).not.toContain(LAST_EXPORT_KEY);
  });
});

describe("asking the browser to keep the data", () => {
  it("is never done by starting, importing, saving or backing up on their own", async () => {
    const storage = stubStorage();
    await handle("POST", "/api/demo/start-own", undefined);
    await importCsv("stmt.csv", STMT);
    await flush();
    await exportDoc();
    await flush();
    await status();
    expect(backend.saves).toBeGreaterThan(0);
    expect(storage.persist).not.toHaveBeenCalled();
  }, slow(30_000));

  it("is done by the click's helper, once, and not again when already granted", async () => {
    let storage = stubStorage(false);
    expect(await requestDurableStorage()).toBe(true);
    expect(storage.persist).toHaveBeenCalledTimes(1);
    storage = stubStorage(true);
    expect(await requestDurableStorage()).toBe(true);
    expect(storage.persist).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", {});
    expect(await requestDurableStorage()).toBe(false);
  });

  it("'Save a backup file' asks first, then downloads (source check: no DOM in these tests)", () => {
    const src = readFileSync(path.resolve(__dirname, "../../../client/src/lib/browserBackup.ts"), "utf8");
    const body = src.slice(src.indexOf("export async function saveBackupFile"));
    expect(body.indexOf("requestDurableStorage()")).toBeGreaterThan(-1);
    expect(body.indexOf("requestDurableStorage()")).toBeLessThan(body.indexOf("downloadBrowserBackup()"));
    const store = readFileSync(path.resolve(__dirname, "../../../client/src/demo/store.ts"), "utf8");
    expect(store).not.toMatch(/requestDurableStorage\(/);
  });
});

describe("recording the backup time with another tab open", () => {
  it("a stale tab picks up the other tab's save, and its backup time is kept", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await importCsv("stmt.csv", STMT);
    await flush();

    // The other tab saves a goal on top of what's stored, behind this tab's back.
    const now = (await backend.load()) as Snapshot<{ goal: Row[] }>;
    const store = structuredClone(now.store);
    store.goal.push({ id: now.nextId + 1, name: "FROM THE OTHER TAB" });
    const outcome = await backend.save(
      { ...now, nextId: now.nextId + 1, generation: (now.generation ?? 0) + 1, store }, now.generation ?? 0,
    );
    expect(outcome.ok).toBe(true);

    const doc = await exportDoc();
    await flush();

    // The backup time reached storage, on top of the other tab's save…
    const stored = (await backend.load()) as Snapshot<{ goal: Row[]; setting: Row[] }>;
    expect(stored.store.setting.find((s) => s.key === LAST_EXPORT_KEY)?.value).toBe(doc.exportedAt);
    expect(stored.store.goal.map((g) => g.name)).toContain("FROM THE OTHER TAB");
    // …and the backup file holds the other tab's data too.
    expect((doc as unknown as { data: { goals: { name: string }[] } }).data.goals.map((g) => g.name))
      .toContain("FROM THE OTHER TAB");

    // A fresh page opens with it.
    setPersistBackend(backend);
    expect((await status()).browserStorage).toMatchObject({ lastExportAt: doc.exportedAt, newSinceBackup: 0 });
  }, slow(30_000));

  it("read-only refuses a backup and writes nothing", async () => {
    await backend.put({ version: 999, savedAt: ago(0), nextId: 0, generation: 1, store: {} });
    const savesBefore = backend.saves;
    await expect(exportDoc()).rejects.toMatchObject({ status: 409 });
    await flush();
    expect(backend.saves).toBe(savesBefore);
  });

  it("before the first choice, a backup saves nothing", async () => {
    expect((await status()).browserStorage.firstRun).toBe(true);
    await exportDoc();
    await flush();
    expect(await backend.load()).toBeNull();
  });
});
