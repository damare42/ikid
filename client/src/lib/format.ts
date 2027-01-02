let currency = "USD";
export function setCurrency(c: string) {
  currency = c || "USD";
}

export function fmtMoney(n: number, opts: Intl.NumberFormatOptions = {}): string {
  // Nothing spent is "$0.00", not "-$0.00": a total built from negated
  // amounts is -0 when there are none, and anything under half a cent rounds
  // to zero anyway.
  if (Math.abs(n) < 0.005) n = 0;
  return n.toLocaleString("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2,
    ...opts,
  });
}

/**
 * Signed, always to the cent. For ledgers and reconciliation, where a single
 * cent is frequently the thing being looked for.
 */
export function fmtSigned(n: number): string {
  return (n > 0 ? "+" : "") + fmtMoney(n, { maximumFractionDigits: 2 });
}

/**
 * Signed, but following fmtMoney's magnitude rule — cents only below $1,000.
 *
 * For headline figures sitting next to other headline figures. On the
 * dashboard, Income and Spending round at four digits while Net Savings was
 * forcing cents, so one card read "+$1,057.95" beside "$3,387": visually
 * inconsistent, and two characters too wide for the card, which clipped it.
 */
export function fmtSignedCompact(n: number): string {
  return (n > 0 ? "+" : "") + fmtMoney(n);
}

export function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function fmtMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "short", year: "2-digit" });
}

/**
 * "December 2026". fmtMonth's "Dec 26" suits a chart axis, but in a sentence
 * it reads as the 26th of December.
 */
export function fmtMonthLong(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

/**
 * The months an average covers, for a label: "Nov 2026", "Apr–Sep 2026",
 * "Nov 2025–Apr 2026". Says which months, so two pages can be compared.
 */
export function fmtMonthRange(from: string, to: string): string {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  if (!fm || !tm) return from === to ? from : `${from}–${to}`;
  const mon = (y: number, m: number) => new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "short" });
  if (from === to) return `${mon(fy, fm)} ${fy}`;
  if (fy === ty) return `${mon(fy, fm)}–${mon(ty, tm)} ${ty}`;
  return `${mon(fy, fm)} ${fy}–${mon(ty, tm)} ${ty}`;
}

/** "average of Apr–Sep 2026, 6 months", or "" without a window. */
export function averageOf(w: { from: string; to: string; months?: number } | null | undefined): string {
  if (!w) return "";
  const n = w.months;
  return `average of ${fmtMonthRange(w.from, w.to)}` + (n && n > 1 ? `, ${n} months` : "");
}

export function pct(n: number): string {
  return `${Math.round(n)}%`;
}

export function monthInputValue(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
