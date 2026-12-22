/**
 * Quarterly investment tracking — the arithmetic.
 *
 * Investment accounts are not like a bank balance. A 401k that went from
 * $94,000 to $102,400 did not "earn" $8,400: you may have put $6,000 of that in
 * yourself. Reporting the balance change as growth is the single most
 * flattering lie a net-worth screen can tell, and in a bull market it tells it
 * every quarter.
 *
 * So each quarter records three numbers — what the account started at, what you
 * contributed, and what it ended at — and the only derived figure anyone should
 * read is the difference:
 *
 *     growth = closing − beginning − contributed
 *
 * Quarterly rather than monthly is a deliberate cadence. These balances come
 * from a statement you have to go and fetch, and asking monthly means either
 * stale data or invented data. Four times a year is a chore people actually
 * complete, and it matches how the statements arrive.
 *
 * Pure, so the in-browser build shares it rather than growing its own copy.
 */

export type QuarterKey = `${number}-Q${1 | 2 | 3 | 4}`;

/**
 * The quarter a date falls in.
 *
 * A date string is read by its digits and a Date by its **UTC** fields. Both
 * on purpose: stored dates in this app are UTC-midnight calendar days, so
 * `getFullYear()` on one returns the previous year for anyone west of
 * Greenwich on 1 January — the same class of bug that has already put a
 * January transaction in the wrong month here. The lint rule that forbids the
 * local getters caught this one.
 */
export function quarterOf(date: Date | string): QuarterKey {
  const [y, m] = typeof date === "string"
    ? [Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1]
    : [date.getUTCFullYear(), date.getUTCMonth()];
  return `${y}-Q${(Math.floor(m / 3) + 1) as 1 | 2 | 3 | 4}`;
}

export function parseQuarter(q: QuarterKey): { year: number; quarter: 1 | 2 | 3 | 4 } {
  const [y, rest] = q.split("-Q");
  return { year: Number(y), quarter: Number(rest) as 1 | 2 | 3 | 4 };
}

/** First and last day of a quarter, as YYYY-MM-DD. */
export function quarterRange(q: QuarterKey): { from: string; to: string } {
  const { year, quarter } = parseQuarter(q);
  const startMonth = (quarter - 1) * 3;
  const endMonth = startMonth + 2;
  const lastDay = new Date(Date.UTC(year, endMonth + 1, 0)).getUTCDate();
  const p = (n: number) => String(n).padStart(2, "0");
  return {
    from: `${year}-${p(startMonth + 1)}-01`,
    to: `${year}-${p(endMonth + 1)}-${p(lastDay)}`,
  };
}

/** The quarter before this one. */
export function previousQuarter(q: QuarterKey): QuarterKey {
  const { year, quarter } = parseQuarter(q);
  return quarter === 1 ? `${year - 1}-Q4` : `${year}-Q${(quarter - 1) as 1 | 2 | 3}`;
}

/** Chronological comparison, usable as a sort comparator. */
export function compareQuarters(a: QuarterKey, b: QuarterKey): number {
  const x = parseQuarter(a);
  const y = parseQuarter(b);
  return x.year - y.year || x.quarter - y.quarter;
}

/**
 * The most recent quarter that has actually finished.
 *
 * You cannot report on a quarter you are standing in: the balance is a live
 * number and the contributions aren't done. Asking for Q2 on 5 May produces a
 * record that is wrong the moment it is saved, so the thing the app asks you to
 * fill in is always the one that has closed.
 */
export function lastClosedQuarter(today: Date = new Date()): QuarterKey {
  return previousQuarter(quarterOf(today));
}

export interface QuarterEntry {
  quarter: QuarterKey;
  /** Balance at the start of the quarter. Vested only, for an RSU account. */
  beginning: number;
  /** Money you added during the quarter. Negative for withdrawals. */
  contributed: number;
  /** Balance at the end of the quarter. Vested only, for an RSU account. */
  closing: number;
  /**
   * RSU accounts: the value still unvested at the end of the quarter.
   *
   * Deliberately kept out of `closing` rather than folded into it. Unvested
   * shares are a promise conditional on still being employed on a future date
   * — leave, and they evaporate. Counting them as a balance overstates net
   * worth, and letting them reach the retirement bridge is worse: the bridge
   * exists to work out what you can actually spend before 59½, and shares you
   * may never receive are the last thing that belongs in it.
   *
   * Tracked rather than ignored, because the amount and its direction of
   * travel are worth seeing. Reported next to the balance, never inside it.
   */
  unvested?: number;
}

