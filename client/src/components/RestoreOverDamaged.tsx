/**
 * "Restore a backup file" on the read-only notice, when the saved data is
 * damaged (`unreadable`). The damaged wording tells people to do this, and
 * nothing else can be changed while read-only, so the notice offers it
 * itself: the same steps as Settings' restore — pick the file, "Replace
 * everything?", then "This backup is locked" for a locked file.
 *
 * Replace only: there is nothing readable to add to. The in-browser store
 * keeps the damaged record aside, exactly as stored, before it writes the
 * backup's data (demo/store.ts `replaceUnreadableData`). Never offered for
 * data from a newer build: that data is fine, the page is just out of date.
 */
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { looksLikeBackupFile } from "@engine/backupFileCheck.js";
import { api } from "../lib/api";
import { lockApi } from "../lib/appLock";
import { announceDataChanged } from "../lib/browserBackup";
import { setFlash } from "../lib/flash";
import { lockedFileProblem, looksLikeLockedBackupFile } from "../lib/lockedBackup";
import { restoredLockedLine, restoredLockOffLine } from "../lib/lockCopy";
import { openRestored as openRestoredHere } from "../lib/openRestored";
import { NOT_A_BACKUP, replaceConfirmCopy, restoredLine } from "../lib/settingsCopy";
import LockedBackupDialog, { type LockedFileSecret } from "./LockedBackupDialog";
import { ConfirmDialog } from "./ui";

export const RESTORE_OVER_DAMAGED_LABEL = "Restore a backup file";

export default function RestoreOverDamaged() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Picked and checked: asked "Replace everything?" next. */
  const [replacing, setReplacing] = useState<{ file: File; locked: unknown | null } | null>(null);
  /** A locked file, after the replace was confirmed: its phrase or code next. */
  const [asking, setAsking] = useState<{ name: string; raw: unknown } | null>(null);

  // Cancelled at either step: focus goes back to the picker.
  const input = useRef<HTMLInputElement>(null);
  const [dialogClosed, setDialogClosed] = useState(0);
  useEffect(() => {
    if (dialogClosed) input.current?.focus({ preventScroll: true });
  }, [dialogClosed]);
  const cancelled = () => setDialogClosed((n) => n + 1);

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = ""; // let the same file be chosen twice
    if (!f) return;
    setError(null);
    let text: string | null = null;
    try {
      text = await f.text();
    } catch {
      /* unreadable: same answer as a wrong file */
    }
    if (text == null || !looksLikeBackupFile(text)) {
      setError(NOT_A_BACKUP);
      return;
    }
    setReplacing({ file: f, locked: looksLikeLockedBackupFile(text) ? (JSON.parse(text) as unknown) : null });
  }

  async function confirmed() {
    const picked = replacing;
    setReplacing(null);
    if (!picked) return;
    if (picked.locked != null) {
      setAsking({ name: picked.file.name, raw: picked.locked });
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", picked.file);
      const r = await api.upload<{ summary: Record<string, number>; lockOff?: boolean }>("/api/settings/import.json?mode=replace", form);
      // Onto the dashboard with the restored data, as after Settings' restore.
      const line = restoredLine(r.summary.transactions ?? 0, picked.file.name);
      setFlash(r.lockOff ? restoredLockOffLine(line) : line);
      announceDataChanged();
      window.location.hash = "#/";
      window.location.reload();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function openLocked(secret: LockedFileSecret): Promise<string | null> {
    if (!asking) return null;
    const out = await (await lockApi()).restoreLockedBackup(asking.raw, secret, "replace");
    if (out.ok) {
      const line = restoredLine(out.summary.transactions ?? 0, asking.name);
      setAsking(null);
      if (out.choosePhrase && "recoveryCode" in secret) openRestoredHere(line, secret.recoveryCode);
      else openRestoredHere(out.adopted ? restoredLockedLine(line) : line);
      return null;
    }
    if (out.reason === "wrongSecret" || out.reason === "damaged" || out.reason === "newer") return lockedFileProblem(out, secret);
    setAsking(null);
    setError(out.reason === "otherTab"
      ? "Ikid was changed in another tab just now, so nothing was restored. Try again."
      : out.reason === "failed" ? `Nothing was restored: ${out.error}` : out.message);
    return null;
  }

  const copy = replacing ? replaceConfirmCopy(replacing.file.name) : null;
  return (
    <>
      <label
        className={`btn-ghost shrink-0 cursor-pointer !py-1 text-xs focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2 ${busy ? "pointer-events-none opacity-50" : ""}`}
      >
        {busy ? "Restoring…" : RESTORE_OVER_DAMAGED_LABEL}
        <input ref={input} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void pick(e)} disabled={busy} />
      </label>
      {error && <p role="alert" className="basis-full font-bold text-slate-700 dark:text-slate-300">{error}</p>}
      {replacing && copy && (
        <ConfirmDialog
          title={copy.title}
          body={copy.body}
          confirmLabel={copy.confirmLabel}
          danger
          onConfirm={() => void confirmed()}
          onCancel={() => { setReplacing(null); cancelled(); }}
        />
      )}
      {asking && (
        <LockedBackupDialog
          onOpen={openLocked}
          onCancel={() => { setAsking(null); cancelled(); }}
        />
      )}
    </>
  );
}
