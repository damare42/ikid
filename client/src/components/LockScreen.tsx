/**
 * The lock screen (phase3-spec §3 J2–J4, §4 wording).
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
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { IkidLogo } from "./Logo";
import { CodeField, FieldError, PhraseField } from "./LockFields";
import { lockApi } from "../lib/appLock";
import {
  BACK, CHANGED_ELSEWHERE, CODE_HINT, CODE_LABEL, FORGOT_LINK, FORGOT_TITLE, LOCKED_FOOTER, LOCKED_TITLE,
  PHRASE_LABEL, UNLOCK, UNLOCKING, USE_CODE, WRONG_CODE, WRONG_PHRASE,
} from "../lib/lockCopy";

type View = "phrase" | "forgot" | "code";

export default function LockScreen({ notice, onOpened }: {
  /** A change made here that couldn't be kept (another tab saved first), to say once. */
  notice: string | null;
  /** The data is open now (or read-only, or changed elsewhere): the app asks what to show. */
  onOpened: () => void;
}) {
  const [view, setView] = useState<View>("phrase");
  const [phrase, setPhrase] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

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

  const unlockButton = (
    <button type="submit" className="btn-primary tap-size w-full justify-center" disabled={busy} aria-busy={busy}>
      {busy ? UNLOCKING : UNLOCK}
    </button>
  );
  const linkCls =
    "tap-size inline-flex items-center font-semibold text-brand-700 underline underline-offset-2 hover:text-brand-800 dark:text-brand-400";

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
  } else {
    body = (
      <div className="space-y-3">
        <button type="button" className="btn-primary tap-size w-full justify-center" onClick={() => go("code")}>{USE_CODE}</button>
        <FieldError message={error} />
        <button type="button" className={linkCls} onClick={() => go("phrase")}>{BACK}</button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 px-5 py-10 dark:bg-slate-950">
      <main className="mx-auto flex w-full max-w-sm flex-col gap-6">
        <IkidLogo height={36} />
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-heading text-3xl font-extrabold tracking-tight text-slate-900 outline-none dark:text-slate-50"
        >
          {view === "phrase" ? LOCKED_TITLE : view === "code" ? CODE_LABEL : FORGOT_TITLE}
        </h1>
        {notice && (
          <p role="status" className="rounded-surface border border-amber-600 bg-amber-50 px-4 py-3 text-sm text-slate-700 dark:border-amber-300 dark:bg-slate-900 dark:text-slate-300">
            {notice}
          </p>
        )}
        {body}
        <footer className="text-sm text-slate-600 dark:text-slate-400">{LOCKED_FOOTER}</footer>
      </main>
    </div>
  );
}
