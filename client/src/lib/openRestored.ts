/**
 * After a backup file is restored in the browser app: open the restored
 * data in this tab, without reloading the page.
 *
 * A reload used to give every screen a fresh start. With App lock on it also
 * dropped the key the restore had just used, so a locked backup, opened with
 * its phrase or code a moment before, came back as a lock screen asking for
 * the phrase again — a dead end for someone who had only the code. Now the
 * app takes every screen down and puts them back on the restored data, much
 * as a reload would, while the store keeps holding the data unlocked (see
 * demo/backup.ts `restoreLockedBackup`).
 *
 * `recoveryCode`: the file's lock was taken on with its recovery code, so the
 * app asks for a new unlock phrase before anything else (spec §3 J4). The
 * code stays in this page's memory for that one step, as on the lock screen.
 */
import { setFlash } from "./flash";

export const RESTORED_EVENT = "ikid:restored";

export interface RestoredDetail {
  recoveryCode: string | null;
}

export function openRestored(message: string, recoveryCode: string | null = null): void {
  setFlash(message);
  window.dispatchEvent(new CustomEvent<RestoredDetail>(RESTORED_EVENT, { detail: { recoveryCode } }));
}
