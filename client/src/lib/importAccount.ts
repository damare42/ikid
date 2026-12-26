/**
 * Which account an import goes into: the import dialog's two decisions, kept
 * pure so they can be tested without a browser.
 *
 * Duplicate detection is per account, so "Not sure — skip for now" as a quiet
 * default once accounts exist made a second, overlapping statement look new.
 * And a name typed into "New account" but never "added" used to be dropped.
 */

/** The select's value: an account id, "" for "Not sure — skip for now", or "choose" for nothing picked yet. */
export type AccountChoice = number | "" | "choose";

/**
 * Where the dialog starts:
 * - the account it was opened for, if any;
 * - no accounts: "" (the new-account fields open instead);
 * - one account: that one;
 * - several: the one most recently imported into;
 * - several, none ever imported into: "choose" — the person picks.
 * "Not sure — skip for now" is never chosen for them once an account exists.
 */
export function defaultImportAccount(
  accounts: { id: number }[],
  status: { id: number | null; lastImportAt: string | null }[],
  initialAccountId?: number | null,
): AccountChoice {
  if (initialAccountId != null) return initialAccountId;
  if (accounts.length === 0) return "";
  if (accounts.length === 1) return accounts[0].id;
  const ids = new Set(accounts.map((a) => a.id));
  let last: { id: number; at: number } | null = null;
  for (const s of status) {
    if (s.id == null || !ids.has(s.id) || !s.lastImportAt) continue;
    const at = Date.parse(s.lastImportAt);
    if (!Number.isNaN(at) && (last == null || at > last.at)) last = { id: s.id, at };
  }
  return last ? last.id : "choose";
}

export type ImportAccountStep =
  | { kind: "create"; name: string }
  | { kind: "use"; accountId: number | null }
  | { kind: "choose"; message: string };

export const CHOOSE_ACCOUNT_MESSAGE =
  "Choose the account this statement is from, or “Not sure — skip for now”.";
export const NAME_ACCOUNT_MESSAGE =
  "Type a name for the new account, or choose one from the list.";

/**
 * What to do when a file is chosen. A name typed into the new-account field
 * is created and used even if "Add account" wasn't pressed — never dropped.
 */
export function importAccountStep(s: {
  addingAccount: boolean;
  newName: string;
  accountId: AccountChoice;
  accountCount: number;
}): ImportAccountStep {
  const name = s.newName.trim();
  if (s.addingAccount && name) return { kind: "create", name };
  if (s.addingAccount) {
    // With no accounts yet the fields open by themselves, and skipping them
    // has always meant "no account". With accounts, "＋ New account…" was a
    // deliberate choice: don't fall back to whatever was selected before it.
    return s.accountCount === 0 ? { kind: "use", accountId: null } : { kind: "choose", message: NAME_ACCOUNT_MESSAGE };
  }
  if (s.accountId === "choose") return { kind: "choose", message: CHOOSE_ACCOUNT_MESSAGE };
  return { kind: "use", accountId: s.accountId === "" ? null : s.accountId };
}

/**
 * An account already called this, ignoring case and spaces at either end.
 * Typing "capital one card" when "Capital One card" exists picks that one
 * rather than making an empty twin of it.
 */
export function existingAccountNamed<T extends { name: string }>(accounts: T[], name: string): T | undefined {
  const want = name.trim().toLocaleLowerCase();
  if (!want) return undefined;
  return accounts.find((a) => a.name.trim().toLocaleLowerCase() === want);
}

/** What the dialog says under the account choice after a name was typed. */
export function accountNoteLine(kind: "added" | "using", name: string): string {
  return kind === "added" ? `Added ${name}.` : `Using ${name}.`;
}
