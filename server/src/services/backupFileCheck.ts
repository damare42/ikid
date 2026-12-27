/**
 * Is this file an Ikid backup file at all? Asked before anything offers to
 * replace what's here with it.
 *
 * Settings' "Restore from a backup file…" used to show "Everything … will be
 * deleted and replaced" for any file, a bank statement included, and only
 * after "Replace everything" say the file wasn't valid. Nothing was lost,
 * but nobody should be asked to agree to deleting everything for a file
 * that was never going to be used.
 *
 * Cheap on purpose: read as JSON, with the export's `format` marker (or
 * the locked backup's). The
 * full check (exportService.parseExportDocument, with zod) still runs on
 * restore; this one only has to tell a backup file from a statement, a PDF
 * or a photo, and it has no dependencies so the app's own pages can use it.
 *
 * Pure, tested in server/src/tests/settings-browser.test.ts.
 */

/** The `format` of every file Ikid's "Save a backup file" / export writes. */
export const EXPORT_FORMAT = "ikid-export";

/**
 * The `format` of a locked backup file: the same export, scrambled with
 * App lock (see lockCore `sealExport` and docs/EXPORT-FORMAT.md). Saved
 * whenever the lock is on.
 */
export const LOCKED_EXPORT_FORMAT = "ikid-export-locked";

function formatOf(text: string): unknown {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return undefined;
  }
  return !!doc && typeof doc === "object" && !Array.isArray(doc) ? (doc as { format?: unknown }).format : undefined;
}

/** True when `text` reads as an Ikid backup (export) file, locked or not. */
export function looksLikeBackupFile(text: string): boolean {
  const format = formatOf(text);
  return format === EXPORT_FORMAT || format === LOCKED_EXPORT_FORMAT;
}

/** True when `text` reads as a locked backup file: it needs the phrase or code before anything else. */
export function looksLikeLockedBackupFile(text: string): boolean {
  return formatOf(text) === LOCKED_EXPORT_FORMAT;
}
