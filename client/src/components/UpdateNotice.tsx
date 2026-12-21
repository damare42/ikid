/**
 * The offer of a new version (lib/shellUpdate.ts). Small, at the bottom, and
 * never in the way: nothing happens until someone presses a button, and it
 * stays out of sight while the import dialog is open so a reload can't land
 * in the middle of an import.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { IMPORT_DIALOG_EVENT, isImportDialogOpen } from "../lib/appEvents";
import { shellUpdate } from "../lib/shellUpdate";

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
      className="fixed inset-x-3 bottom-20 z-40 mx-auto flex max-w-md flex-wrap items-center gap-x-3 gap-y-2 rounded-surface border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 shadow-lg sm:bottom-6 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <span className="min-w-0 flex-1">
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
            <button className="btn-ghost tap-size" disabled={applying} onClick={() => update.later()}>
              Later
            </button>
          </>
        )}
      </div>
    </div>
  );
}