export interface QuarterPerformance extends QuarterEntry {
  /** Closing − beginning − contributed. What the market did, in dollars. */
  growth: number;
  /**
   * How much became yours this quarter — the fall in unvested value, where
   * that fall isn't explained by the price moving.
   *
   * Null when the previous quarter's unvested figure isn't known, because
   * "unvested went from unknown to 40,000" supports no conclusion at all.
   */
  vested: number | null;
  /**
   * Growth as a fraction of the money that was actually at risk.
   *
   * Denominator is beginning + half the contributions, not beginning + all of
   * them. Contributions trickle in across the quarter — a payroll deferral
   * lands twenty-six times a year, not on day one — so crediting them with a
   * full quarter of exposure understates the return, and crediting them with
   * none overstates it. Half is the standard approximation (the Modified Dietz
   * method) and is honest about being one: it assumes contributions arrive
   * evenly, which for payroll is very nearly true.
   *
   * Null when there was no money at risk, because a return on nothing is not a
   * number worth printing.
   */
  returnPct: number | null;
}

export function quarterPerformance(e: QuarterEntry, previousUnvested?: number): QuarterPerformance {
  // Growth is computed on the vested balance alone. Unvested value moving
  // with the share price is not a gain you have made; it is a bigger promise.
  const growth = r2(e.closing - e.beginning - e.contributed);
  const exposed = e.beginning + e.contributed / 2;
  return {
    ...e,
    growth,
    vested: previousUnvested != null && e.unvested != null
      ? r2(Math.max(0, previousUnvested - e.unvested))
      : null,
    returnPct: exposed > 0 ? r2((growth / exposed) * 100) : null,
  };
}

export interface SeriesTotals {
  contributed: number;
  growth: number;
  /** Closing balance of the most recent quarter. Vested only. */
  balance: number;
  /** What share of the balance you put in yourself, 0–1. */
  contributedShare: number | null;
  /**
   * Unvested value at the most recent quarter. Reported beside `balance`,
   * never summed into it — see QuarterEntry.unvested.
   */
  unvested: number;
}

/**
 * Totals across a run of quarters, sorted oldest-first by this function.
 *
 * `contributedShare` is the number worth putting on screen next to a balance:
 * it answers "how much of this did I actually save?", which is the question a
 * rising market makes it easy to stop asking.
 */
export function summariseQuarters(entries: QuarterEntry[]): SeriesTotals {
  const sorted = [...entries].sort((a, b) => compareQuarters(a.quarter, b.quarter));
  let contributed = 0;
  let growth = 0;
  for (const e of sorted) {
    const p = quarterPerformance(e);
    contributed = r2(contributed + e.contributed);
    growth = r2(growth + p.growth);
  }

  const last = sorted.length ? sorted[sorted.length - 1] : null;
  const balance = last ? last.closing : 0;
  return {
    contributed,
    growth,
    balance,
    unvested: last?.unvested ?? 0,
    // Four decimals, not two. `r2` rounds money to cents; applied to a 0–1
    // ratio it quantises the answer to whole percentage points, so 15.65%
    // reads back as 16%. Shares and dollars do not share a rounding rule.
    contributedShare: balance > 0 ? Math.round((contributed / balance) * 1e4) / 1e4 : null,
  };
}

/**
 * Quarters with no record yet, oldest first — what the nudge is about.
 *
 * Bounded by `maxBack` so an account added today doesn't demand five years of
 * history nobody has to hand. Returns nothing when everything closed is
 * already recorded, which is the normal state and should be silent.
 */
