import { useEffect, useRef, useState } from "react";
import type { DemoStatusDTO } from "@shared/demo";
import { IkidLogo } from "../components/Logo";
import { InstallFirst } from "../components/InstallCard";
import { api, ApiRequestError } from "../lib/api";
import { setFlash } from "../lib/flash";
import { focusLost } from "../lib/focus";
import { NOT_A_BACKUP, restoredLine } from "../lib/settingsCopy";
import { lockApi } from "../lib/appLock";
import { lockedFileProblem, looksLikeLockedBackupFile } from "../lib/lockedBackup";
import { restoredLockedLine } from "../lib/lockCopy";
import { openRestored } from "../lib/openRestored";
import LockedBackupDialog, { type LockedFileSecret } from "../components/LockedBackupDialog";

/**
 * The browser build's first screen: how do you want to start?
 *
 * A first visit used to drop the person straight into two years of invented
 * numbers, already saved, before they'd said what they came for. Now nothing
 * is saved until they choose here (see `firstRun` in demo/store.ts), and
 * each choice says in a line what it does.
 *
 * Every choice reloads the page afterwards, so every screen starts from the
 * data just chosen rather than from what was cached before it. Except where
 * this browser can't store anything (a private window): there a reload would
 * throw the choice away, so the app is told directly instead (`onChosen`).
 * A locked backup file is the other exception: the app reopens in place
 * (lib/openRestored.ts), so the key it was just opened with is kept.
 */
type Choice = "own" | "sample" | "backup";


