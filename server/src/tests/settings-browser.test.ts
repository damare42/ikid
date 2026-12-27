/**
 * Settings for someone using Ikid in a browser (Phase 1, item 11).
 *
 *  - The words on the page (client/src/lib/settingsCopy.ts) keep to the
 *    glossary: "backup file", never "JSON" or "export"; "sample data", never
 *    "demo".
 *  - Restoring a backup file doesn't leave a reminder to save one: after a
 *    replace, the file *is* the last backup, and restored transactions
 *    don't count as new.
 *  - The in-browser API says "this browser", never "demo", where it names
 *    the data.
 *  - Settings and the sample data card ask with dialogs, not `confirm()`.
 *  - Restore checks the file is a backup file before asking to replace
 *    anything, and says the welcome screen's words when it isn't.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import {
  LAST_EXPORT_KEY, handle, memoryBackend, setPersistBackend,
} from "../../../client/src/demo/index.js";
import { backupNudge } from "../../../client/src/lib/backupNudge.js";
import { EXPORT_FORMAT, looksLikeBackupFile } from "../services/backupFileCheck.js";
import { EXPORT_FORMAT as EXPORT_SERVICE_FORMAT } from "../services/exportService.js";
import {
  MERGE_HELP, MERGE_LABEL, NOT_A_BACKUP, NOT_A_BACKUP_IN_SETTINGS, REFUSED_LINE, REMOVED_BY_LINE, STORED_LINE, TRY_SAMPLE_CONFIRM, backupStatusLine,
  keptLine, mergedLine, replaceConfirmCopy, restoredLine, sampleCardKind, storageSizeLine, unsavedWarning,
} from "../../../client/src/lib/settingsCopy.js";
import type { ExportDocument } from "../services/exportService.js";

type Storage = { lastExportAt: string | null; lastSavedAt: string | null; newSinceBackup: number };
type Status = { isDemo: boolean; counts: { transactions: number }; browserStorage: Storage };
const status = () => handle("GET", "/api/demo/status", undefined) as Promise<Status>;
const exportDoc = async () =>
  JSON.parse(JSON.stringify(await handle("GET", "/api/settings/export.json", undefined))) as ExportDocument;
const restore = (doc: unknown, mode: "merge" | "replace") => {
  const f = new FormData();
  f.append("file", new File([JSON.stringify(doc)], "ikid-backup-2026-12-20.json", { type: "application/json" }));
  return handle("POST", `/api/settings/import.json?mode=${mode}`, f) as Promise<{
    summary: { transactions: number; duplicateTransactions: number };
  }>;
};
const nudgeFor = (s: Status) => backupNudge({ transactions: s.counts.transactions, storage: s.browserStorage }, new Date());

async function importCsv(filename: string, csv: string) {
  const f = new FormData();
  f.append("file", new File([csv], filename, { type: "text/csv" }));
  const p = (await handle("POST", "/api/imports/preview", f)) as { rows: { suggestedCategoryId: number | null }[] };
  await handle("POST", "/api/imports/commit", {
    filename, fileType: "csv", accountId: null,
    rows: p.rows.map((r) => ({ ...r, categoryId: r.suggestedCategoryId })),
  });
}
const OCT = "Date,Description,Amount\n2026-10-01,STARBUCKS #12,-5.75\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00";
const NOV = "Date,Description,Amount\n2026-11-04,SHELL OIL 5521,-41.00\n2026-11-05,NETFLIX.COM,-15.49";

/** A backup file of three October transactions, made in another browser. */
async function octoberBackup() {
  setPersistBackend(memoryBackend());
  await handle("POST", "/api/demo/start-own", undefined);
  await importCsv("oct.csv", OCT);
  return exportDoc();
}

beforeEach(() => {
  setPersistBackend(memoryBackend());
});

