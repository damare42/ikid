/**
 * The lock screen (phase3-spec §3 J2–J5, §4 wording).
 *
 * Shown by App.tsx instead of everything else while the data is locked —
 * never the welcome screen, never a dashboard full of refusals. Each tab
 * unlocks on its own: the phrase (or the recovery code) opens the data in
 * this tab's memory only, and nothing about it is kept or sent anywhere.
 *
 *  - Focus starts in the phrase field, so the password manager or the
 *    keyboard can go straight in; the field is kept after a wrong phrase.
 *  - A right secret on damaged data, or data from a newer Ikid, opens the
 *    app read-only, where the banner says what happened (the store's §4
 *    "Damaged" words). Nothing is changed.
 *  - Another tab changing what's stored meanwhile (lock turned off, data
 *    replaced, locked afresh) shows whatever is there now.
 *
 * "Forgot it?" (J4, J5):
 *  - **Use my recovery code** opens it, then asks for a new phrase straight
 *    away; the code stays the same. Ikid opens once the new phrase is saved.
 *  - **Restore from a backup file** and **Start over on this device** (which
 *    needs `erase` typed) replace the locked data. The store keeps the
 *    locked record aside first (store.ts `replaceLockedData`). A locked
 *    backup opens with the key just used, without a reload
 *    (lib/openRestored.ts); opened with its code, the app comes back here
 *    for a new phrase (`choosePhraseWith`).
 *
 * Fields go read-only, not disabled, while a phrase is checked: a disabled
 * field drops focus to the page, and a wrong phrase must leave the cursor in
 * the field to type again.
 */
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { looksLikeBackupFile } from "@engine/backupFileCheck.js";
import { IkidLogo } from "./Logo";
import { CodeField, FieldError, PhraseField } from "./LockFields";
import { ConfirmDialog } from "./ui";
import LockedBackupDialog, { type LockedFileSecret } from "./LockedBackupDialog";
import { lockedFileProblem, looksLikeLockedBackupFile } from "../lib/lockedBackup";
import { lockApi } from "../lib/appLock";
import { setFlash, takeFlash } from "../lib/flash";
import { openRestored } from "../lib/openRestored";
import { NOT_A_BACKUP, replaceConfirmCopy, restoredLine } from "../lib/settingsCopy";
import {
  BACK, CHANGED_ELSEWHERE, CHOOSE_HINT, CODE_HINT, CODE_LABEL, CODE_VIEW_TITLE, FORGOT_BODY, FORGOT_LINK, FORGOT_TITLE,
  LOCKED_FOOTER, LOCKED_TITLE, NEW_PHRASE_BODY, NEW_PHRASE_SAVED, NEW_PHRASE_TITLE, OTHER_TAB_SAVED, PHRASE_AGAIN_LABEL,
  PHRASE_LABEL, PHRASE_MIN, PHRASE_MISMATCH, PREPARING, RESTORE_FILE, SAVE_NEW_PHRASE, START_OVER_BODY,
  START_OVER_BUTTON, START_OVER_BUTTON_HINT, START_OVER_FIELD, START_OVER_LINK, START_OVER_TITLE, UNLOCK, UNLOCKING,
  USE_CODE, WRONG_CODE, WRONG_PHRASE, confirmsErase, lockFailedLine, restoredLockedLine, restoredLockOffLine,
} from "../lib/lockCopy";

type View = "phrase" | "forgot" | "code" | "newPhrase" | "startOver";

const TITLES: Record<View, string> = {
  phrase: LOCKED_TITLE,
  forgot: FORGOT_TITLE,
  code: CODE_VIEW_TITLE,
  newPhrase: NEW_PHRASE_TITLE,
  startOver: START_OVER_TITLE,
};

/** Back to the dashboard on what's stored now, with every screen fresh. */
function openFresh(): void {
  window.location.hash = "#/";
  window.location.reload();
}

/** The message once Ikid opens on a new phrase: anything the restore said first, then that. */
function newPhraseSavedFlash(): void {
  const before = takeFlash();
  setFlash(before ? `${before} ${NEW_PHRASE_SAVED}` : NEW_PHRASE_SAVED);
}