export function missingQuarters(
  recorded: QuarterKey[],
  opts: { since?: QuarterKey; today?: Date; maxBack?: number } = {},
): QuarterKey[] {
  const today = opts.today ?? new Date();
  const maxBack = opts.maxBack ?? 4;
  const have = new Set(recorded);

  const out: QuarterKey[] = [];
  let q = lastClosedQuarter(today);
  for (let i = 0; i < maxBack; i++) {
    if (opts.since && compareQuarters(q, opts.since) < 0) break;
    if (!have.has(q)) out.push(q);
    q = previousQuarter(q);
  }
  return out.reverse();
}

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Account types
// ---------------------------------------------------------------------------

/**
 * Investment account types, and the tax treatment that makes them different.
 *
 * These are the same four buckets the retirement planner simulates, which is
 * not a coincidence: the reason to tag an account at all is that the tax
 * treatment changes what the money is worth to you and when you can reach it.
 * Tagging them here means the planner can stop asking you to type the balances
 * in by hand.
 *
 * RSUs sit slightly apart. They are a brokerage holding once vested, and the
 * planner treats them as taxable, but they are worth naming separately because
 * the concentration risk is the point — a brokerage account and a pile of your
 * employer's stock are not the same bet, however similar the tax treatment.
 */
export const INVESTMENT_ACCOUNT_TYPES = [
  "401k", "rollover-ira", "roth", "hsa", "rsu", "brokerage",
] as const;

export type InvestmentAccountType = (typeof INVESTMENT_ACCOUNT_TYPES)[number];

export const ACCOUNT_TYPE_LABELS: Record<InvestmentAccountType, string> = {
  "401k": "401(k) / 403(b)",
  "rollover-ira": "Rollover IRA",
  "roth": "Roth IRA / Roth 401(k)",
  "hsa": "HSA",
  "rsu": "RSU / company stock",
  "brokerage": "Taxable brokerage",
};

/** Which bucket of the retirement planner an account type feeds. */
export type PlannerBucket = "trad" | "roth" | "brokerage" | "hsa";

export const PLANNER_BUCKET: Record<InvestmentAccountType, PlannerBucket> = {
  "401k": "trad",
  "rollover-ira": "trad",
  "roth": "roth",
  "hsa": "hsa",
  // Vested RSUs are ordinary taxable holdings: taxed as income at vest, then
  // capital gains on anything after. The planner has no separate concept for
  // them and should not pretend otherwise.
  "rsu": "brokerage",
  "brokerage": "brokerage",
};

export interface PlannerBalances {
  trad: number;
  roth: number;
  /** Contributions only — a Roth's basis is withdrawable before 59½, earnings are not. */
  rothBasis: number;
  brokerage: number;
  hsa: number;
}

/**
 * Roll tagged accounts up into the planner's four buckets.
 *
 * `rothBasis` comes from recorded contributions rather than the balance,
 * because that distinction is load-bearing: the bridge planner spends Roth
 * basis before 59½ and cannot touch the earnings. Taking the whole balance
 * would overstate what is reachable early, which is the one number that page
 * exists to get right.
 */
export function plannerBalances(
  accounts: { type: InvestmentAccountType; balance: number; contributed?: number }[],
): PlannerBalances {
  const out: PlannerBalances = { trad: 0, roth: 0, rothBasis: 0, brokerage: 0, hsa: 0 };
  for (const a of accounts) {
    const bucket = PLANNER_BUCKET[a.type];
    out[bucket] = r2(out[bucket] + a.balance);
    if (bucket === "roth") {
      // No contribution history recorded yet: fall back to the balance. It is
      // the conservative direction for everything except the bridge, and the
      // UI says where the number came from.
      out.rothBasis = r2(out.rothBasis + Math.min(a.contributed ?? a.balance, a.balance));
    }
  }
  return out;
}

/**
 * A series with each quarter's performance, threading the previous quarter's
 * unvested figure through so `vested` can be worked out.
 *
 * A standalone helper because every caller needs it and doing it inline is how
 * one of them ends up passing nothing and silently reporting `vested: null`
 * forever.
 */
export function performanceSeries(entries: QuarterEntry[]): QuarterPerformance[] {
  const sorted = [...entries].sort((a, b) => compareQuarters(a.quarter, b.quarter));
  return sorted.map((e, i) => quarterPerformance(e, i > 0 ? sorted[i - 1].unvested : undefined));
}
