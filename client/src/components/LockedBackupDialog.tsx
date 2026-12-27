/**
 * "This backup is locked" (phase3-spec §3 J10, §4 wording).
 *
 * Asked when someone picks a locked backup file to restore — Welcome → "I
 * have a backup file", Settings, the lock screen's "Restore from a backup
 * file", and the installed app's import. The phrase the file was saved
 * under opens it, and so does the recovery code (a phrase changed since
 * doesn't matter to the code). Whatever was typed goes to the caller, which
 * opens the file in the page; a wrong one keeps the dialog and the field.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CodeField, PhraseField } from "./LockFields";
import { Modal } from "./ui";
import {
  CODE_HINT, CODE_LABEL, LOCKED_FILE_BODY, LOCKED_FILE_OPEN, LOCKED_FILE_OPENING, LOCKED_FILE_TITLE, PHRASE_LABEL,
  USE_CODE_INSTEAD, USE_PHRASE_INSTEAD,
} from "../lib/lockCopy";

export type LockedFileSecret = { phrase: string } | { recoveryCode: string };

export default function LockedBackupDialog({ onOpen, onCancel }: {
  /** Try the secret: resolves to what to say if it didn't work, or `null` once it did. */
  onOpen: (secret: LockedFileSecret) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [secret, setSecret] = useState<LockedFileSecret>({ phrase: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const byCode = "recoveryCode" in secret;
  const toggled = useRef(false);

  // After switching between phrase and code, the new field gets focus.
  useEffect(() => {
    if (toggled.current) field.current?.focus({ preventScroll: true });
  }, [byCode]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const typed = byCode ? secret.recoveryCode.trim() : secret.phrase;
    if (busy || !typed) return;
    setBusy(true);
    setError(null);
    try {
      const problem = await onOpen(secret);
      if (problem) {
        setError(problem);
        field.current?.focus({ preventScroll: true });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function toggle() {
    toggled.current = true;
    setError(null);
    setSecret(byCode ? { phrase: "" } : { recoveryCode: "" });
  }

  const linkCls =
    "tap-size inline-flex min-h-[24px] items-center py-1 text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-400";

  return (
    <Modal title={LOCKED_FILE_TITLE} onClose={onCancel} dismissible={!busy}>
      <form className="space-y-4 text-sm" onSubmit={(e) => void submit(e)} noValidate>
        <p className="text-slate-700 dark:text-slate-300">{LOCKED_FILE_BODY}</p>
        <div className="space-y-1">
          {byCode ? (
            <CodeField
              ref={field}
              label={CODE_LABEL}
              value={secret.recoveryCode}
              onChange={(v) => setSecret({ recoveryCode: v })}
              hint={CODE_HINT}
              error={error}
              disabled={busy}
              dialogFocus
            />
          ) : (
            <PhraseField
              ref={field}
              label={PHRASE_LABEL}
              value={secret.phrase}
              onChange={(v) => setSecret({ phrase: v })}
              autoComplete="current-password"
              error={error}
              disabled={busy}
              dialogFocus
            />
          )}
          <button type="button" className={linkCls} onClick={toggle} disabled={busy}>
            {byCode ? USE_PHRASE_INSTEAD : USE_CODE_INSTEAD}
          </button>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost tap-size" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" className="btn-primary tap-size" disabled={busy} aria-busy={busy}>
            {busy ? LOCKED_FILE_OPENING : LOCKED_FILE_OPEN}
          </button>
        </div>
      </form>
    </Modal>
  );
}
