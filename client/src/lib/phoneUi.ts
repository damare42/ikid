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
  /** For a look-alike stored under another account (or none): where it is. */
  alreadyIn?: { accountId: number | null; accountName: string | null } | null;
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
  if (row.duplicate) {
    // Say where, when it's somewhere other than the account being imported
    // into: that's what tells you it's the same statement again.
    if (row.alreadyIn) {
      const where = row.alreadyIn.accountName ? `in ${row.alreadyIn.accountName}` : "no account";
      return { kind: "duplicate", label: `Already in Ikid (${where})` };
    }
    return { kind: "duplicate", label: "Already in Ikid" };
  }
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

// ---------------------------------------------------------------------------
// Import review: "Check these"
// ---------------------------------------------------------------------------

export interface CheckRowLike extends ReviewRowLike {
  suggestedCategoryId: number | null;
  /** Left out of income and spending as things stand. */
  transfer: boolean;
  personPayment: boolean;
  /** The user picked this row's category in the review. */
  chosen?: boolean;
}

export type CheckFilter = "all" | "needCategory" | "leftOut" | "toPeople";

/** Which "Check these" groups a row is in. Rows that won't be imported are in none. */
export function checkGroups(row: CheckRowLike): { needCategory: boolean; leftOut: boolean; toPeople: boolean } {
  if (reviewRowSkipped(row)) return { needCategory: false, leftOut: false, toPeople: false };
  return {
    needCategory: row.suggestedCategoryId == null,
    leftOut: row.transfer,
    toPeople: row.personPayment && !row.transfer,
  };
}

export interface CheckCounts {
  /** Every row in the file, for the All chip. */
  total: number;
  /** Rows in at least one group — a row is counted once. */
  toCheck: number;
  needCategory: number;
  leftOut: number;
  toPeople: number;
}

export function checkCounts(rows: CheckRowLike[]): CheckCounts {
  const c: CheckCounts = { total: rows.length, toCheck: 0, needCategory: 0, leftOut: 0, toPeople: 0 };
  for (const r of rows) {
    const g = checkGroups(r);
    if (g.needCategory) c.needCategory++;
    if (g.leftOut) c.leftOut++;
    if (g.toPeople) c.toPeople++;
    if (g.needCategory || g.leftOut || g.toPeople) c.toCheck++;
  }
  return c;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The review's summary line: a headline and the non-zero parts, e.g.
 * "Check these 2 before importing" · "1 left out of your totals" ·
 * "1 payment to a person". With nothing to check, just the reassurance.
 */
export function checkSummary(c: CheckCounts): { headline: string; parts: string[]; clear: boolean } {
  if (c.toCheck === 0) return { headline: "Everything has a category.", parts: [], clear: true };
  const parts: string[] = [];
  if (c.needCategory) parts.push(`${c.needCategory} ${c.needCategory === 1 ? "needs" : "need"} a category`);
  if (c.leftOut) parts.push(`${c.leftOut} left out of your totals`);
  if (c.toPeople) parts.push(plural(c.toPeople, "payment to a person", "payments to people"));
  return { headline: `Check these ${c.toCheck} before importing`, parts, clear: false };
}

/** The chips, in order, with their counts. */
export function checkChips(c: CheckCounts): { filter: CheckFilter; label: string; count: number }[] {
  return [
    { filter: "all", label: "All", count: c.total },
    { filter: "needCategory", label: "Need a category", count: c.needCategory },
    { filter: "leftOut", label: "Left out of totals", count: c.leftOut },
    { filter: "toPeople", label: "Payments to people", count: c.toPeople },
  ];
}

/** Where the review opens: the first group with something in it, else All. */
export function initialCheckFilter(c: CheckCounts): CheckFilter {
  if (c.needCategory) return "needCategory";
  if (c.leftOut) return "leftOut";
  if (c.toPeople) return "toPeople";
  return "all";
}

export function inCheckFilter(row: CheckRowLike, filter: CheckFilter): boolean {
  if (filter === "all") return true;
  return checkGroups(row)[filter];
}

/** The grey note under a row in "Left out of totals" or "Payments to people". */
export function checkNote(row: CheckRowLike): string | null {
  const g = checkGroups(row);
  if (g.leftOut) {
    return row.chosen
      ? "Left out of your totals."
      : "Left out of your totals: looks like money moved between your own accounts. If it was a payment, pick a category.";
  }
  if (g.toPeople) {
    return row.chosen ? "Paid to a person. Counted as spending." : "Paid to a person. Counted as spending; pick the right category.";
  }
  return null;
}

/**
 * A row after the user picks its category. The choice decides whether it
 * counts: a transfer-type category leaves it out of the totals, anything else
 * (including Unknown) counts it — even when the bank's text says "TRANSFER".
 */
export function withChosenCategory<R extends CheckRowLike>(
  row: R,
  category: { id: number; name: string; type: string } | null,
): R & { chosen: true; suggestedCategoryName: string | null } {
  return {
    ...row,
    suggestedCategoryId: category?.id ?? null,
    suggestedCategoryName: category?.name ?? null,
    transfer: category?.type === "transfer",
    chosen: true,
  };
}

/** "Import 1 transaction", "Import 12 transactions". */
export function importButtonLabel(n: number): string {
  return `Import ${plural(n, "transaction", "transactions")}`;
}

/** The done step's first line. */
export function importedLine(created: number, duplicates: number): string {
  const base = `Imported ${plural(created, "transaction", "transactions")}`;
  return duplicates > 0 ? `${base}, skipped ${duplicates} already in Ikid.` : `${base}.`;
}

/**
 * How many rows the done step can say were "already in Ikid".
 *
 * Rows the review flagged and the person left unticked go to the server as
 * `skip`, so the server's own `duplicates` count only covers rows it caught
 * itself at commit. Counting only that made "skipped N already in Ikid" say 0
 * on nearly every re-import. Both together are what was really left out.
 */
export function skippedAsDuplicates(rows: ReviewRowLike[], serverDuplicates: number): number {
  const leftUnticked = rows.filter((r) => r.valid && r.duplicate && !r.force).length;
  return leftUnticked + Math.max(0, serverDuplicates);
}

/**
 * The review's line when there is nothing new in the file — every row is
 * already in Ikid (or couldn't be read). Replaces "Everything has a
 * category." beside a disabled "Import 0 transactions", which read as if
 * something was wrong. Null while anything would be imported.
 */
export function nothingNewLine(rows: ReviewRowLike[]): string | null {
  if (rows.length === 0) return null;
  if (rows.some((r) => !reviewRowSkipped(r))) return null;
  const dups = rows.filter((r) => r.valid && r.duplicate).length;
  if (dups === 0) return null; // nothing readable: the row errors say why
  if (dups === rows.length) {
    return dups === 1
      ? "This row is already in Ikid. Nothing new to import."
      : `All ${dups} rows are already in Ikid. Nothing new to import.`;
  }
  const unread = rows.length - dups;
  return `Nothing new to import: ${plural(dups, "row is", "rows are")} already in Ikid and ${plural(unread, "row", "rows")} couldn't be read.`;
}