describe("restoring a backup file and the backup reminder", () => {
  it("after a replace, the file is the last backup and nothing counts as new", async () => {
    const doc = await octoberBackup();
    setPersistBackend(memoryBackend()); // a new phone
    await handle("POST", "/api/demo/start-own", undefined);
    await importCsv("nov.csv", NOV); // something here, never backed up
    expect(nudgeFor(await status())?.kind).toBe("never");

    const r = await restore(doc, "replace");
    expect(r.summary.transactions).toBe(3);
    const s = await status();
    expect(s.browserStorage.lastExportAt).toBe(doc.exportedAt);
    expect(s.browserStorage.newSinceBackup).toBe(0);
    expect(nudgeFor(s)).toBeNull();
  }, slow(30_000));

  it("the last-backup time is still left out of the next backup file", async () => {
    const doc = await octoberBackup();
    setPersistBackend(memoryBackend());
    await restore(doc, "replace");
    const again = await exportDoc();
    expect(again.data.settings[LAST_EXPORT_KEY]).toBeUndefined();
    expect(again.data.transactions).toEqual(doc.data.transactions);
  }, slow(30_000));

  it("a transaction added after a replace restore counts as new", async () => {
    const doc = await octoberBackup();
    setPersistBackend(memoryBackend());
    await restore(doc, "replace");
    await importCsv("nov.csv", NOV);
    const s = await status();
    expect(s.browserStorage.newSinceBackup).toBe(2);
    expect(nudgeFor(s)?.kind).toBe("new");
  }, slow(30_000));

  it("a file with an unreadable date still counts as a backup made now", async () => {
    const doc = await octoberBackup();
    setPersistBackend(memoryBackend());
    const before = Date.now();
    await restore({ ...doc, exportedAt: "not a date" }, "replace");
    const s = await status();
    expect(Date.parse(s.browserStorage.lastExportAt!)).toBeGreaterThanOrEqual(before);
    expect(s.browserStorage.newSinceBackup).toBe(0);
  }, slow(30_000));

  it("a merge keeps this browser's last backup; the added transactions don't count as new", async () => {
    const doc = await octoberBackup();
    setPersistBackend(memoryBackend());
    await handle("POST", "/api/demo/start-own", undefined);
    await importCsv("nov.csv", NOV);
    const mine = await exportDoc(); // this browser's own backup

    // The file was made after this browser's backup, and before it.
    for (const exportedAt of [new Date(Date.now() + 60_000).toISOString(), "2026-01-01T00:00:00.000Z"]) {
      const r = await restore({ ...doc, exportedAt }, "merge");
      const s = await status();
      expect(s.browserStorage.lastExportAt).toBe(mine.exportedAt);
      expect(s.browserStorage.newSinceBackup).toBe(0);
      expect(nudgeFor(s)).toBeNull();
      if (r.summary.transactions > 0) expect(r.summary.transactions).toBe(3);
    }
    expect((await status()).counts.transactions).toBe(5);
  }, slow(30_000));

  it("a merge into a browser that was never backed up still says so", async () => {
    // What was here before isn't in any file, so the reminder is right.
    const doc = await octoberBackup();
    setPersistBackend(memoryBackend());
    await handle("POST", "/api/demo/start-own", undefined);
    await importCsv("nov.csv", NOV);
    await restore(doc, "merge");
    const s = await status();
    expect(s.browserStorage.lastExportAt).toBeNull();
    expect(nudgeFor(s)?.kind).toBe("never");
  }, slow(30_000));

  it("adding a backup file to the sample data is refused, in plain words", async () => {
    const doc = await octoberBackup();
    setPersistBackend(memoryBackend());
    await handle("POST", "/api/demo/load", undefined);
    await expect(restore(doc, "merge")).rejects.toThrow(/sample data.*Restore from a backup file/);
  }, slow(30_000));
});

describe("the in-browser API names the data without saying demo", () => {
  it("profiles and sign-in status say 'this browser'", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    const profiles = await handle("GET", "/api/profiles", undefined);
    const auth = await handle("GET", "/api/auth/status", undefined);
    expect((profiles as { active: string }).active).toBe("this browser");
    expect(JSON.stringify(profiles)).not.toMatch(/demo/i);
    expect(JSON.stringify(auth)).not.toMatch(/demo/i);
  });

  it("an import over the sample data says sample data", async () => {
    await handle("POST", "/api/demo/load", undefined);
    const f = new FormData();
    f.append("file", new File([OCT], "oct.csv", { type: "text/csv" }));
    await expect(handle("POST", "/api/imports/preview", f)).rejects.toThrow(/showing sample data/);
  }, slow(30_000));
});

describe("Settings copy (browser build)", () => {
  it("the first line says where the data is and when it was last backed up", () => {
    expect(backupStatusLine(null)).toBe("Stored in this browser on this device · No backup yet");
    expect(backupStatusLine("garbage")).toMatch(/No backup yet$/);
    expect(backupStatusLine("2026-12-20T10:00:00.000Z")).toMatch(/^Stored in this browser on this device · Last backup .*2026/);
  });

  it("the replace dialog names the file and warns about unsaved transactions", () => {
    const c = replaceConfirmCopy("ikid-backup-2026-12-20.json");
    expect(c.title).toBe("Replace everything with this backup?");
    expect(c.body).toContain("replaced with what's in ikid-backup-2026-12-20.json");
    expect(c.body).toContain("This can't be undone.");
    expect(c.confirmLabel).toBe("Replace everything");
    expect(unsavedWarning(10, 4)).toBe("You have 4 transactions that aren't in any backup yet.");
    expect(unsavedWarning(10, 1)).toBe("You have 1 transaction that isn't in any backup yet.");
    expect(unsavedWarning(10, 0)).toBeNull();
    expect(unsavedWarning(0, 4)).toBeNull();
  });

  it("after-restore messages never ask for a reload", () => {
    expect(restoredLine(15, "b.json")).toBe("Restored 15 transactions from b.json.");
    expect(mergedLine(2, 3, "b.json")).toBe("Added 2 transactions from b.json; 3 were already here.");
    expect(mergedLine(1, 1, "b.json")).toBe("Added 1 transaction from b.json; 1 was already here.");
    for (const line of [restoredLine(1, "x"), mergedLine(0, 0, "x")]) expect(line).not.toMatch(/reload/i);
  });

  it("'Kept by the browser' and the size row", () => {
    expect(keptLine(true)).toMatch(/^Yes\. The browser has agreed/);
    expect(keptLine(false)).toMatch(/^Not guaranteed\..*7 days without a visit\.$/);
    expect(keptLine(null)).toBe(keptLine(false));
    expect(storageSizeLine(null)).toBeNull();
    expect(storageSizeLine(undefined)).toBeNull();
    expect(storageSizeLine(2_345_678)).toBe("About 2.3 MB");
    expect(storageSizeLine(1_200)).toBe("About 0.1 MB");
  });

  it("uses the glossary's words", () => {
    const all = [
      MERGE_LABEL, MERGE_HELP, STORED_LINE, REMOVED_BY_LINE, REFUSED_LINE, keptLine(true), keptLine(false),
      TRY_SAMPLE_CONFIRM.title, TRY_SAMPLE_CONFIRM.body, TRY_SAMPLE_CONFIRM.confirmLabel,
      ...Object.values(replaceConfirmCopy("my-backup")), unsavedWarning(3, 3)!, backupStatusLine(null),
    ].join("\n");
    expect(all).not.toMatch(/\bdemo\b|\bJSON\b|\bexport|IndexedDB|snapshot|SQLite|password/i);
  });

  it("the sample data card shows only when there's something to offer", () => {
    expect(sampleCardKind({ isDemo: true, canLoadHere: false })).toBe("sample");
    expect(sampleCardKind({ isDemo: false, canLoadHere: true })).toBe("empty");
    expect(sampleCardKind({ isDemo: false, canLoadHere: false })).toBeNull(); // own data
    expect(sampleCardKind({ isDemo: false, canLoadHere: false, browserStorage: { readOnly: {} } })).toBeNull();
  });
});

