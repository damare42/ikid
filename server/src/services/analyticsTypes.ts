/**
 * The accounting conventions, and nothing else.
 *
 * These four predicates decide what the whole app calls income and spending.
 * They live in their own dependency-free file because more than one runtime
 * needs them: the server computes analytics from SQLite, and the hosted demo
 * computes the same analytics in a browser with no database at all. If each
 * had its own copy of "what counts as spending", the demo would eventually
 * disagree with the product about the only thing it exists to demonstrate.
 *
 * Kept import-free on purpose — anything imported here gets pulled into the
 * browser bundle too. (calendar.ts, re-exported below, is itself dependency-free.)
 */

export interface SlimTxn {
  date: Date;
  amount: number;
  isTransfer: boolean;
  categoryId: number | null;
  categoryName: string;
  categoryColor: string;
  categoryType: string;
  merchantName: string;
}

/**
 * A transaction is a transfer when flagged OR categorized as a transfer-type
 * category (Transfers, Savings). Either way it is never income or spending —
 * paying a credit-card bill must not double-count.
 */
export const isTransferTxn = (t: SlimTxn): boolean => t.isTransfer || t.categoryType === "transfer";

/** Investment purchases are contributions, not consumption. */
export const isInvestment = (t: SlimTxn): boolean =>
  t.amount < 0 && !isTransferTxn(t) && t.categoryName === "Investment";

export const isExpense = (t: SlimTxn): boolean =>
  t.amount < 0 && !isTransferTxn(t) && !isInvestment(t);

export const isIncome = (t: SlimTxn): boolean => t.amount > 0 && !isTransferTxn(t);

/** The two sides the dashboard totals: its Income and Spending figures. */
export type TxnKind = "income" | "spending";

/**
 * Whether a transaction counts towards the dashboard's Income or Spending
 * figure. Transactions → "Income only" / "Spending only" filters with this, so
 * the list a card opens adds up to the card.
 */
export const isKind = (t: SlimTxn, kind: TxnKind): boolean =>
  kind === "income" ? isIncome(t) : isExpense(t);

/** A stored transaction with its category and merchant, in either store. */
export interface SlimSource {
  date: Date;
  amount: number;
  isTransfer: boolean;
  categoryId: number | null;
  category?: { name: string; color?: string | null; type: string } | null;
  merchant?: { name: string } | null;
}

/**
 * The flattening every aggregation and the kind filter use. The defaults
 * matter: a row with no category counts as an ordinary expense ("Unknown"),
 * never a transfer, so it still shows up in spending.
 */
export const slimTxn = (r: SlimSource): SlimTxn => ({
  date: r.date,
  amount: r.amount,
  isTransfer: Boolean(r.isTransfer),
  categoryId: r.categoryId ?? null,
  categoryName: r.category?.name ?? "Unknown",
  categoryColor: r.category?.color ?? "#9ca3af",
  categoryType: r.category?.type ?? "expense",
  merchantName: r.merchant?.name ?? "Unknown",
});

/** The month of a stored date — see calendar.ts for why this is UTC. */
export { monthKeyOf } from "./calendar.js";

export const round2 = (n: number): number => Math.round(n * 100) / 100;