export default function LockScreen({ notice, onOpened, choosePhraseWith = null }: {
  /** A change made here that couldn't be kept (another tab saved first), to say once. */
  notice: string | null;
  /** The data is open now (or read-only, or changed elsewhere): the app asks what to show. */
  onOpened: () => void;
  /**
   * A locked backup was just restored with this recovery code, and Ikid is
   * open with its lock: start at "Choose a new unlock phrase" (J4).
   */
  choosePhraseWith?: string | null;
}) {
  const [view, setView] = useState<View>(choosePhraseWith ? "newPhrase" : "phrase");
  const [phrase, setPhrase] = useState("");
  const [code, setCode] = useState(choosePhraseWith ?? "");
  const [newPhrase, setNewPhrase] = useState("");
  const [again, setAgain] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<{ name: string; doc: unknown; locked: boolean } | null>(null);
  /** A locked backup file, after "Replace everything?": its phrase or code is asked for next. */
  const [asking, setAsking] = useState<{ name: string; doc: unknown } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // The locked-backup dialog cancelled: back to "Restore from a backup file",
  // which opened it (after the dialog's own clean-up, which can't know that).
  const [dialogClosed, setDialogClosed] = useState(0);
  useEffect(() => {
    if (dialogClosed) fileInput.current?.focus({ preventScroll: true });
  }, [dialogClosed]);

  // Focus to the field on every view that has one; to the heading otherwise.
  useEffect(() => {
    if (view === "forgot") heading.current?.focus({ preventScroll: true });
    else field.current?.focus({ preventScroll: true });
  }, [view]);

  function go(next: View) {
    setError(null);
    setView(next);
  }

  async function open(secret: { phrase: string } | { recoveryCode: string }, wrong: string) {
    setBusy(true);
    setError(null);
    try {
      const out = await (await lockApi()).unlock(secret);
      // The code worked: a new phrase before anything else (J4).
      if (out.ok && "recoveryCode" in secret) {
        go("newPhrase");
        return;
      }
      if (out.ok || out.reason === "damaged" || out.reason === "newer" || out.reason === "notLocked") {
        onOpened();
        return;
      }
      if (out.reason === "changed") {
        setError(CHANGED_ELSEWHERE);
        onOpened();
        return;
      }
      setError(wrong);
      field.current?.focus({ preventScroll: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submitPhrase(e: FormEvent) {
    e.preventDefault();
    if (!phrase || busy) return;
    void open({ phrase }, WRONG_PHRASE);
  }

  function submitCode(e: FormEvent) {
    e.preventDefault();
    if (!code.trim() || busy) return;
    void open({ recoveryCode: code }, WRONG_CODE);
  }

  async function submitNewPhrase(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if ([...newPhrase.normalize("NFC")].length < 8) return setError(PHRASE_MIN);
    if (newPhrase !== again) return setError(PHRASE_MISMATCH);
    setBusy(true);
    setError(null);
    try {
      const out = await (await lockApi()).changeLockPhrase({ recoveryCode: code }, newPhrase);
      if (out.ok) {
        newPhraseSavedFlash();
        onOpened();
        return;
      }
      switch (out.reason) {
        case "phrase": setError(out.message); break;
        case "otherTab": setError(OTHER_TAB_SAVED); break;
        case "failed": setError(lockFailedLine(out.error)); break;
        default:
          // Locked again from another tab, or the lock changed there: start again.
          go("phrase");
          setError(CHANGED_ELSEWHERE);
          onOpened();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitStartOver(e: FormEvent) {
    e.preventDefault();
    if (busy || !confirmsErase(typed)) return;
    setBusy(true);
    setError(null);
    try {
      const out = await (await lockApi()).startOver(typed);
      if (out.ok) return openFresh();
      setBusy(false);
      if (out.reason === "otherTab") {
        setError(CHANGED_ELSEWHERE);
        onOpened();
      } else if (out.reason === "failed") {
        setError(lockFailedLine(out.error));
      } else if (out.reason === "notLocked") {
        onOpened();
      }
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function pickBackup(e: ChangeEvent<HTMLInputElement>) {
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
    let doc: unknown = null;
    try {
      doc = text != null && looksLikeBackupFile(text) ? JSON.parse(text) : null;
    } catch {
      doc = null;
    }
    if (doc == null) return setError(NOT_A_BACKUP);
    setReplacing({ name: f.name, doc, locked: looksLikeLockedBackupFile(text!) });
  }

  /** What a restore's refusal means here; `wrongSecret` and the like are the dialog's. */
  function restoreRefused(out: { reason: string; error?: string }) {
    setBusy(false);
    if (out.reason === "notBackup") setError(NOT_A_BACKUP);
    else if (out.reason === "otherTab") {
      setError(CHANGED_ELSEWHERE);
      onOpened();
    } else if (out.reason === "failed") setError(lockFailedLine(out.error ?? ""));
    else onOpened();
  }

  /**
   * A locked backup file's phrase or code (J5: "a locked backup plus the
   * phrase or code"). Opened here; the locked data is kept aside and
   * replaced, and Ikid is locked with the file's phrase and code — and open,
   * with the key just used: no second prompt. Opened with the code, a new
   * phrase comes first.
   */
  async function openLocked(name: string, doc: unknown, secret: LockedFileSecret): Promise<string | null> {
    const out = await (await lockApi()).restoreOverLocked(doc, secret);
    if (out.ok) {
      const line = restoredLine(out.summary.transactions ?? 0, name);
      if (out.choosePhrase && "recoveryCode" in secret) openRestored(line, secret.recoveryCode);
      else openRestored(out.adopted ? restoredLockedLine(line) : line);
      return null;
    }
    if (out.reason === "wrongSecret" || out.reason === "damaged" || out.reason === "newer") return lockedFileProblem(out, secret);
    setAsking(null);
    restoreRefused(out);
    return null;
  }

  async function restore(name: string, doc: unknown, locked: boolean) {
    setReplacing(null);
    if (locked) return setAsking({ name, doc });
    setBusy(true);
    setError(null);
    try {
      const out = await (await lockApi()).restoreOverLocked(doc);
      if (out.ok) {
        const line = restoredLine(out.summary.transactions ?? 0, name);
        setFlash(out.lockOff ? restoredLockOffLine(line) : line);
        return openFresh();
      }
      if (out.reason === "wrongSecret" || out.reason === "damaged" || out.reason === "newer") {
        setBusy(false);
        return setError(NOT_A_BACKUP);
      }
      restoreRefused(out);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const unlockButton = (
    <button type="submit" className="btn-primary tap-size w-full justify-center" disabled={busy} aria-busy={busy}>
      {busy ? UNLOCKING : UNLOCK}
    </button>
  );
  // `min-h-[24px] py-1`: a 24 px target with a mouse too (tap-size is 44 px on touch).
  const linkCls =
    "tap-size inline-flex min-h-[24px] items-center py-1 font-semibold text-brand-700 underline underline-offset-2 hover:text-brand-800 dark:text-brand-400";

  let body: ReactNode;
  if (view === "phrase") {
    body = (
      <form className="space-y-4" onSubmit={submitPhrase} noValidate>
        <PhraseField
          ref={field}
          label={PHRASE_LABEL}
          value={phrase}
          onChange={setPhrase}
          autoComplete="current-password"
          error={error}
          disabled={busy}
        />
        {unlockButton}
        <button type="button" className={linkCls} onClick={() => go("forgot")}>{FORGOT_LINK}</button>
      </form>
    );
  } else if (view === "code") {
    body = (
      <form className="space-y-4" onSubmit={submitCode} noValidate>
        <CodeField ref={field} label={CODE_LABEL} value={code} onChange={setCode} hint={CODE_HINT} error={error} disabled={busy} />
        {unlockButton}
        <button type="button" className={linkCls} onClick={() => go("forgot")}>{BACK}</button>
      </form>
    );
  } else if (view === "newPhrase") {
    body = (
      <form className="space-y-4" onSubmit={submitNewPhrase} noValidate>
        <p className="text-sm text-slate-700 dark:text-slate-300">{NEW_PHRASE_BODY} {CHOOSE_HINT}</p>
        <PhraseField ref={field} label={PHRASE_LABEL} value={newPhrase} onChange={setNewPhrase} autoComplete="new-password" hint={PHRASE_MIN} disabled={busy} />
        <PhraseField label={PHRASE_AGAIN_LABEL} value={again} onChange={setAgain} autoComplete="new-password" disabled={busy} />
        <FieldError message={error} />
        <button type="submit" className="btn-primary tap-size w-full justify-center" disabled={busy} aria-busy={busy}>
          {busy ? PREPARING : SAVE_NEW_PHRASE}
        </button>
      </form>
    );
  } else if (view === "startOver") {
    const confirmed = confirmsErase(typed);
    body = (
      <form className="space-y-4" onSubmit={submitStartOver} noValidate>
        <p className="text-sm text-slate-700 dark:text-slate-300">{START_OVER_BODY}</p>
        <div className="space-y-1.5">
          <label htmlFor="start-over-erase" className="block text-sm font-semibold text-slate-800 dark:text-slate-100">{START_OVER_FIELD}</label>
          <input
            ref={field}
            id="start-over-erase"
            type="text"
            className="input min-h-[44px] w-full"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            readOnly={busy}
          />
        </div>
        <FieldError message={error} />
        <button
          type="submit"
          className="btn-primary tap-size w-full justify-center !bg-rose-600 hover:!bg-rose-700"
          disabled={busy || !confirmed}
          aria-busy={busy}
          aria-describedby={confirmed ? undefined : "start-over-hint"}
        >
          {START_OVER_BUTTON}
        </button>
        {!confirmed && <p id="start-over-hint" className="text-sm text-slate-600 dark:text-slate-400">{START_OVER_BUTTON_HINT}</p>}
        <button type="button" className={linkCls} onClick={() => go("forgot")} disabled={busy}>{BACK}</button>
      </form>
    );
  } else {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-slate-700 dark:text-slate-300">{FORGOT_BODY}</p>
        <button type="button" className="btn-primary tap-size w-full justify-center" onClick={() => go("code")} disabled={busy}>
          {USE_CODE}
        </button>
        {/* A label round an sr-only file input: Tab reaches the input, the label shows the ring. */}
        <label
          className={`btn-ghost tap-size flex w-full cursor-pointer items-center justify-center focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2 ${busy ? "pointer-events-none opacity-50" : ""}`}
        >
          {busy ? PREPARING : RESTORE_FILE}
          <input ref={fileInput} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void pickBackup(e)} disabled={busy} />
        </label>
        <FieldError message={error} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <button type="button" className={linkCls} onClick={() => go("phrase")} disabled={busy}>{BACK}</button>
          <button
            type="button"
            className="tap-size inline-flex min-h-[24px] items-center py-1 text-sm text-slate-600 underline underline-offset-2 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            onClick={() => { setTyped(""); go("startOver"); }}
            disabled={busy}
          >
            {START_OVER_LINK}
          </button>
        </div>
      </div>
    );
  }

  const copy = replacing ? replaceConfirmCopy(replacing.name) : null;

  return (
    <div className="min-h-screen bg-slate-100 px-5 py-10 dark:bg-slate-950">
      <main className="mx-auto flex w-full max-w-sm flex-col gap-6">
        {/* Left, with the heading under it, as on the welcome screen's column. */}
        <IkidLogo height={36} className="self-start" />
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-heading text-3xl font-extrabold tracking-tight text-slate-900 outline-none dark:text-slate-50"
        >
          {TITLES[view]}
        </h1>
        {notice && (
          <p role="status" className="rounded-surface border border-amber-600 bg-amber-50 px-4 py-3 text-sm text-slate-700 dark:border-amber-300 dark:bg-slate-900 dark:text-slate-300">
            {notice}
          </p>
        )}
        {body}
        {/* Not under "Erase everything": there it would read as a promise about what's being deleted. */}
        {view !== "startOver" && <footer className="text-sm text-slate-600 dark:text-slate-400">{LOCKED_FOOTER}</footer>}
      </main>
      {replacing && copy && (
        <ConfirmDialog
          title={copy.title}
          body={copy.body}
          confirmLabel={copy.confirmLabel}
          danger
          onConfirm={() => void restore(replacing.name, replacing.doc, replacing.locked)}
          onCancel={() => setReplacing(null)}
        />
      )}
      {asking && (
        <LockedBackupDialog
          onOpen={(secret) => openLocked(asking.name, asking.doc, secret)}
          onCancel={() => { setAsking(null); setDialogClosed((n) => n + 1); }}
        />
      )}
    </div>
  );
}
