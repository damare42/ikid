/**
 * The small decisions behind the dialogs and phone layouts, kept pure so they
 * can be tested without a browser.
 *
 * The client has no DOM test setup, and the failures these guard against are
 * quiet ones: a dialog whose Tab key walks out into the page behind it, or a
 * review row that says nothing when it was skipped. Nothing throws; the page
 * just stops being usable by keyboard, or stops telling you what happened.
 */

/**
 * Where Tab should send focus inside an open dialog, or null to let the
 * browser move it normally.
 *
 * A native modal `<dialog>` already makes the page behind it inert, but Tab
 * from the last control still leaves the page for the browser's own toolbar
 * before coming back. Wrapping at the ends keeps focus inside the dialog.
 *
 * `current` is the index of the focused element among the dialog's focusable
 * elements, or -1 when focus is on something else (the dialog itself).
 */
export function wrapFocusIndex(current: number, count: number, shift: boolean): number | null {
  if (count <= 0) return null;
  if (current < 0) return shift ? count - 1 : 0;
  if (shift && current === 0) return count - 1;
  if (!shift && current >= count - 1) return 0;
  return null;
}

/**
 * Which button a confirmation starts on. A dangerous one starts on Cancel, so
 * pressing Enter out of habit can't delete anything.
 */
export function confirmInitialFocus(danger: boolean): "cancel" | "confirm" {
  return danger ? "cancel" : "confirm";
}

export interface ReviewRowLike {
  valid: boolean;
  duplicate: boolean;
  force?: boolean;
  problems: string[];
}

export type ReviewRowStatus =
  | { kind: "invalid"; label: string; detail: string }
  | { kind: "duplicate"; label: string }
  | null;

/**
 * What the import review says about a row. Only exceptions get a word: a row
 * that will import normally shows nothing, so the eye lands on the rows that
 * need a decision.
 */
export function reviewRowStatus(row: ReviewRowLike): ReviewRowStatus {
  if (!row.valid) {
    return { kind: "invalid", label: "Couldn't read this row", detail: row.problems.join("; ") };
  }
  if (row.duplicate) return { kind: "duplicate", label: "Already in Ikid" };
  return null;
}

/** A row that won't be imported as things stand (drawn faded). */
export function reviewRowSkipped(row: ReviewRowLike): boolean {
  return !row.valid || (row.duplicate && !row.force);
}

/**
 * The drop zone's words. On a phone there is nothing to drop a file from, so
 * it asks you to choose one instead.
 */
export function dropZoneCopy(coarsePointer: boolean): { title: string; hint: string } {
  return coarsePointer
    ? { title: "Choose a statement file", hint: "CSV or PDF from your bank's website" }
    : { title: "Drop a statement file here", hint: "or click to choose one. CSV or PDF from any bank." };
}

export interface TxnCardLike {
  description: string;
  merchant?: { name: string } | null;
  account?: { name: string } | null;
}

/** Line 1 of a transaction card: the merchant, or the bank's text if none. */
export function txnCardTitle(t: TxnCardLike): string {
  return t.merchant?.name || t.description;
}

/** The account on line 2 of a transaction card. */
export function txnCardAccount(t: TxnCardLike): { label: string; unassigned: boolean } {
  return t.account ? { label: t.account.name, unassigned: false } : { label: "unassigned", unassigned: true };
}
