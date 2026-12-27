/**
 * Locked backup files (phase3-spec §3 J10), for the screens of both builds.
 *
 * A locked file is opened here, in the page, with the phrase it was saved
 * under or its recovery code — the same lock maths the browser app uses
 * (@engine/lockCore). The installed app then sends the plain export to its
 * own server, exactly as for an unlocked file: the secret never leaves the
 * page, and the server refuses a locked file sent as it is.
 *
 * The browser app doesn't use `openLockedBackup`: its store opens the file
 * itself (demo/backup.ts `restoreLockedBackup`), so it can take on the
 * file's lock and save the restored data locked.
 */
import { unlockExport, type LockSecret } from "@engine/lockCore.js";
import {
  LOCKED_FILE_DAMAGED, LOCKED_FILE_NEWER, LOCKED_FILE_WRONG_CODE, LOCKED_FILE_WRONG_PHRASE,
} from "./lockCopy";

import { LOCKED_EXPORT_FORMAT } from "@engine/backupFileCheck.js";

export { looksLikeLockedBackupFile } from "@engine/backupFileCheck.js";

/**
 * The browser app's backup file name: `ikid-backup-2026-12-22.json`, or
 * `ikid-backup-2026-12-22-locked.json` for a locked backup (App lock on),
 * so which is which shows in Downloads and iCloud.
 */
export function backupFilename(doc: unknown, at: Date = new Date()): string {
  const locked = !!doc && typeof doc === "object" && (doc as { format?: unknown }).format === LOCKED_EXPORT_FORMAT;
  return `ikid-backup-${at.toISOString().slice(0, 10)}${locked ? "-locked" : ""}.json`;
}

/** What to tell the person when a locked file didn't open. */
export function lockedFileProblem(
  out: { reason: "wrongSecret" } | { reason: "damaged" | "newer"; message?: string },
  secret: LockSecret,
): string {
  if (out.reason === "wrongSecret") return "phrase" in secret ? LOCKED_FILE_WRONG_PHRASE : LOCKED_FILE_WRONG_CODE;
  if ("message" in out && out.message) return out.message;
  return out.reason === "newer" ? LOCKED_FILE_NEWER : LOCKED_FILE_DAMAGED;
}

/**
 * Open a locked backup file to its export document, or say why it won't
 * open. Nothing else is kept: not the secret, not the key.
 */
export async function openLockedBackup(
  raw: unknown,
  secret: LockSecret,
): Promise<{ ok: true; doc: unknown } | { ok: false; message: string }> {
  const out = await unlockExport(raw, secret);
  if (out.ok) return { ok: true, doc: out.payload };
  return { ok: false, message: lockedFileProblem(out, secret) };
}

/** The opened document as a file, for the installed app's usual restore upload. */
export function plainBackupFile(doc: unknown, name: string): File {
  return new File([JSON.stringify(doc)], name.replace(/-locked(\.json)?$/i, "$1") || "backup.json", {
    type: "application/json",
  });
}
