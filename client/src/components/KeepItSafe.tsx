/**
 * "Keep a copy somewhere safe": the browser build's import done step.
 *
 * The moment someone has just put real statements into Ikid is the moment a
 * backup file means something to them, so it is offered there rather than
 * left to a banner they learn to ignore. "Save a backup file" is also the
 * only place the browser is asked to keep this site's data (see
 * lib/durableStorage.ts).
 *
 * Browser build, own data only. The installed build's done step is unchanged.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import type { BrowserStorageStatus } from "@shared/demo";
import { saveBackupFile } from "../lib/browserBackup";
import { dismissNudgeUntilChange, backupReadyLine, sinceLastBackupLine } from "../lib/backupNudge";
import { ErrorNote } from "./ui";
import { KEEP_IT_SAFE_LOCK_LINE, KEEP_IT_SAFE_LOCK_LINK, LOCK_CARD_PATH } from "../lib/lockCopy";

/**
 * "Sharing this device? Turn on App lock", linking straight to the App lock
 * card in Settings — Settings itself is behind the menu, and a line that only
 * said "in Settings" left people to find it. Only while the lock is off.
 */
function LockOffer({ storage, onLeave }: { storage: BrowserStorageStatus; onLeave?: () => void }) {
  if (storage.lock !== "off") return null;
  return (
    <p className="text-slate-600 dark:text-slate-400">
      {KEEP_IT_SAFE_LOCK_LINE}{" "}
      <Link
        to={LOCK_CARD_PATH}
        onClick={onLeave}
        className="tap-size inline-flex min-h-[24px] items-center py-1 font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-400"
      >
        {KEEP_IT_SAFE_LOCK_LINK}
      </Link>
    </p>
  );
}

/**
 * Whether the done step offers a backup at all: always on a first import (no
 * backup yet), otherwise only when there's something new since the last one.
 */
export function keepItSafeOffers(hadBackup: boolean, storage: BrowserStorageStatus): boolean {
  if (!hadBackup) return true;
  return (storage.newSinceBackup ?? 0) > 0 && !!storage.lastExportAt;
}

export function KeepItSafe({ hadBackup, storage, onSettled, onLeave }: {
  /** Whether a backup file existed before this import. */
  hadBackup: boolean;
  storage: BrowserStorageStatus;
  /** The offer was taken (file saved) or turned down ("Not now"). */
  onSettled?: () => void;
  /** Following the App lock link: close what this is shown in. */
  onLeave?: () => void;
}) {
  const [state, setState] = useState<"offer" | "saving" | "dismissed">("offer");
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setState("saving");
    setError(null);
    try {
      setSaved(await saveBackupFile());
      onSettled?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setState("offer");
    }
  }

  if (state === "dismissed") return null;

  if (saved) {
    // The lock line stays: a backup saved is when "who else uses this device?" still matters.
    return (
      <div className="space-y-2 text-left text-sm">
        <div role="status" className="rounded-surface border border-emerald-300 bg-emerald-50 p-3 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
          <span aria-hidden="true">✓ </span>{backupReadyLine(saved)}
        </div>
        {!hadBackup && <LockOffer storage={storage} onLeave={onLeave} />}
      </div>
    );
  }

  const busy = state === "saving";
  const saveButton = (
    <button className="btn-primary" onClick={save} disabled={busy}>
      {busy ? "Preparing…" : "Save a backup file"}
    </button>
  );

  if (!keepItSafeOffers(hadBackup, storage)) return null;
  if (hadBackup) {
    const n = storage.newSinceBackup ?? 0;
    if (!storage.lastExportAt) return null;
    return (
      <div className="space-y-2 text-sm">
        <p className="text-slate-700 dark:text-slate-300">{sinceLastBackupLine(n, storage.lastExportAt)}</p>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-center">{saveButton}</div>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="keep-it-safe-title"
      className="space-y-2 rounded-surface border border-emerald-300 p-3 text-left text-sm dark:border-emerald-800"
    >
      <h3 id="keep-it-safe-title" className="font-semibold">Keep a copy somewhere safe</h3>
      <p className="text-slate-700 dark:text-slate-300">
        Ikid keeps your data only in this browser on this device. If the browser's data is cleared, or this
        device is lost, it's gone, unless you have a backup file.
      </p>
      {/* The lock is offered here, once there's data, and in Settings — never before (spec §2). */}
      <LockOffer storage={storage} onLeave={onLeave} />
      {error && <ErrorNote message={error} />}
      <div className="flex flex-wrap justify-end gap-2">
        <button className="btn-ghost" onClick={() => { dismissNudgeUntilChange(); setState("dismissed"); onSettled?.(); }} disabled={busy}>Not now</button>
        {saveButton}
      </div>
    </section>
  );
}
