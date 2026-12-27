/**
 * The fields App lock asks with: a phrase (with Show/Hide) and a recovery
 * code. Each has a real <label>, its hint and error tied to it with
 * aria-describedby, and the error is announced (role="alert") — so a screen
 * reader hears "That phrase didn't unlock Ikid" without hunting for it.
 *
 * `disabled` makes a field read-only rather than disabled: a disabled input
 * loses focus to the page, so after a wrong phrase the cursor wouldn't be
 * back in the field to try again.
 */
import { forwardRef, useId, useState } from "react";
import { HIDE, SHOW } from "../lib/lockCopy";

const ERROR_CLS =
  "rounded-surface border border-rose-600 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-400 dark:bg-slate-900 dark:text-rose-200";

export function FieldError({ id, message }: { id?: string; message: string | null }) {
  if (!message) return null;
  return <p id={id} role="alert" className={ERROR_CLS}>{message}</p>;
}

export const PhraseField = forwardRef<HTMLInputElement, {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** "current-password" to unlock, "new-password" when choosing one (lets a password manager save it). */
  autoComplete: "current-password" | "new-password";
  hint?: string;
  error?: string | null;
  disabled?: boolean;
  /** Inside a `Modal`: the field it focuses when it opens. */
  dialogFocus?: boolean;
}>(function PhraseField({ label, value, onChange, autoComplete, hint, error, disabled, dialogFocus }, ref) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const described = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-800 dark:text-slate-100">{label}</label>
      <div className="flex gap-2">
        <input
          ref={ref}
          id={id}
          type={visible ? "text" : "password"}
          className="input min-h-[44px] w-full"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          readOnly={disabled}
          aria-disabled={disabled || undefined}
          data-autofocus={dialogFocus ? "" : undefined}
        />
        <button
          type="button"
          className="btn-ghost tap-size shrink-0"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-controls={id}
        >
          {visible ? HIDE : SHOW}
        </button>
      </div>
      {hint && <p id={`${id}-hint`} className="text-xs text-slate-600 dark:text-slate-400">{hint}</p>}
      <FieldError id={`${id}-error`} message={error ?? null} />
    </div>
  );
});

export const CodeField = forwardRef<HTMLInputElement, {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  error?: string | null;
  disabled?: boolean;
  /** For "the last 4 characters": a short field. */
  short?: boolean;
  /** Inside a `Modal`: the field it focuses when it opens. */
  dialogFocus?: boolean;
}>(function CodeField({ label, value, onChange, hint, error, disabled, short, dialogFocus }, ref) {
  const id = useId();
  const described = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-800 dark:text-slate-100">{label}</label>
      <input
        ref={ref}
        id={id}
        type="text"
        className={`input min-h-[44px] font-mono uppercase tracking-wider ${short ? "w-32" : "w-full"}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        maxLength={short ? 8 : 64}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        readOnly={disabled}
        aria-disabled={disabled || undefined}
        data-autofocus={dialogFocus ? "" : undefined}
      />
      {hint && <p id={`${id}-hint`} className="text-xs text-slate-600 dark:text-slate-400">{hint}</p>}
      <FieldError id={`${id}-error`} message={error ?? null} />
    </div>
  );
});