describe("restore: is it a backup file? asked before anything is replaced", () => {
  const CSV = "Date,Description,Amount\n2026-11-01,PAYROLL,3250.00\n";

  it("a real backup file passes", async () => {
    expect(looksLikeBackupFile(JSON.stringify(await octoberBackup()))).toBe(true);
    expect(EXPORT_FORMAT).toBe(EXPORT_SERVICE_FORMAT);
  });

  it("a bank statement, other JSON, or nothing doesn't", () => {
    expect(looksLikeBackupFile(CSV)).toBe(false);
    expect(looksLikeBackupFile("")).toBe(false);
    expect(looksLikeBackupFile("%PDF-1.7")).toBe(false);
    expect(looksLikeBackupFile("null")).toBe(false);
    expect(looksLikeBackupFile("[]")).toBe(false);
    expect(looksLikeBackupFile(JSON.stringify([{ format: EXPORT_FORMAT }]))).toBe(false);
    expect(looksLikeBackupFile('{"format":"something-else","version":1}')).toBe(false);
  });

  it("says the welcome screen's words, plus where statements go", () => {
    expect(NOT_A_BACKUP).toBe(
      "That file isn't an Ikid backup file. Backup files are named like ikid-backup-2026-12-20.json.",
    );
    expect(NOT_A_BACKUP_IN_SETTINGS).toBe(
      "That file isn't an Ikid backup file. Backup files are named like ikid-backup-2026-12-20.json. " +
        "To add a bank statement, use ↑ Import.",
    );
  });

  it("Settings checks the file before the Replace dialog opens; the welcome screen shares the words", () => {
    const read = (rel: string) => readFileSync(path.resolve(__dirname, "../../../client/src", rel), "utf8");
    const settings = read("pages/Settings.tsx");
    const pick = settings.slice(settings.indexOf("function pick("), settings.indexOf("const warning ="));
    const check = pick.indexOf("!looksLikeBackupFile(text)");
    expect(check).toBeGreaterThan(-1);
    expect(pick.indexOf("onError(NOT_A_BACKUP_IN_SETTINGS)")).toBeGreaterThan(check);
    expect(pick.indexOf("setReplacing(f)")).toBeGreaterThan(pick.indexOf("onError(NOT_A_BACKUP_IN_SETTINGS)"));
    expect(pick.indexOf('void restore(f, "merge")')).toBeGreaterThan(check);
    const start = read("pages/Start.tsx");
    expect(start).toMatch(/import \{[^}]*\bNOT_A_BACKUP\b[^}]*\} from "..\/lib\/settingsCopy"/);
    expect(start).not.toMatch(/const NOT_A_BACKUP =/);
  });
});

describe("dialogs, not confirm()", () => {
  const read = (rel: string) => readFileSync(path.resolve(__dirname, "../../../client/src", rel), "utf8");

  it("Settings and the sample data banner never call confirm()", () => {
    for (const f of ["pages/Settings.tsx", "components/DemoBanner.tsx"]) {
      expect(read(f), f).not.toMatch(/\bconfirm\(/);
    }
  });

  it("the browser build's Settings drops the old JSON wording and the reload prompt", () => {
    const settings = read("pages/Settings.tsx");
    expect(settings).not.toContain("Reload to see everything");
    expect(settings).not.toContain("Download a backup (JSON)");
    // The installed build keeps its labels.
    expect(settings).toContain("Export everything as JSON");
    expect(settings).toContain('<Card title="Security & Accounts">');
  });
});
