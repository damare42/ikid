/**
 * Calendar arithmetic, in the one convention the data uses.
 *
 * A transaction date is a calendar day, not an instant. It's stored as that
 * day at UTC midnight — `new Date("2026-10-01")` — by the importer, the API,
 * the backup restore and the demo generator alike, and `toISOString()` turns
 * it back into the same day. So all arithmetic on stored dates is done in UTC:
 * `getUTCMonth`, `Date.UTC(...)`.
 *
 * The mistake this file exists to prevent: building a month window in local
 * time (`new Date(2026, 9, 1)`) and comparing stored dates against it. Local
 * midnight is UTC midnight only in UTC. West of it, the 1st of every month —
 * salary, rent — fell into the previous month; east of it, the previous
 * month's last day leaked in. CI runs in UTC, so it never showed.
 *
 * Local time enters in exactly one place: `today()`, which asks the clock what
 * the date is *where the user is* and expresses it in the stored convention.
 * Everything else here is pure UTC. Lint keeps local-time getters out of the
 * code that touches stored dates (see eslint.config.js).
 *
 * Months are 1-based throughout (October = 10), as in `YYYY-MM`. Overflow is
 * allowed and normalised, as with `Date.UTC`: month 0 is December last year.
 *
 * Dependency-free: the browser version imports it via `@engine/calendar.js`.
 */

/** The user's calendar day, at UTC midnight like every stored date. */
export function today(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

/** `YYYY-MM-DD` of a stored date. */
export const ymdOf = (d: Date): string => d.toISOString().slice(0, 10);

/** `YYYY-MM` of a stored date. */
export const monthKeyOf = (d: Date): string => d.toISOString().slice(0, 7);

/** The calendar day `YYYY-MM-DD`, as a stored date. */
export const dayOf = (ymd: string): Date => new Date(`${ymd.slice(0, 10)}T00:00:00.000Z`);

/** First day of a month. */
export const monthStart = (year: number, month: number): Date => new Date(Date.UTC(year, month - 1, 1));

/** Last moment of a month — inclusive upper bound for a `lte` query. */
export const monthEnd = (year: number, month: number): Date =>
  new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

/** Last moment of a stored date's day. */
export const endOfDay = (d: Date): Date => new Date(d.getTime() + 86_400_000 - 1);

export const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** First day of the month `n` months from `d`'s month. */
export const addMonths = (d: Date, n: number): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));

/** `d` moved by `n` days. */
export const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * 86_400_000);

/** `[year, month]` (1-based) of a stored date. */
export const yearMonthOf = (d: Date): [number, number] => [d.getUTCFullYear(), d.getUTCMonth() + 1];

/** `YYYY-MM` for a year and 1-based month, normalising overflow. */
export const monthKey = (year: number, month: number): string => monthKeyOf(monthStart(year, month));

/** Whole months from `a`'s month to `b`'s month (b later → positive). */
export const monthsBetween = (a: Date, b: Date): number =>
  (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
