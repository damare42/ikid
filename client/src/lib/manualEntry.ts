/**
 * "Add a transaction by hand": what the form starts with.
 *
 * It used to open on Income with the Salary category, so a cash lunch typed
 * in a hurry became +$12.50 of salary. Most things people add by hand are
 * spending (cash, a payment the bank file missed), so it opens on Expense
 * with no category, and Ikid works the category out from the description.
 * With only one account there is nothing to choose, so that account is
 * picked.
 */
export type EntryKind = "income" | "expense";

export function manualEntryDefaults(accounts: readonly { id: number }[]): {
  kind: EntryKind;
  categoryId: number | "";
  accountId: number | "";
} {
  return {
    kind: "expense",
    categoryId: "",
    accountId: accounts.length === 1 ? accounts[0].id : "",
  };
}
