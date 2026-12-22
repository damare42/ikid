/**
 * Finding duplicate transactions that are already in the ledger.
 *
 * Worth knowing before reading any of this: **exact duplicates cannot exist.**
 * `Transaction.hash` is `@unique`, and the hash covers date, amount, normalised
 * description, normalised merchant and account. If two rows agreed on all five
 * the database would have rejected the second one.
 *
 * So everything that *is* duplicated in someone's ledger got there one of two
 * ways, and they want different treatment:
 *
 *   1. **They overrode the warning.** Import flags a duplicate, the user ticks
 *      "import anyway", and the row is stored with a `:dup-<time>-<n>` suffix
 *      appended to its hash so the unique constraint lets it through. The app
 *      therefore already knows, exactly and for free, which rows were imported
 *      on top of an identical-looking one. No guessing.
 *
 *   2. **The hash couldn't see it.** The same charge arrived twice with
 *      something different about it — a description the bank reworded, a
 *      posting date a day apart, one copy imported before an account existed
 *      and one after. The hash is doing its job; these simply aren't equal by
 *      it. Finding them needs a looser rule, and a looser rule has false
 *      positives.
 *
 * The looser rule here is deliberately narrow: same signed amount, same
 * merchant, dates within a few days. Not description similarity — that is what
 * already failed, since the reason these rows escaped the hash is usually that
 * the text differs.
 *
 * Merchant is in the rule because amount-and-date alone is too loose to act on.
 * Run it over a real year and it pairs a £5.98 transit fare with a £5.98 coffee
 * bought the next day: same number, unrelated events. Merchant is derived from
 * the description by the importer, so two rewordings of one charge usually
 * still land on the same merchant — which is the case worth catching — while
 * coincidences of amount do not.
 *
 * The one thing this must not do is call a recurring charge a duplicate. Two
 * £9.99 subscription payments a month apart are not a mistake, and a tool that
 * says they are is worse than no tool: it trains people to dismiss it, and the
 * one time it is right they delete a real transaction. Hence a tight day
 * window, well inside any billing cycle.
 *
 * Nothing here deletes anything or decides anything. It returns candidates with
 * the reason each was flagged, and a person picks.
 */

export interface DuplicateCandidate {
  id: number;
  date: string; // YYYY-MM-DD
  description: string;
  amount: number;
  merchant: string | null;
  account: string | null;
  /** True when this row's hash carries the force-import marker. */
  forcedOnImport: boolean;
}

export interface DuplicateGroup {
  /** Why these were grouped, in the order they should be trusted. */
  reason: "imported-over-warning" | "same-amount-near-date";
  /** Plain-language version of `reason`, for the UI to show as-is. */
  explanation: string;
  /** How much confidence to place in it — drives ordering, not automation. */
  confidence: "exact" | "likely";
  amount: number;
  rows: DuplicateCandidate[];
}

/** The marker importService appends when a user overrides a duplicate warning. */
export const FORCED_HASH_MARKER = ":dup-";

/**
 * How far apart two postings of the same amount can be and still be suspected
 * of being one charge.
 *
 * Three days, not thirty. A bank re-posting or a double-submitted payment lands
 * within a couple of days; anything weekly or monthly is recurring, and calling
 * that a duplicate is the failure mode that makes the whole feature untrusted.
 * Erring narrow means missing some real duplicates, which is the right way to
 * be wrong when the offered action is deletion.
 */
export const NEAR_DATE_DAYS = 3;

const dayOf = (iso: string) => Math.floor(new Date(`${iso}T00:00:00Z`).getTime() / 86_400_000);

export interface DuplicateInput extends DuplicateCandidate {
  /** Full stored hash, so the forced-import marker can be read off it. */
  hash?: string;
}

/**
 * Groups of transactions that may be the same charge recorded twice.
 *
 * Ordered exact-first, then by amount, largest first — a duplicated £1,400 rent
 * payment distorts the numbers more than a duplicated £3 coffee, and if someone
 * only works through the top of the list they should be working through the
 * part that matters.
 */
export function findDuplicates(txns: DuplicateInput[]): DuplicateGroup[] {
  const rows = txns.map((t) => ({
    ...t,
    forcedOnImport: t.forcedOnImport || (t.hash?.includes(FORCED_HASH_MARKER) ?? false),
  }));

  const groups: DuplicateGroup[] = [];
  const claimed = new Set<number>();

  // --- 1. Rows imported over a duplicate warning ----------------------------
  // Exact by construction. Each forced row is paired with the row it collided
  // with, which is the one sharing its base hash (everything before the
  // marker). A forced row whose original has since been deleted is left alone:
  // there is nothing to compare it against any more, so it is just a
  // transaction, and offering to delete it would be offering to delete the only
  // copy.
  const byHash = new Map<string, DuplicateInput[]>();
  for (const r of rows) {
    if (!r.hash) continue;
    const base = r.hash.split(FORCED_HASH_MARKER)[0];
    const list = byHash.get(base) ?? [];
    list.push(r);
    byHash.set(base, list);
  }
  for (const [, list] of byHash) {
    if (list.length < 2) continue;
    list.forEach((r) => claimed.add(r.id));
    groups.push({
      reason: "imported-over-warning",
      explanation:
        "Identical date, amount, description and merchant. This copy was imported after the app " +
        "flagged it as a duplicate and the warning was overridden.",
      confidence: "exact",
      amount: list[0].amount,
      rows: [...list].sort((a, b) => Number(a.forcedOnImport) - Number(b.forcedOnImport)),
    });
  }

  // --- 2. Same merchant and amount, dates close together --------------------
  // Keyed on merchant *and* exact signed amount, then split into runs that fall
  // inside the day window. Exact amount rather than a tolerance: two charges
  // differing by a penny are two charges.
  const byAmount = new Map<string, DuplicateInput[]>();
  for (const r of rows) {
    if (claimed.has(r.id)) continue;
    const key = `${(r.merchant ?? "").toUpperCase().trim()}|${r.amount}`;
    const list = byAmount.get(key) ?? [];
    list.push(r);
    byAmount.set(key, list);
  }

  for (const [, list] of byAmount) {
    const amount = list[0].amount;
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    let run: DuplicateInput[] = [sorted[0]];
    const flush = () => {
      if (run.length >= 2) {
        groups.push({
          reason: "same-amount-near-date",
          explanation:
            `Same merchant and amount, ${run.length} times within ${NEAR_DATE_DAYS} days. The ` +
            "descriptions differ, so the importer treated them as separate charges — check " +
            "whether they are.",
          confidence: "likely",
          amount,
          rows: run.map((r) => ({ ...r })),
        });
      }
      run = [];
    };
    for (let i = 1; i < sorted.length; i++) {
      if (dayOf(sorted[i].date) - dayOf(sorted[i - 1].date) <= NEAR_DATE_DAYS) {
        run.push(sorted[i]);
      } else {
        flush();
        run = [sorted[i]];
      }
    }
    flush();
  }

  return groups.sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === "exact" ? -1 : 1;
    return Math.abs(b.amount) - Math.abs(a.amount);
  });
}
