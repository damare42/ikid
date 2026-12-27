/**
 * Settings → App lock (phase3-spec §3 J1, J6, J7; §4 wording).
 *
 * Off: one line saying what that means, and Turn on — an explainer, the
 * phrase twice, the recovery code (download, print, copy), the end of the
 * code typed back with a tick that it's kept elsewhere, then done. Nothing
 * is written until that last step; the store locks the data with a checked,
 * all-or-nothing change (store.ts `confirmLock`).
 *
 * On: how soon it locks, Lock now, a new phrase, and Turn off. Changing the
 * phrase and turning it off both ask for the phrase or the recovery code:
 * the lock is never a trap, and never undone by whoever finds the laptop open.
 *
 * Steps are inline, not in a dialog, so Print prints the code alone (the
 * `printing-code` rule in index.css) and a phone scrolls them like the page.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { BrowserStorageStatus } from "@shared/demo";
import { lockApi } from "../lib/appLock";
import { announceLockChanged } from "../lib/appEvents";
import {
  AUTO_LOCK_CHOICES, readAutoLockMinutes, saveAutoLockMinutes, parseAutoLockMinutes, type AutoLockMinutes,
} from "../lib/autoLock";
import { onIos } from "../lib/installOffer";
import {
  AUTO_LOCK_LABEL, CHANGE_PHRASE, CHOOSE_HINT, CHOOSE_TITLE, CODE_BODY, CODE_COPIED, CODE_COPY, CODE_COPY_FAILED,
  CODE_DOWNLOAD, CODE_FILE_TITLE, CODE_FILENAME, CODE_HOW_TO_USE, CODE_LABEL, CODE_LOSE_BOTH, CODE_PRINT, CODE_TITLE,
  CONFIRM_BUTTON, CONFIRM_LABEL, CONFIRM_SAVED, CONFIRM_TITLE, CONFIRM_WRONG, CONTINUE, SAVE_LOCKED_BACKUP,
  CURRENT_PHRASE_LABEL, DONE_BODY, DONE_TITLE, EXPLAIN_BODY, EXPLAIN_TITLE, LOCK_NOW, NEW_PHRASE_LABEL,
  LOCK_NOW_UNSAVED, LOCK_UNAVAILABLE_NO_STORAGE, LOCK_UNAVAILABLE_READ_ONLY, NOT_NOW, OTHER_TAB_SAVED,
  PHRASE_AGAIN_LABEL, PHRASE_CHANGED, PHRASE_LABEL, PHRASE_MIN, PHRASE_MISMATCH, PREPARING, SHOW_CODE_AGAIN, TURN_OFF, TURNED_OFF,
  TURNING_ON, USE_CODE_INSTEAD, USE_PHRASE_INSTEAD, WRONG_CODE, WRONG_PHRASE, autoLockChoice, codeFileText,
  codeGroups, codeMadeOnLine, codeSavedLine, lockFailedLine, lockStatusLine, lockedBackupSavedLine, NOT_COVERED_TITLE,
  notCoveredLines,
} from "../lib/lockCopy";
import { CodeField, FieldError, PhraseField } from "./LockFields";
import { saveBackupFile } from "../lib/browserBackup";
import { SuccessNote } from "./ui";

type Step = "idle" | "explain" | "choose" | "code" | "confirm" | "done";
type Secret = { phrase: string } | { recoveryCode: string };

const MIN = 8;
const tooShort = (p: string) => [...p.normalize("NFC")].length < MIN;

/** Moves focus to a step's heading when the step changes, so it's read out. */
function StepHeading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: false }), []);
  return (
    <h4 ref={ref} tabIndex={-1} className="font-heading text-base font-bold text-slate-900 outline-none dark:text-slate-50">
      {children}
    </h4>
  );
}

