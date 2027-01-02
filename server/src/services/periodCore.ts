/**
 * Which month a screen should open on when nobody has picked one.
 *
 * The obvious answer — today's month — is wrong on the first day or two of
 * every month, and it is wrong in the most visible place: the dashboard is
 * the first screen anyone sees. On the 1st there is usually nothing in the
 * current month yet, so the app opened on a blank page with an empty chart and
 * $0 everywhere, having said nothing about why.
 *
 * CI caught this on the demo before a visitor did. The generated dataset is
 * anchored to the day it is built and never invents the future, so a build that
 * ran at 00:58 on the 1st produced a "current month" containing nothing, and the
 * dashboard's own invariant test — income must be greater than zero — failed.
 * The test was right. Every visitor on the 1st of a month would have seen the
 * same empty screen.
 *
 * The rule below keeps the useful default and drops the useless one: show this
 * month as soon as anything has happened in it, and until then show the last
 * month that did. On the 2nd with three transactions you get this month, which
 * is what you asked for; on the 1st with none you get a page with numbers on it
 * rather than an apology.
 *
 * A real user hits this too — anyone who imports statements monthly rather than
 * daily opens the app to an empty dashboard for the first week.
 */

import { endOfDay, monthEnd, monthKeyOf, monthStart, today } from "./calendar.js";

/** A month key, `YYYY-MM`. */
export type MonthKey = string;

/** The month of a stored date (calendar day at UTC midnight — see calendar.ts). */
export const monthKeyOfDate = (d: Date): MonthKey => monthKeyOf(d);

/** What a month contains, as far as choosing one to look at is concerned. */
export interface MonthActivity {
  key: MonthKey;
  hasIncome: boolean;
  hasSpending: boolean;
}

/**
 * "Any transaction" turned out to be too weak a test, and the first attempt at
 * this fix shipped with it. On the 1st of September the generated data held two
 * coffees and no salary — technically an active month, and the dashboard opened
 * on it showing $0 income, a 0% savings rate and every Conscious Spending Plan
 * bucket at 0%, because all of those are ratios of income. Two coffees is not a
 * month.
 *
 * A month is worth opening on when it has both sides of the ledger.
 */
const isSubstantial = (m: MonthActivity) => m.hasIncome && m.hasSpending;

/**
 * @param requested  an explicit `YYYY-MM` from the caller — always honoured,
 *                   including when it is empty. Choosing a month and being
 *                   silently moved to a different one would be worse than an
 *                   empty screen.
 * @param months     what each month with any activity actually contains.
 * @param now        the clock, injected so this is testable without mocking it
 *                   ("this month" is the month it is where the user is) — or
 *                   the current month itself, for a caller whose "now" is a
 *                   stored date rather than the clock (the demo's newest row).
 */
export function resolveMonth(
  requested: string | undefined,
  months: Iterable<MonthActivity>,
  now: Date | MonthKey = new Date(),
): MonthKey {
  if (requested && /^\d{4}-\d{2}$/.test(requested)) return requested;

  const current = typeof now === "string" ? now : monthKeyOf(today(now));
  const all = [...months].sort((a, b) => a.key.localeCompare(b.key));
  if (all.length === 0) return current;

  // Once this month has both income and spending in it, it is the month you
  // meant. Anything else would be second-guessing a question you didn't ask.
  const thisMonth = all.find((m) => m.key === current);
  if (thisMonth && isSubstantial(thisMonth)) return current;

  // Otherwise the most recent month that does — never a future one. A dataset
  // can legitimately hold future-dated rows (a scheduled transfer), and opening
  // on next month because one payment is pencilled in would be its own bug.
  const past = all.filter((m) => m.key <= current);
  const substantial = past.filter(isSubstantial);
  if (substantial.length > 0) return substantial[substantial.length - 1].key;

  // No month has both. Someone between jobs, or a half-finished first import:
  // show the most recent month that has anything at all rather than a blank.
  return past.length > 0 ? past[past.length - 1].key : current;
}

/**
 * Which calendar year the dashboard's Year view opens on when nobody has
 * picked one — the same problem as the month, a month later in the calendar.
 *
 * On 1 January "year to date" is a day old and usually empty, so the Year view
 * came up on zeros and offered no way to see the year that had just ended.
 * Same rule as resolveMonth: this year as soon as it has both income and
 * spending in it, until then the most recent year that does, never a future
 * one. An explicit year is always honoured, even an empty one.
 */
export function resolveYear(
  requested: string | number | undefined,
  months: Iterable<MonthActivity>,
  now: Date | MonthKey = new Date(),
): number {
  const asked = typeof requested === "number" ? String(requested) : requested;
  if (asked && /^\d{4}$/.test(asked)) return Number(asked);

  const current = Number((typeof now === "string" ? now : monthKeyOf(today(now))).slice(0, 4));
  const years = new Map<number, MonthActivity>();
  for (const m of months) {
    const y = Number(m.key.slice(0, 4));
    const acc = years.get(y) ?? { key: String(y), hasIncome: false, hasSpending: false };
    acc.hasIncome ||= m.hasIncome;
    acc.hasSpending ||= m.hasSpending;
    years.set(y, acc);
  }
  const thisYear = years.get(current);
  if (thisYear && isSubstantial(thisYear)) return current;

  const past = [...years.keys()].filter((y) => y <= current).sort((a, b) => a - b);
  const substantial = past.filter((y) => isSubstantial(years.get(y)!));
  if (substantial.length > 0) return substantial[substantial.length - 1];
  return past.length > 0 ? past[past.length - 1] : current;
}

/**
 * The window a Year view covers. The current year runs from 1 January to the
 * end of today — "year to date", never complete. Any other year is the whole
 * calendar year, 1 January to the last moment of 31 December.
 *
 * @param now  today, as a stored date (calendar.ts `today()`), or the demo's
 *             newest row.
 */
export function yearWindow(year: number, now: Date): { from: Date; to: Date; toDate: boolean } {
  const toDate = year === now.getUTCFullYear();
  return {
    from: monthStart(year, 1),
    to: toDate ? endOfDay(now) : monthEnd(year, 12),
    toDate,
  };
}

/** `YYYY-YTD` for the year in progress, `YYYY` for a whole year. */
export const yearLabel = (year: number, toDate: boolean): string => (toDate ? `${year}-YTD` : String(year));

/**
 * `range=year` asks for a Year view; `range=ytd` is the older spelling, kept
 * so links and Back history from before the year picker still open. `year`
 * is honoured only as four digits — anything else falls back to the default.
 */
export function yearQuery(range: unknown, year: unknown): { yearMode: boolean; year?: string } {
  const yearMode = range === "year" || range === "ytd";
  const y = typeof year === "string" && /^\d{4}$/.test(year) ? year : undefined;
  return { yearMode, year: yearMode ? y : undefined };
}
