/**
 * The offer of a new version (lib/shellUpdate.ts). Never in the way: nothing
 * happens until someone presses a button, and it stays out of sight while the
 * import dialog is open so a reload can't land in the middle of an import.
 *
 * On a phone it's a strip at the top of the page, in the flow like the backup
 * reminder, so it pushes the page down rather than sitting on the dashboard's
 * totals (it used to float over them). From `sm` up there's room beside the
 * content, and it floats at the bottom like the Toast.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { IMPORT_DIALOG_EVENT, isImportDialogOpen } from "../lib/appEvents";
import { watchFocus } from "../lib/focus";
import { shellUpdate } from "../lib/shellUpdate";

/** Phones: a full-width strip in the page's flow, at the very top. */
const PHONE_STRIP = "relative w-full border-b border-slate-300 px-4 py-2 dark:border-slate-700";
/** `sm` and up: the floating card at the bottom, as before. */
const WIDE_FLOAT =
  "sm:fixed sm:inset-x-3 sm:bottom-6 sm:z-40 sm:mx-auto sm:w-auto sm:max-w-md sm:rounded-surface sm:border sm:px-4 sm:py-3 sm:shadow-lg";

export default function UpdateNotice() {
  const state = useSyncExternalStore(shellUpdate.subscribe, shellUpdate.state);
  const [importing, setImporting] = useState(isImportDialogOpen);
  useEffect(() => {
    const onChange = () => setImporting(isImportDialogOpen());
    window.addEventListener(IMPORT_DIALOG_EVENT, onChange);
    return () => window.removeEventListener(IMPORT_DIALOG_EVENT, onChange);
  }, []);

  const update = shellUpdate.get();
  if (!update || importing) return null;
  if (state !== "ready" && state !== "applying" && state !== "elsewhere") return null;

  const elsewhere = state === "elsewhere";
  const applying = state === "applying";
  return (
    <div
      role="status"
      className={`${PHONE_STRIP} ${WIDE_FLOAT} no-print flex flex-wrap items-center gap-x-3 gap-y-2 bg-white text-sm text-slate-800 dark:bg-slate-900 dark:text-slate-100`}
    >
      <span className="min-w-0 flex-1 basis-56">
        {elsewhere
          ? "Ikid was updated in another tab. Reload this one to keep using it."
          : "A new version of Ikid is ready. Your data stays as it is."}
      </span>
      <div className="flex shrink-0 items-center gap-2">
        {elsewhere ? (
          <button className="btn-primary tap-size" onClick={() => void update.reloadNow()}>
            Reload
          </button>
        ) : (
          <>
            <button className="btn-primary tap-size" disabled={applying} onClick={() => void update.apply()}>
              {applying ? "Updating…" : "Update now"}
            </button>
            <button className="btn-ghost tap-size" disabled={applying} onClick={(e) => {
                const done = watchFocus(e.currentTarget);
                update.later();
                done();
              }}>
              Later
            </button>
          </>
        )}
      </div>
    </div>
  );
}