function failure(out: { reason: string; error?: string; message?: string }): string {
  switch (out.reason) {
    case "wrongSecret": return WRONG_PHRASE;
    case "codeMismatch": return CONFIRM_WRONG;
    case "otherTab": return OTHER_TAB_SAVED;
    case "phrase": return out.message ?? PHRASE_MIN;
    case "noStorage": return LOCK_UNAVAILABLE_NO_STORAGE;
    case "readOnly": return LOCK_UNAVAILABLE_READ_ONLY;
    case "failed": return lockFailedLine(out.error ?? "");
    default: return lockFailedLine(out.reason);
  }
}

/** The recovery code as a file, handed to the browser's downloads. */
function downloadCode(code: string, madeAt: Date): void {
  const url = URL.createObjectURL(new Blob([codeFileText(code, madeAt)], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = CODE_FILENAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Print the code and nothing else on the page (see `printing-code` in index.css). */
function printCode(): void {
  const root = document.documentElement;
  root.classList.add("printing-code");
  const done = () => {
    root.classList.remove("printing-code");
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
  // Browsers that print synchronously have finished by now.
  setTimeout(done, 1_000);
}

/**
 * "What App lock doesn't do" (spec §5): the honest list, folded away so the
 * card stays short, on the card and in the explainer before turning it on.
 */
function NotCovered() {
  const host = typeof window !== "undefined" ? window.location.host : "";
  return (
    <details className="text-sm">
      <summary className="tap-size cursor-pointer py-2 font-semibold text-slate-700 dark:text-slate-200">{NOT_COVERED_TITLE}</summary>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-700 dark:text-slate-300">
        {notCoveredLines(host).map((line) => <li key={line}>{line}</li>)}
      </ul>
    </details>
  );
}

function TurnOn({ onFinished }: { onFinished: () => void }) {
  const [step, setStep] = useState<Step>("explain");
  const [phrase, setPhrase] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [lastFour, setLastFour] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeNote, setCodeNote] = useState<string | null>(null);
  const [backupSaved, setBackupSaved] = useState<string | null>(null);
  // When the code was made: on the printout, as in the downloaded file.
  const [madeAt] = useState(() => new Date());

  async function saveLocked() {
    setBusy(true);
    setError(null);
    try {
      setBackupSaved(await saveBackupFile());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Leaving the flow forgets the prepared lock and its code.
  useEffect(() => () => {
    void lockApi().then((m) => m.cancelPreparedLock()).catch(() => {});
  }, []);

  function cancel() {
    setCode(null);
    onFinished();
  }

  async function choose(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (tooShort(phrase)) return setError(PHRASE_MIN);
    if (phrase !== again) return setError(PHRASE_MISMATCH);
    setBusy(true);
    setError(null);
    try {
      const out = await (await lockApi()).prepareLock(phrase);
      if (!out.ok) return setError(failure(out));
      setCode(out.recoveryCode);
      setPhrase("");
      setAgain("");
      setStep("code");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(code!);
      setCodeNote(CODE_COPIED);
    } catch {
      setCodeNote(CODE_COPY_FAILED);
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (busy || !saved) return;
    setBusy(true);
    setError(null);
    try {
      const out = await (await lockApi()).confirmLock(lastFour);
      if (out.ok) {
        setCode(null);
        setStep("done");
        announceLockChanged();
        return;
      }
      if (out.reason === "notPrepared" || out.reason === "alreadyOn") {
        onFinished();
        announceLockChanged();
        return;
      }
      setError(failure(out));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (step === "explain") {
    return (
      <div className="space-y-3">
        <StepHeading>{EXPLAIN_TITLE}</StepHeading>
        <p className="text-sm text-slate-700 dark:text-slate-300">{EXPLAIN_BODY}</p>
        <NotCovered />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost tap-size" onClick={cancel}>{NOT_NOW}</button>
          <button type="button" className="btn-primary tap-size" onClick={() => setStep("choose")}>{CONTINUE}</button>
        </div>
      </div>
    );
  }

  if (step === "choose") {
    return (
      <form className="space-y-3" onSubmit={choose} noValidate>
        <StepHeading>{CHOOSE_TITLE}</StepHeading>
        <p className="text-sm text-slate-700 dark:text-slate-300">{CHOOSE_HINT}</p>
        <PhraseField label={PHRASE_LABEL} value={phrase} onChange={setPhrase} autoComplete="new-password" hint={PHRASE_MIN} disabled={busy} />
        <PhraseField label={PHRASE_AGAIN_LABEL} value={again} onChange={setAgain} autoComplete="new-password" disabled={busy} />
        <FieldError message={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost tap-size" onClick={cancel} disabled={busy}>{NOT_NOW}</button>
          <button type="submit" className="btn-primary tap-size" disabled={busy} aria-busy={busy}>{busy ? PREPARING : CONTINUE}</button>
        </div>
      </form>
    );
  }

  if (step === "code" && code) {
    return (
      <div className="space-y-3">
        <StepHeading>{CODE_TITLE}</StepHeading>
        <p className="text-sm text-slate-700 dark:text-slate-300">{CODE_BODY}</p>
        <p className="text-sm text-slate-700 dark:text-slate-300">{CODE_LOSE_BOTH}</p>
        <div className="recovery-print rounded-surface border border-slate-300 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
          <p className="print-only text-sm font-semibold">{CODE_FILE_TITLE}</p>
          <p className="print-only mb-2 text-sm">{codeMadeOnLine(madeAt)}</p>
          {/* Each group kept whole, so a phone breaks between groups (never
              before a dash); the last is the one typed back next. */}
          <p
            className="select-all text-center font-mono text-lg font-semibold tracking-wider text-slate-900 dark:text-slate-50"
            aria-label={`${CODE_LABEL}: ${code.split("").join(" ")}`}
          >
            {codeGroups(code).map((g, i, all) => (
              <span key={i}>
                <span className={`whitespace-nowrap ${i === all.length - 1 ? "font-extrabold" : ""}`}>
                  {g}{i < all.length - 1 ? "-" : ""}
                </span>
                {i < all.length - 1 && <wbr />}
              </span>
            ))}
          </p>
          <p className="print-only mt-2 text-sm">{CODE_HOW_TO_USE}</p>
          <p className="print-only mt-1 text-sm">{CODE_BODY}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost tap-size" onClick={() => { downloadCode(code, madeAt); setCodeNote(codeSavedLine(onIos())); }}>
            {CODE_DOWNLOAD}
          </button>
          <button type="button" className="btn-ghost tap-size" onClick={printCode}>{CODE_PRINT}</button>
          <button type="button" className="btn-ghost tap-size" onClick={() => void copy()}>{CODE_COPY}</button>
        </div>
        {codeNote && <p role="status" className="text-sm text-slate-700 dark:text-slate-300">{codeNote}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost tap-size" onClick={cancel}>{NOT_NOW}</button>
          <button type="button" className="btn-primary tap-size" onClick={() => { setError(null); setStep("confirm"); }}>{CONTINUE}</button>
        </div>
      </div>
    );
  }

  if (step === "confirm") {
    return (
      <form className="space-y-3" onSubmit={confirm} noValidate>
        <StepHeading>{CONFIRM_TITLE}</StepHeading>
        <CodeField label={CONFIRM_LABEL} value={lastFour} onChange={setLastFour} short error={error} disabled={busy} />
        <label className="tap-size flex items-center gap-2 text-sm text-slate-800 dark:text-slate-100">
          <input type="checkbox" className="h-5 w-5" checked={saved} onChange={(e) => setSaved(e.target.checked)} disabled={busy} />
          {CONFIRM_SAVED}
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost tap-size" onClick={() => { setError(null); setStep("code"); }} disabled={busy}>
            {SHOW_CODE_AGAIN}
          </button>
          <button type="submit" className="btn-primary tap-size" disabled={busy || !saved || lastFour.trim().length < 4} aria-busy={busy}>
            {busy ? TURNING_ON : CONFIRM_BUTTON}
          </button>
        </div>
      </form>
    );
  }

  // Done: backups saved before the lock aren't locked, so a locked one now (J1 step 6).
  return (
    <div className="space-y-3">
      <StepHeading>{DONE_TITLE}</StepHeading>
      <p className="text-sm text-slate-700 dark:text-slate-300">{DONE_BODY}</p>
      {backupSaved && (
        <p role="status" className="text-sm text-emerald-900 dark:text-emerald-100">
          <span aria-hidden="true" className="font-bold text-pos dark:text-pos-dark">✓ </span>
          {lockedBackupSavedLine(backupSaved)}
        </p>
      )}
      <FieldError message={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={backupSaved ? "btn-primary tap-size" : "btn-ghost tap-size"} onClick={onFinished}>{CONTINUE}</button>
        {!backupSaved && (
          <button type="button" className="btn-primary tap-size" onClick={() => void saveLocked()} disabled={busy} aria-busy={busy}>
            {busy ? PREPARING : SAVE_LOCKED_BACKUP}
          </button>
        )}
      </div>
    </div>
  );
}

/** Asks for the phrase, or the recovery code instead, and hands over whichever was typed. */
function SecretFields({ secret, onChange, error, disabled }: {
  secret: Secret;
  onChange: (s: Secret) => void;
  error: string | null;
  disabled: boolean;
}) {
  const byCode = "recoveryCode" in secret;
  const linkCls = "tap-size inline-flex items-center text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-400";
  return (
    <div className="space-y-1">
      {byCode ? (
        <CodeField label={CODE_LABEL} value={secret.recoveryCode} onChange={(v) => onChange({ recoveryCode: v })} error={error} disabled={disabled} />
      ) : (
        <PhraseField label={CURRENT_PHRASE_LABEL} value={secret.phrase} onChange={(v) => onChange({ phrase: v })} autoComplete="current-password" error={error} disabled={disabled} />
      )}
      <button type="button" className={linkCls} onClick={() => onChange(byCode ? { phrase: "" } : { recoveryCode: "" })} disabled={disabled}>
        {byCode ? USE_PHRASE_INSTEAD : USE_CODE_INSTEAD}
      </button>
    </div>
  );
}

const secretText = (s: Secret) => ("phrase" in s ? s.phrase : s.recoveryCode.trim());
const wrongFor = (s: Secret) => ("phrase" in s ? WRONG_PHRASE : WRONG_CODE);

function ChangePhrase({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const [secret, setSecret] = useState<Secret>({ phrase: "" });
  const [phrase, setPhrase] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secretError, setSecretError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !secretText(secret)) return;
    setError(null);
    setSecretError(null);
    if (tooShort(phrase)) return setError(PHRASE_MIN);
    if (phrase !== again) return setError(PHRASE_MISMATCH);
    setBusy(true);
    try {
      const out = await (await lockApi()).changeLockPhrase(secret, phrase);
      if (out.ok) return onDone(PHRASE_CHANGED);
      if (out.reason === "wrongSecret") setSecretError(wrongFor(secret));
      else setError(failure(out));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-3" onSubmit={submit} noValidate>
      <StepHeading>{CHANGE_PHRASE}</StepHeading>
      <SecretFields secret={secret} onChange={setSecret} error={secretError} disabled={busy} />
      <PhraseField label={NEW_PHRASE_LABEL} value={phrase} onChange={setPhrase} autoComplete="new-password" hint={PHRASE_MIN} disabled={busy} />
      <PhraseField label={PHRASE_AGAIN_LABEL} value={again} onChange={setAgain} autoComplete="new-password" disabled={busy} />
      <FieldError message={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-ghost tap-size" onClick={onCancel} disabled={busy}>{NOT_NOW}</button>
        <button type="submit" className="btn-primary tap-size" disabled={busy} aria-busy={busy}>{busy ? PREPARING : CHANGE_PHRASE}</button>
      </div>
    </form>
  );
}

function TurnOff({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const [secret, setSecret] = useState<Secret>({ phrase: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !secretText(secret)) return;
    setBusy(true);
    setError(null);
    try {
      const out = await (await lockApi()).disableLock(secret);
      if (out.ok) {
        announceLockChanged();
        return onDone(TURNED_OFF);
      }
      setError(out.reason === "wrongSecret" ? wrongFor(secret) : failure(out));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-3" onSubmit={submit} noValidate>
      <StepHeading>{TURN_OFF}</StepHeading>
      <SecretFields secret={secret} onChange={setSecret} error={error} disabled={busy} />
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-ghost tap-size" onClick={onCancel} disabled={busy}>{NOT_NOW}</button>
        <button type="submit" className="btn-primary tap-size" disabled={busy} aria-busy={busy}>{TURN_OFF}</button>
      </div>
    </form>
  );
}

export default function AppLockCard({ storage }: { storage: BrowserStorageStatus | undefined }) {
  const [mode, setMode] = useState<"view" | "turnOn" | "change" | "turnOff">("view");
  const [minutes, setMinutes] = useState<AutoLockMinutes>(readAutoLockMinutes);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const on = storage?.lock === "unlocked";

  if (!storage) return null;
  if (!storage.enabled) return <p className="text-sm text-slate-700 dark:text-slate-300">{LOCK_UNAVAILABLE_NO_STORAGE}</p>;
  if (storage.readOnly) return <p className="text-sm text-slate-700 dark:text-slate-300">{LOCK_UNAVAILABLE_READ_ONLY}</p>;

  const done = (m: string) => {
    setMode("view");
    setMessage(m);
  };

  async function lockNow() {
    setError(null);
    const out = await (await lockApi()).lockNow();
    if (!out.ok && out.reason === "unsaved") setError(LOCK_NOW_UNSAVED);
  }

  return (
    <div className="space-y-3 text-sm">
      {/* While a step is open it says where things stand; the line would lag behind it. */}
      {mode === "view" && <p className="text-slate-700 dark:text-slate-300">{lockStatusLine(on, minutes)}</p>}
      {message && mode === "view" && <SuccessNote message={message} />}
      <FieldError message={error} />

      {mode === "turnOn" && <TurnOn onFinished={() => setMode("view")} />}
      {mode === "change" && <ChangePhrase onDone={done} onCancel={() => setMode("view")} />}
      {mode === "turnOff" && <TurnOff onDone={done} onCancel={() => setMode("view")} />}

      {mode === "view" && !on && (
        <button type="button" className="btn-primary tap-size" onClick={() => { setMessage(null); setMode("turnOn"); }}>
          {CONFIRM_BUTTON}
        </button>
      )}
      {mode === "view" && on && (
        <>
          <label className="flex flex-wrap items-center gap-2 text-slate-800 dark:text-slate-100">
            <span>{AUTO_LOCK_LABEL}</span>
            <select
              className="input tap-size w-auto"
              value={minutes}
              onChange={(e) => {
                const m = parseAutoLockMinutes(e.target.value);
                setMinutes(m);
                saveAutoLockMinutes(m);
              }}
            >
              {AUTO_LOCK_CHOICES.map((m) => <option key={m} value={m}>{autoLockChoice(m)}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary tap-size" onClick={() => void lockNow()}>{LOCK_NOW}</button>
            <button type="button" className="btn-ghost tap-size" onClick={() => { setMessage(null); setMode("change"); }}>{CHANGE_PHRASE}</button>
            <button type="button" className="btn-ghost tap-size" onClick={() => { setMessage(null); setMode("turnOff"); }}>{TURN_OFF}</button>
          </div>
        </>
      )}
      {mode === "view" && <NotCovered />}
    </div>
  );
}