export default function Start({ storageEnabled, onChosen }: {
  storageEnabled: boolean;
  /** Leave the welcome screen without reloading — for when nothing is stored. */
  onChosen: () => void;
}) {
  function openDashboard(): void {
    if (!storageEnabled) {
      onChosen();
      return;
    }
    window.location.hash = "#/";
    window.location.reload();
  }

  const [working, setWorking] = useState<Choice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // The buttons are disabled while a choice is under way, which drops focus
  // to <body>. If it's still there when a choice fails (a statement picked
  // instead of a backup), the message gets it, so it's heard and Tab goes on
  // from there.
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error && focusLost()) errorRef.current?.focus({ preventScroll: true });
  }, [error]);

  /**
   * Another tab may have made its choice while this one sat here. If so,
   * open what it chose instead of choosing over it.
   */
  async function stillFirstVisit(): Promise<boolean> {
    try {
      const s = await api.get<DemoStatusDTO>("/api/demo/status");
      if (s.browserStorage?.firstRun === false) {
        openDashboard();
        return false;
      }
    } catch {
      // Can't tell; the choice itself still refuses to write over another tab's save.
    }
    return true;
  }

  async function choose(choice: "own" | "sample") {
    setWorking(choice);
    setError(null);
    try {
      if (!(await stillFirstVisit())) return;
      await api.post(choice === "own" ? "/api/demo/start-own" : "/api/demo/load");
      openDashboard();
    } catch (e) {
      setError((e as Error).message);
      setWorking(null);
    }
  }

  /** A locked backup file picked: asked for its phrase or code before anything happens. */
  const [lockedFile, setLockedFile] = useState<{ name: string; raw: unknown } | null>(null);

  /** "I have a backup file", which opened the locked-backup dialog: focus goes back to it when it's cancelled. */
  const backupButton = useRef<HTMLButtonElement>(null);
  const [dialogClosed, setDialogClosed] = useState(0);
  useEffect(() => {
    if (dialogClosed) backupButton.current?.focus({ preventScroll: true });
  }, [dialogClosed]);

  /**
   * The phrase or code for a locked file (spec §3 J10): the file is opened
   * here, in the page, restored, and Ikid is locked with the same phrase
   * and code as the backup — and open, with the key just used, without a
   * reload that would ask for the phrase again (lib/openRestored.ts). Opened
   * with the code, a new unlock phrase comes first.
   */
  async function openLocked(secret: LockedFileSecret): Promise<string | null> {
    if (!lockedFile) return null;
    if (!(await stillFirstVisit())) return null;
    const out = await (await lockApi()).restoreLockedBackup(lockedFile.raw, secret, "replace");
    if (out.ok) {
      const line = restoredLine(out.summary.transactions ?? 0, lockedFile.name);
      if (out.choosePhrase && "recoveryCode" in secret) openRestored(line, secret.recoveryCode);
      else openRestored(out.adopted ? restoredLockedLine(line) : line);
      return null;
    }
    if (out.reason === "wrongSecret" || out.reason === "damaged" || out.reason === "newer") return lockedFileProblem(out, secret);
    setLockedFile(null);
    setError(out.reason === "otherTab"
      ? "Ikid was changed in another tab just now, so nothing was restored. Try again."
      : out.reason === "failed" ? `Nothing was restored: ${out.error}` : out.message);
    return null;
  }

  async function restore(file: File) {
    setWorking("backup");
    setError(null);
    try {
      if (!(await stillFirstVisit())) return;
      let text: string | null = null;
      try {
        text = await file.text();
      } catch {
        /* unreadable: the restore's own answer says so */
      }
      if (text != null && looksLikeLockedBackupFile(text)) {
        setLockedFile({ name: file.name, raw: JSON.parse(text) as unknown });
        setWorking(null);
        return;
      }
      const form = new FormData();
      form.append("file", file);
      const r = await api.upload<{ summary: { transactions: number } }>(
        "/api/settings/import.json?mode=replace",
        form,
      );
      const n = r.summary.transactions;
      setFlash(`Restored ${n.toLocaleString()} ${n === 1 ? "transaction" : "transactions"} from ${file.name}.`);
      openDashboard();
    } catch (e) {
      // A 400 is the file: not JSON, or not an Ikid backup. Anything else
      // (another tab got there first) says what happened in its own words.
      setError(e instanceof ApiRequestError && e.status === 400 ? NOT_A_BACKUP : (e as Error).message);
      setWorking(null);
    } finally {
      // Choosing the same file again should still fire a change.
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  const options: { key: Choice; title: string; body: string; onClick: () => void }[] = [
    {
      key: "own",
      title: "Start with my own data",
      body: "Begin empty and add a statement from your bank.",
      onClick: () => void choose("own"),
    },
    {
      key: "sample",
      title: "Try with sample data",
      body: "Look around two years of made-up numbers first. You can switch to your own later.",
      onClick: () => void choose("sample"),
    },
    {
      key: "backup",
      title: "I have a backup file",
      body: "Bring back data you saved from Ikid before.",
      onClick: () => fileInput.current?.click(),
    },
  ];

  return (
    <div className="min-h-screen bg-slate-100 px-5 py-10 dark:bg-slate-950">
      <main className="mx-auto flex w-full max-w-md flex-col gap-6">
        <IkidLogo height={36} />
        <div>
          <h1 className="font-heading text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
            Your money, on this device.
          </h1>
          <p className="mt-3 text-base text-slate-700 dark:text-slate-300">
            Ikid reads your bank statements right here and keeps everything in this browser. No account to
            create, nothing uploaded.
          </p>
        </div>

        {/* iOS: a Home Screen app keeps its own data, so this comes first. */}
        <InstallFirst />

        {!storageEnabled && (
          <p
            role="alert"
            className="rounded-surface border border-amber-600 bg-amber-50 px-4 py-3 text-sm text-slate-700 dark:border-amber-300 dark:bg-slate-900 dark:text-slate-300"
          >
            This browser won't keep anything you add (for example, a private window). You can look around,
            but it will be gone when you close the page.
          </p>
        )}

        {error && (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="rounded-surface border border-rose-600 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-400 dark:bg-slate-900 dark:text-rose-200"
          >
            {error}
          </p>
        )}

        <div className="flex flex-col gap-3">
          {options.map((o) => (
            <button
              key={o.key}
              ref={o.key === "backup" ? backupButton : undefined}
              type="button"
              onClick={o.onClick}
              disabled={working != null}
              aria-busy={working === o.key}
              className="min-h-[56px] w-full rounded-surface border border-slate-300 bg-white px-4 py-3 text-left transition-colors hover:border-brand-600 hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
            >
              <span className="block text-base font-bold text-slate-900 dark:text-slate-50">
                {working === o.key ? "Setting up…" : o.title}
              </span>
              <span className="mt-0.5 block text-sm text-slate-600 dark:text-slate-400">{o.body}</span>
            </button>
          ))}
          {lockedFile && (
            <LockedBackupDialog
              onOpen={openLocked}
              onCancel={() => { setLockedFile(null); setDialogClosed((n) => n + 1); }}
            />
          )}
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void restore(file);
            }}
          />
        </div>

        <footer className="text-sm text-slate-600 dark:text-slate-400">
          <p>
            <b className="text-slate-700 dark:text-slate-300">Where is my data?</b> In this browser on this
            device. Ikid has no server that receives it.
          </p>
          <p className="mt-2">
            <a href="#/welcome" className="tap-size inline-flex items-center font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-400">
              About Ikid
            </a>
          </p>
        </footer>
      </main>
    </div>
  );
}
