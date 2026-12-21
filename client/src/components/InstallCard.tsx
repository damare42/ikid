/**
 * "Keep Ikid one tap away": the browser app's offer to be installed.
 *
 *  - `InstallCard` — a row under the top bar, after the first import (rules
 *    in lib/installPrompt.ts). Chrome, Edge and Android get the browser's own
 *    Install dialog; iOS gets the Share, then Add to Home Screen steps.
 *  - `InstallFirst` — iOS, on the welcome screen: the same steps, offered
 *    before any data goes in, since a Home Screen app keeps its own data.
 *
 * `app` build only; renders nothing anywhere else. The pictures are inline
 * SVG drawn with `currentColor`: no image files, nothing that needs a style
 * attribute (the page's Content-Security-Policy allows neither).
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  BACKUP_REMINDER_EVENT, IMPORT_DIALOG_EVENT, isBackupReminderShown, isImportDialogOpen,
} from "../lib/appEvents";
import { saveBackupFile } from "../lib/browserBackup";
import { BUILD } from "../lib/build";
import { onIos, runningStandalone, installOffer } from "../lib/installOffer";
import { INSTALL_COPY, offerInstallFirst, showInstallCard } from "../lib/installPrompt";
import { ErrorNote } from "./ui";

/** Safari's Share symbol: a box with an arrow leaving it. */
function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M8 9H6a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V10a1 1 0 0 0-1-1h-2" />
      <path d="M12 3v12" />
      <path d="M8.5 6.5 12 3l3.5 3.5" />
    </svg>
  );
}

/** The Add to Home Screen symbol: a rounded square with a plus. */
function AddIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}

/** The Ikid icon arriving on the Home Screen. */
function DoneIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Share, then Add to Home Screen, then Add — one picture each, no screenshots. */
export function IosSteps() {
  const steps = [
    { icon: <ShareIcon />, text: <>Tap <b>Share</b> in Safari. (Don't see it? Tap <b>⋯</b> first.)</> },
    { icon: <AddIcon />, text: <>Choose <b>Add to Home Screen</b>.</> },
    { icon: <DoneIcon />, text: <>Tap <b>Add</b>. Ikid is now on your Home Screen.</> },
  ];
  return (
    <ol className="flex flex-col gap-2" aria-label="How to add Ikid to your Home Screen">
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-3">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-chrome border border-slate-300 bg-white text-brand-700 dark:border-slate-600 dark:bg-slate-800 dark:text-brand-400">
            {s.icon}
          </span>
          <span><span className="sr-only">Step {i + 1}: </span>{s.text}</span>
        </li>
      ))}
    </ol>
  );
}

function useWindowFlag(event: string, read: () => boolean): boolean {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const sync = () => setValue(read());
    sync();
    window.addEventListener(event, sync);
    return () => window.removeEventListener(event, sync);
  }, [event, read]);
  return value;
}

export default function InstallCard() {
  // Re-read on every change the offer announces (event held, answer given).
  useSyncExternalStore(installOffer.subscribe, installOffer.version);
  const importDialogOpen = useWindowFlag(IMPORT_DIALOG_EVENT, isImportDialogOpen);
  const backupReminderShown = useWindowFlag(BACKUP_REMINDER_EVENT, isBackupReminderShown);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (BUILD !== "app") return null;
  const state = installOffer.state();
  const way = installOffer.way();
  if (!showInstallCard({ state, way, importDialogOpen, backupReminderShown })) return null;

  async function install() {
    setBusy(true);
    try {
      await installOffer.install();
    } finally {
      setBusy(false);
    }
  }

  async function saveBackup() {
    setBusy(true);
    setError(null);
    try {
      setSaved(await saveBackupFile());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const notNow = (
    <button className="btn-ghost tap-size shrink-0" onClick={() => installOffer.notNow()} disabled={busy}>
      Not now
    </button>
  );

  return (
    <div className="no-print border border-brand-600 bg-brand-50 px-4 py-3 dark:border-brand-400 dark:bg-slate-900">
      <section
        aria-labelledby="install-card-title"
        className="mx-auto flex w-full max-w-[1200px] flex-col gap-2 text-sm text-slate-700 dark:text-slate-300"
      >
        {way === "prompt" ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 basis-64">
              <b id="install-card-title" className="text-slate-900 dark:text-slate-50">{INSTALL_COPY.title}.</b>{" "}
              {INSTALL_COPY.promptBody}
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <button className="btn-primary tap-size" onClick={() => void install()} disabled={busy}>
                Install
              </button>
              {notNow}
            </div>
          </div>
        ) : (
          <>
            <p>
              <b id="install-card-title" className="text-slate-900 dark:text-slate-50">{INSTALL_COPY.title}.</b>{" "}
              {INSTALL_COPY.iosBody}
            </p>
            <p>{INSTALL_COPY.iosReason}</p>
            <IosSteps />
            <p>{INSTALL_COPY.iosMoveData}</p>
            {saved && <p role="status" className="font-semibold text-emerald-800 dark:text-emerald-300">✓ Backup file ready: {saved}.</p>}
            {error && <ErrorNote message={error} />}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {notNow}
              <button className="btn-primary tap-size" onClick={() => void saveBackup()} disabled={busy}>
                {busy ? "Preparing…" : "Save a backup file"}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/**
 * iOS, welcome screen: "Add to Home Screen first", before any data goes in.
 * Quiet — a link that opens the steps — since it's advice, not a step.
 */
export function InstallFirst() {
  const [open, setOpen] = useState(false);
  if (!offerInstallFirst({ build: BUILD, ios: onIos(), standalone: runningStandalone() })) return null;
  return (
    <section className="text-sm text-slate-700 dark:text-slate-300">
      <button
        type="button"
        className="tap-size inline-flex items-center gap-2 text-left font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-400"
        aria-expanded={open}
        aria-controls="install-first-steps"
        onClick={() => setOpen((o) => !o)}
      >
        <ShareIcon />
        {INSTALL_COPY.installFirstLink}
      </button>
      {open && (
        <div
          id="install-first-steps"
          className="mt-2 flex flex-col gap-3 rounded-surface border border-slate-300 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900"
        >
          <p>{INSTALL_COPY.iosReason} {INSTALL_COPY.iosBeforeData}</p>
          <IosSteps />
          <p>Then open Ikid from your Home Screen and start there.</p>
        </div>
      )}
    </section>
  );
}
