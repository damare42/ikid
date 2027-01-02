import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend,
  Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { CategoryDTO, DashboardSummary, MonthlyPoint, NetWorthSummary } from "@shared/types";
import type { DemoStatusDTO } from "@shared/demo";
import { useFetch } from "../hooks/useFetch";
import { IS_DEMO } from "../lib/api";
import { fmtDate, fmtMoney, fmtMonth, fmtMonthLong, fmtSigned, fmtSignedCompact, monthInputValue, pct } from "../lib/format";
import { Badge, Card, ErrorNote, Modal, ProgressBar, Spinner, StatCard } from "../components/ui";
import { MonthBreakdownModal } from "../components/MonthBreakdownModal";
import { legendLabel, useChartColors } from "../lib/chartColors";
import { txnCardAccount, txnCardTitle } from "../lib/phoneUi";

interface CspBucket {
  key: string;
  label: string;
  total: number;
  pctOfIncome: number;
  targetLow: number;
  targetHigh: number;
  color: string;
  categories: { id: number | null; name: string; color: string; total: number; count: number }[];
}

interface CspBreakdown {
  month: string;
  from: string;
  to: string;
  income: number;
  allocated: number;
  unallocated: number;
  buckets: CspBucket[];
  /** False while the period is still running — see the note where it's used. */
  complete: boolean;
}

function YearTotalsModal({ monthly, onClose }: { monthly: MonthlyPoint[]; onClose: () => void }) {
  const totalIncome = monthly.reduce((s, p) => s + p.income, 0);
  const totalExpenses = monthly.reduce((s, p) => s + p.expenses, 0);
  const totalSavings = totalIncome - totalExpenses;
  // Averages exclude the current (partial) month so they aren't skewed low.
  const complete = monthly.slice(0, -1);
  const n = Math.max(1, complete.length);
  const avgIncome = complete.reduce((s, p) => s + p.income, 0) / n;
  const avgExpenses = complete.reduce((s, p) => s + p.expenses, 0) / n;
  const first = monthly[0]?.month ?? "";
  const last = monthly[monthly.length - 1]?.month ?? "";

  const Row = ({ label, total, avg, tone }: { label: string; total: number; avg: number; tone?: string }) => (
    <tr className="border-b border-slate-100 dark:border-slate-800">
      <td className="py-2 font-medium">{label}</td>
      <td className={`py-2 text-right font-bold tabular-nums ${tone ?? ""}`}>{fmtMoney(total)}</td>
      <td className="py-2 text-right tabular-nums text-slate-500">{fmtMoney(avg)}/mo</td>
    </tr>
  );

  return (
    <Modal title={`Totals — ${fmtMonth(first)} to ${fmtMonth(last)}`} onClose={onClose}>
      <div className="overflow-x-auto">
        {/* Scrolls sideways rather than squashing. On a phone these columns are
            wider than the screen, and a table that drags the whole page into
            horizontal scrolling is the worse of the two failures. */}
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
              <th className="py-1 text-left"></th>
              <th className="py-1 text-right">Total</th>
              <th className="py-1 text-right">Average</th>
            </tr>
          </thead>
          <tbody>
            <Row label="Income" total={totalIncome} avg={avgIncome} tone="text-emerald-600 dark:text-emerald-400" />
            <Row label="Expenses" total={totalExpenses} avg={avgExpenses} tone="text-rose-600 dark:text-rose-400" />
            <Row
              label="Net saved"
              total={totalSavings}
              avg={avgIncome - avgExpenses}
              tone={totalSavings >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}
            />
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-400">
        Totals cover all {monthly.length} months shown (including the current month so far). Averages
        use the {n} complete months, so the in-progress month doesn't skew them. Savings rate over the
        period: {totalIncome > 0 ? Math.round((totalSavings / totalIncome) * 100) : 0}%.
      </p>
    </Modal>
  );
}

function CspDetailModal({ csp, onClose, onOpenCategory }: {
  csp: CspBreakdown;
  onClose: () => void;
  onOpenCategory: (categoryId: number | null) => void;
}) {
  const label = periodTitle(csp.month);
  return (
    <Modal title={`Conscious Spending Plan — ${label}`} onClose={onClose} wide>
      <div className="mb-3 text-sm text-slate-500">
        Take-home income: <b className="text-slate-800 dark:text-slate-100">{fmtMoney(csp.income)}</b>
        {" · "}savings is the leftover after spending and investing
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {csp.buckets.map((b) => (
          <section key={b.key} className="rounded-surface border border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-1 flex items-center justify-between">
              <Badge color={b.color}>{b.label}</Badge>
              <span className="font-bold tabular-nums">{fmtMoney(b.total)}</span>
            </div>
            <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
              <span>
                target {b.targetLow === b.targetHigh ? `${b.targetLow}%` : `${b.targetLow}–${b.targetHigh}%`} of income
              </span>
              <span className="font-semibold">{b.pctOfIncome}% actual</span>
            </div>
            <ProgressBar pct={b.targetHigh > 0 ? (b.pctOfIncome / b.targetHigh) * 100 : 0} color={b.color} />
            {b.categories.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">
                {b.key === "savings"
                  ? "Income − fixed costs − investments − guilt-free spending."
                  : "Nothing in this bucket for the period."}
              </p>
            ) : (
              <div className="mt-2 space-y-0.5">
                {b.categories.map((c) => (
                  <button
                    key={c.name}
                    className="flex w-full items-center justify-between rounded px-1.5 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                    onClick={() => onOpenCategory(c.id)}
                    title="View these transactions"
                  >
                    <span className="flex items-center gap-2">
                      <Badge color={c.color}>{c.name}</Badge>
                      <span className="text-xs text-slate-400">×{c.count}</span>
                    </span>
                    <span className="tabular-nums">{fmtMoney(c.total)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
      <p className="mt-3 text-right text-xs text-slate-400">Click any category to see its transactions.</p>
    </Modal>
  );
}

/**
 * What an empty Ikid shows instead of a dashboard of zeros: the one thing to
 * do next, and how. A health score and empty charts on day one say "you're
 * doing badly" when the truth is "nothing's here yet".
 */
function FirstStatement() {
  return (
    <div className="card mx-auto max-w-xl space-y-4 py-8 text-center">
      <h1 className="font-heading text-2xl font-extrabold tracking-tight">Add your first statement</h1>
      <p className="text-slate-700 dark:text-slate-300">
        Download a statement from your bank's website (usually under Statements, Activity or Download) as a
        CSV or PDF file, then add it here. It's read on this device; nothing is uploaded.
      </p>
      <div>
        <button className="btn-primary !px-6 !py-3 !text-base" onClick={() => window.dispatchEvent(new Event("ikid:open-import"))}>
          Add a statement
        </button>
      </div>
      <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
        <a href="#/transactions" className="tap-size inline-flex items-center font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-400">
          Add a transaction by hand
        </a>
        <a href="#/settings" className="tap-size inline-flex items-center font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-400">
          I have a backup file
        </a>
      </div>
    </div>
  );
}

/**
 * A stat card that opens a page. A real button so it is reachable by keyboard;
 * the ring shows where focus is, and min-h keeps a phone tap target at 44px.
 */
/**
 * How a period the API describes reads in a title: "2027 year to date" for
 * the year in progress, "2026" for a whole year, the month otherwise.
 */
function periodTitle(month: string): string {
  if (month.endsWith("YTD")) return `${month.slice(0, 4)} year to date`;
  if (/^\d{4}$/.test(month)) return month;
  return fmtMonth(month);
}

const STAT_LINK =
  "block min-h-[44px] rounded-surface text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950";

export default function Dashboard() {
  const c = useChartColors();
  // Month/range live in the URL so browser Back returns to the exact view.
  const [params, setParams] = useSearchParams();
  // Deliberately not defaulted to the current month here. Asking the API for
  // "this month" is wrong on the 1st, when nothing has happened in it yet and
  // the dashboard comes up blank; with no month the API opens on the most
  // recent one that has activity and tells us which it picked. The picker below
  // shows that month, so the URL stays empty until the user chooses.
  const chosenMonth = params.get("month");
  // The Year view is `range=year`, with `year=YYYY` once a year is picked.
  // `range=ytd` is how links and Back history from before the year picker
  // spell it, and still opens the Year view. The year follows the month's
  // rule: with none in the URL the API opens on the current year once it has
  // activity, else the most recent year that does, and the picker shows it.
  const range = params.get("range");
  const mode: "month" | "year" = range === "year" || range === "ytd" ? "year" : "month";
  const yearParam = params.get("year");
  const chosenYear = yearParam && /^\d{4}$/.test(yearParam) ? yearParam : null;

  function setView(patch: { month?: string; range?: "month" | "year"; year?: string }) {
    const next = new URLSearchParams(params);
    if (patch.month !== undefined) next.set("month", patch.month);
    if (patch.year !== undefined) next.set("year", patch.year);
    if (patch.range !== undefined) {
      if (patch.range === "year") next.set("range", "year");
      else next.delete("range");
    } else if (patch.year !== undefined) {
      next.set("range", "year");
    }
    setParams(next);
  }
  const yearQuery = `range=year${chosenYear ? `&year=${chosenYear}` : ""}`;
  const summaryUrl =
    mode === "year"
      ? `/api/analytics/summary?${yearQuery}`
      : `/api/analytics/summary${chosenMonth ? `?month=${chosenMonth}` : ""}`;
  const { data: s, loading, error } = useFetch<DashboardSummary>(summaryUrl);
  // What the page is actually showing: the user's choice, else whatever the API
  // resolved to, else this month while the first request is in flight.
  const shownMonth = chosenMonth ?? (s && /^\d{4}-\d{2}$/.test(s.month) ? s.month : monthInputValue());
  // The same for the year. A Year summary's `month` is `YYYY-YTD` for the year
  // in progress and `YYYY` for a whole year.
  const summaryIsYear = !!s && (s.month.endsWith("YTD") || /^\d{4}$/.test(s.month));
  const shownYear = chosenYear ?? (summaryIsYear ? s!.month.slice(0, 4) : String(new Date().getFullYear()));
  const yearToDate = mode === "year" && summaryIsYear && s!.month.endsWith("YTD");
  // The year the app counts as "to date" — the API's word for it when it has
  // said, since the hosted demo's clock is its newest sample row.
  const toDateYear = s && s.month.endsWith("YTD") ? s.month.slice(0, 4) : String(new Date().getFullYear());
  const { data: yearly } = useFetch<MonthlyPoint[]>(mode === "year" ? "/api/analytics/yearly" : null);
  // Years with transactions, newest first, plus the one on screen even if it
  // has none (an explicit year=… is honoured, not swapped for another).
  const yearOptions = [...new Set([...(yearly ?? []).map((p) => p.month), shownYear])]
    .filter((y) => /^\d{4}$/.test(y))
    .sort((a, b) => b.localeCompare(a));
  const yearIdx = yearOptions.indexOf(shownYear);
  const olderYear = yearIdx >= 0 ? yearOptions[yearIdx + 1] : undefined;
  const newerYear = yearIdx > 0 ? yearOptions[yearIdx - 1] : undefined;
  const [ivRange, setIvRange] = useState<"12m" | "ytd">("12m");
  const ivMonths = ivRange === "ytd" ? new Date().getMonth() + 1 : 12;
  const { data: monthly } = useFetch<MonthlyPoint[]>(`/api/analytics/monthly?months=${ivMonths}`);
  const { data: csp } = useFetch<CspBreakdown>(
    mode === "year" ? `/api/analytics/csp?${yearQuery}` : `/api/analytics/csp?month=${shownMonth}`,
  );
  const { data: nw } = useFetch<NetWorthSummary>("/api/networth/summary");
  const hasNetWorth = !!nw && nw.assets.length > 0;
  const navigate = useNavigate();
  const [breakdownMonth, setBreakdownMonth] = useState<string | null>(null);
  const [cspOpen, setCspOpen] = useState(false);
  const [totalsOpen, setTotalsOpen] = useState(false);
  // Nothing at all yet: show the way in rather than a page of zeros. In the
  // browser build, not over sample data (someone may have deleted every
  // sample transaction) and not while saved data is read-only, where adding
  // a statement would only be refused.
  const { data: txnCount } = useFetch<{ total: number }>("/api/transactions?pageSize=1");
  // Both builds: the installed app can hold sample data too, and "Finish
  // setting up" is never shown over it.
  const { data: demo } = useFetch<DemoStatusDTO>("/api/demo/status");
  const notOwnData = IS_DEMO && (!demo || demo.isDemo || !!demo.browserStorage?.readOnly);
  const empty = txnCount?.total === 0 && !notOwnData;
  // Transactions in the shown period still in Unknown: the spending breakdown
  // is incomplete until they have a category.
  const { data: categories } = useFetch<CategoryDTO[]>("/api/categories");
  const unknownId = categories?.find((c) => c.name === "Unknown")?.id;
  const { data: uncategorised } = useFetch<{ total: number }>(
    s && unknownId != null && demo && !demo.isDemo
      ? `/api/transactions?categoryId=${unknownId}&from=${s.from}&to=${s.to}&pageSize=1`
      : null,
  );

  /** Jump to the Transactions page filtered to a category and this view's date range. */
  function openCategory(c: { id: number | null }) {
    if (!s) return;
    const cat = c.id != null ? `&categoryId=${c.id}` : "";
    navigate(`/transactions?from=${s.from}&to=${s.to}${cat}`, { state: { back: true } });
  }

  if (empty) return <FirstStatement />;
  if (loading && !s) return <Spinner />;
  if (error) return <ErrorNote message={error} />;
  if (!s) return null;

  const scoreTone = s.healthScore >= 70 ? "good" : s.healthScore >= 45 ? "default" : "bad";
  // A month that hasn't finished is a running total, not a result. Mid-month
  // it can hold one paycheck against most of the month's spending, and showing
  // "-21%" in red with nothing to say so presents that as how the month went.
  // Label it, and hold off colouring the savings rate until the month is over —
  // the same reason the Conscious Spending Plan doesn't judge its buckets yet.
  // A future month is not "to date" either; it just hasn't started.
  const monthToDate = mode === "month" && !s.complete && s.month <= monthInputValue();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-extrabold tracking-tight">Dashboard</h1>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-lg bg-slate-200 p-1 dark:bg-slate-800">
            <button
              className={`tap-size whitespace-nowrap rounded-md px-3 py-1 text-sm ${mode === "month" ? "bg-white font-medium shadow dark:bg-slate-700" : "text-slate-600 dark:text-slate-400"}`}
              onClick={() => setView({ range: "month" })}
            >
              Month
            </button>
            <button
              className={`tap-size whitespace-nowrap rounded-md px-3 py-1 text-sm ${mode === "year" ? "bg-white font-medium shadow dark:bg-slate-700" : "text-slate-600 dark:text-slate-400"}`}
              onClick={() => setView({ range: "year" })}
            >
              Year
            </button>
          </div>
          {mode === "month" && (
            <input type="month" className="input" value={shownMonth} onChange={(e) => setView({ month: e.target.value })} />
          )}
          {mode === "year" && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="tap-size inline-flex items-center justify-center rounded-md px-2 text-lg text-slate-600 hover:bg-slate-200 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label="Previous year"
                disabled={!olderYear}
                onClick={() => olderYear && setView({ year: olderYear })}
              >
                ‹
              </button>
              <select
                className="input"
                aria-label="Year"
                value={shownYear}
                onChange={(e) => setView({ year: e.target.value })}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>{y === toDateYear ? `${y} (to date)` : y}</option>
                ))}
              </select>
              <button
                type="button"
                className="tap-size inline-flex items-center justify-center rounded-md px-2 text-lg text-slate-600 hover:bg-slate-200 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label="Next year"
                disabled={!newerYear}
                onClick={() => newerYear && setView({ year: newerYear })}
              >
                ›
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Stat cards */}
      {/* Two across on a phone, five across from `sm`.

          This was a single horizontally-scrolling strip, on the reasoning that
          five money figures cannot be legible at 60px each so a swipe was the
          honest failure. The premise was right and the conclusion was wrong:
          the answer isn't to squeeze five into one row, it's to stop requiring
          one row. Nobody swipes a dashboard — a number you have to scroll to is
          a number you don't read, so the strip was hiding Net Worth from every
          phone user rather than presenting it.

          Two columns at 375px gives each card about 163px, which fits
          "$60,677" at full size with room to spare. The pairing falls out
          naturally: income against spending, then what's left against the rate
          it represents, then net worth on its own line because it is a
          different kind of number — a balance, not a flow.

          Budget status and health score used to sit here too, duplicating the
          budget list and the health breakdown further down the page. */}
      {uncategorised && uncategorised.total > 0 && unknownId != null && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-surface border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-800 dark:bg-amber-900/20">
          <span className="font-semibold">Finish setting up</span>
          <span className="text-slate-700 dark:text-slate-300">
            {uncategorised.total} {uncategorised.total === 1 ? "transaction doesn't" : "transactions don't"} have
            a category yet, so your spending breakdown is incomplete.
          </span>
          <button
            type="button"
            className="tap-size inline-flex items-center font-medium text-brand-600 hover:underline dark:text-brand-400"
            onClick={() => navigate(`/transactions?categoryId=${unknownId}&from=${s.from}&to=${s.to}`, { state: { back: true } })}
          >
            Review them
          </button>
        </div>
      )}

      {monthToDate && (
        <p className="-mb-2 text-[12px] font-medium text-slate-500 dark:text-slate-400">
          {fmtMonthLong(s.month)}, month to date — totals so far, not the whole month.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {/* Each figure opens what it is made of, for this same period — like
            Net Worth below. Income opens the transactions it adds up (the
            list filters with the dashboard's own rule, so its total is this
            figure); Spending opens the category breakdown for these dates;
            the two savings figures open the month-by-month trend. */}
        <button
          type="button"
          className={STAT_LINK}
          onClick={() => navigate(`/transactions?kind=income&from=${s.from}&to=${s.to}`, { state: { back: true } })}
          title="Open the income transactions behind this figure"
        >
          <StatCard label="Income" value={fmtMoney(s.income)} tone="good" sub="view details →" />
        </button>
        <button
          type="button"
          className={STAT_LINK}
          onClick={() => navigate(`/analytics?tab=breakdown&from=${s.from}&to=${s.to}`, { state: { back: true } })}
          title="Open the spending breakdown for this period"
        >
          <StatCard label="Spending" value={fmtMoney(s.spending)} sub="view details →" />
        </button>
        <button
          type="button"
          className={STAT_LINK}
          onClick={() => navigate("/analytics?tab=trends", { state: { back: true } })}
          title="Open income and spending trends"
        >
          <StatCard label="Net Savings" value={fmtSignedCompact(s.netSavings)} tone={s.netSavings >= 0 ? "good" : "bad"} sub="view details →" />
        </button>
        <button
          type="button"
          className={STAT_LINK}
          onClick={() => navigate("/analytics?tab=trends", { state: { back: true } })}
          title="Open income and spending trends"
        >
          <StatCard
            label="Savings Rate"
            value={pct(s.savingsRate * 100)}
            tone={monthToDate ? "default" : s.savingsRate >= 0.15 ? "good" : s.savingsRate < 0 ? "bad" : "default"}
            sub={monthToDate ? "month to date" : "view details →"}
          />
        </button>
        {hasNetWorth && (
          // A button, not a div with onClick — it navigates, so it should be
          // reachable by keyboard and announced as the link it is.
          <button
            type="button"
            className="col-span-2 text-left sm:col-span-1"
            onClick={() => navigate("/networth")}
            title="Open Net Worth"
          >
            <StatCard
              label="💎 Net Worth"
              value={fmtMoney(nw!.netWorth)}
              tone={nw!.netWorth >= 0 ? "good" : "bad"}
              sub="view details →"
            />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Cash flow */}
        <Card title={`Cash Flow — ${mode === "year" ? periodTitle(s.month) : monthToDate ? `${fmtMonthLong(s.month)} to date` : fmtMonth(s.month)}`}>
          {s.cashFlow.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">No activity {mode === "year" ? "this year" : "this month"}.</div>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={s.cashFlow}>
                <defs>
                  <linearGradient id="cf" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={c.series[0]} stopOpacity={0.5} />
                    <stop offset="100%" stopColor={c.series[0]} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d) => (mode === "year" ? d.slice(5) : d.slice(8))}
                  fontSize={11}
                />
                <YAxis fontSize={11} tickFormatter={(v) => fmtMoney(v)} width={70} />
                <Tooltip formatter={(v: number) => fmtSigned(v)} labelFormatter={(d) => fmtDate(String(d))} />
                {/* Categorical, not semantic: a running cash-flow total crosses zero.
                    Drawing it in the income green claimed "money in" for a line
                    that is frequently negative. */}
                <Area type="monotone" dataKey="cumulative" name="Cumulative" stroke={c.series[0]} fill="url(#cf)" />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* Category pie */}
        <Card title="Largest Categories">
          {s.largestCategories.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">No spending {mode === "year" ? "this year" : "yet this month"}.</div>
          ) : (
            <div>
              {/* Chart above, list below — not side by side.
                  A ResponsiveContainer given a percentage width inside a flex
                  row is under-defined: the percentage resolves against the flex
                  container, but the item's basis is its content and it is still
                  allowed to shrink, so the width Recharts measured and the width
                  the item ends up with disagree. Recharts positions its svg
                  absolutely, so the difference doesn't clip — the chart is drawn
                  on top of the list beside it and neither is readable. Stacking
                  removes the negotiation entirely. */}
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie
                    data={s.largestCategories}
                    dataKey="total"
                    nameKey="name"
                    innerRadius={50}
                    outerRadius={85}
                    paddingAngle={2}
                    className="cursor-pointer"
                    onClick={(_, index) => openCategory(s.largestCategories[index])}
                  >
                    {s.largestCategories.map((c) => <Cell key={c.name} fill={c.color} />)}
                  </Pie>
                  <Tooltip
                    formatter={(v: number) =>
                      `${fmtMoney(v)} (${s.spending > 0 ? Math.round((v / s.spending) * 100) : 0}%)`
                    }
                  />
                </PieChart>
              </ResponsiveContainer>
              {/* Two columns of smaller rows: six categories in three lines
                  rather than six, so the list costs about the height the pie
                  gave back. */}
              <div className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2">
                {s.largestCategories.map((c) => (
                  <button
                    key={c.name}
                    className="tap-size flex min-w-0 items-center justify-between gap-2 rounded px-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                    onClick={() => openCategory(c)}
                    title="View these transactions"
                  >
                    <Badge color={c.color}>{c.name}</Badge>
                    <span className="shrink-0 tabular-nums">
                      {fmtMoney(c.total)}
                      <span className="ml-1.5 text-slate-500 dark:text-slate-400">
                        {s.spending > 0 ? Math.round((c.total / s.spending) * 100) : 0}%
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>

        {/* Income vs Expenses trend */}
        <Card
          title={
            <button
              className="text-left hover:underline"
              onClick={() => setTotalsOpen(true)}
              title="Show totals and averages"
            >
              Income vs Expenses — {ivRange === "ytd" ? "year to date" : "12 months"}
            </button>
          }
          action={
            <div className="flex gap-1 rounded-lg bg-slate-200 p-0.5 text-xs dark:bg-slate-800">
              <button
                className={`tap-size rounded-md px-2 py-0.5 ${ivRange === "12m" ? "bg-white font-medium shadow dark:bg-slate-700" : "text-slate-600 dark:text-slate-400"}`}
                onClick={() => setIvRange("12m")}
              >
                12 mo
              </button>
              <button
                className={`tap-size rounded-md px-2 py-0.5 ${ivRange === "ytd" ? "bg-white font-medium shadow dark:bg-slate-700" : "text-slate-600 dark:text-slate-400"}`}
                onClick={() => setIvRange("ytd")}
              >
                YTD
              </button>
            </div>
          }
        >
          <ResponsiveContainer width="100%" height={220}>
            <BarChart
              data={monthly ?? []}
              onClick={(state: any) => {
                const m = state?.activePayload?.[0]?.payload?.month;
                if (m) setBreakdownMonth(m);
              }}
              className="cursor-pointer"
            >
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
              <XAxis dataKey="month" tickFormatter={fmtMonth} fontSize={11} />
              <YAxis fontSize={11} tickFormatter={(v) => fmtMoney(v)} width={70} />
              <Tooltip formatter={(v: number) => fmtMoney(v)} labelFormatter={(m) => fmtMonth(String(m))} />
              <Legend formatter={legendLabel} />
              <Bar dataKey="income" name="Income" fill={c.in} radius={[3, 3, 0, 0]} />
              <Bar dataKey="expenses" name="Expenses" fill={c.out} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>

        {/* Conscious Spending Plan */}
        <Card
          title="Conscious Spending Plan"
          action={
            csp && !csp.complete ? (
              <span className="text-[12px] font-medium text-slate-500 dark:text-slate-400">
                {yearToDate ? "year in progress" : "month in progress"}
              </span>
            ) : undefined
          }
        >
          {!csp || csp.income <= 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              No income recorded for this period yet — the plan compares each bucket to your take-home pay.
            </div>
          ) : (
            <>
              {/* Stacked, for the reason described on Largest Categories. */}
              <div>
                <ResponsiveContainer width="100%" height={180}>
                  <PieChart>
                    <Pie
                      data={csp.buckets.filter((b) => b.total > 0)}
                      dataKey="total"
                      nameKey="label"
                      innerRadius={45}
                      outerRadius={80}
                      paddingAngle={2}
                      className="cursor-pointer"
                      onClick={() => setCspOpen(true)}
                    >
                      {csp.buckets.filter((b) => b.total > 0).map((b) => (
                        <Cell key={b.key} fill={b.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: number) => fmtMoney(v)} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                  {csp.buckets.map((b) => {
                    // Saving/investing above target is good; overspending fixed/guilt-free is not.
                    const saverBucket = b.key === "investments" || b.key === "savings";
                    // …but only once the month has actually happened. The
                    // targets are shares of a whole month's income, so on the
                    // 3rd the rent has landed and fixed costs read as nearly
                    // everything, while guilt-free reads as nothing. Colouring
                    // that verdict green and red is the app being confident
                    // about an accounting period it has barely started.
                    const judge = csp.complete;
                    const good = judge && (saverBucket
                      ? b.pctOfIncome >= b.targetLow
                      : b.pctOfIncome >= b.targetLow && b.pctOfIncome <= b.targetHigh);
                    const bad = judge && !saverBucket && b.pctOfIncome > b.targetHigh;
                    return (
                      <div
                        key={b.key}
                        className="cursor-pointer rounded px-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                        onClick={() => setCspOpen(true)}
                        title="View bucket details"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge color={b.color}>{b.label}</Badge>
                          <span className="shrink-0 tabular-nums">{fmtMoney(b.total)}</span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between text-xs text-slate-500">
                          <span>
                            target {b.targetLow === b.targetHigh ? `${b.targetLow}%` : `${b.targetLow}–${b.targetHigh}%`}
                          </span>
                          <span
                            className={`font-semibold ${
                              !judge ? "text-slate-500 dark:text-slate-400"
                              : good ? "text-emerald-600 dark:text-emerald-400"
                              : bad ? "text-rose-500 dark:text-rose-400"
                              : "text-amber-500"
                            }`}
                          >
                            {b.pctOfIncome}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <p className="mt-2 text-xs text-slate-400">
                Ramit Sethi's template: percentages of take-home income. Savings is what's left
                after spending and investing{csp.buckets.find((b) => b.key === "savings") &&
                csp.buckets.find((b) => b.key === "savings")!.total < 0
                  ? " — negative this period (spent more than earned)"
                  : ""}.
              </p>
            </>
          )}
        </Card>

        {/* Budgets */}
        <Card title="Budget Status">
          {s.budgets.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">No budgets yet — add some on the Budgets page.</div>
          ) : (
            <div className="space-y-3">
              {s.budgets.slice(0, 6).map((b) => (
                <div key={b.id}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <Badge color={b.categoryColor}>{b.categoryName}</Badge>
                    <span className="tabular-nums text-slate-500">
                      {fmtMoney(b.spent)} / {fmtMoney(b.monthlyLimit)}
                      {b.overBudget && <span className="ml-2 font-semibold text-rose-500 dark:text-rose-400">over</span>}
                    </span>
                  </div>
                  <ProgressBar pct={b.pctUsed} />
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Recent transactions */}
      <Card title="Recent Transactions">
        {/* Phones get the same rows as Transactions: merchant and amount on one
            line, the rest underneath. The table below was 560px in a 316px
            scroller, so the amount, the one thing you came to read, was off
            screen. */}
        <ul className="-mx-4 divide-y divide-slate-100 border-t border-slate-100 sm:hidden dark:divide-slate-800 dark:border-slate-800">
          {s.recentTransactions.map((t) => {
            const acct = txnCardAccount(t);
            return (
              <li key={t.id} className="px-4 py-2.5">
                <span className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 truncate font-semibold" title={t.description}>{txnCardTitle(t)}</span>
                  <span className={`shrink-0 font-semibold tabular-nums ${t.amount > 0 ? "text-emerald-600 dark:text-emerald-400" : ""}`}>
                    {fmtSigned(t.amount)}
                  </span>
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-slate-600 dark:text-slate-400">
                  <span className="whitespace-nowrap">{fmtDate(t.date)}</span>
                  {t.category && (
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden="true">·</span><Badge color={t.category.color}>{t.category.name}</Badge>
                    </span>
                  )}
                  <span className={`min-w-0 ${acct.unassigned ? "text-amber-600 dark:text-amber-400" : ""}`}>
                    <span aria-hidden="true">· </span>{acct.label}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800">
                <th className="th">Date</th><th className="th">Merchant</th><th className="th">Category</th>
                <th className="th">Account</th><th className="th text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {s.recentTransactions.map((t) => (
                <tr key={t.id}>
                  <td className="td whitespace-nowrap">{fmtDate(t.date)}</td>
                  <td className="td">{t.merchant?.name ?? t.description}</td>
                  <td className="td">{t.category && <Badge color={t.category.color}>{t.category.name}</Badge>}</td>
                  <td className="td text-slate-500">
                    <span className="block max-w-[11rem] truncate" title={t.account?.name}>{t.account?.name ?? "—"}</span>
                  </td>
                  <td className={`td text-right tabular-nums ${t.amount > 0 ? "text-emerald-600 dark:text-emerald-400" : ""}`}>
                    {fmtSigned(t.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {breakdownMonth && (
        <MonthBreakdownModal month={breakdownMonth} onClose={() => setBreakdownMonth(null)} />
      )}

      {totalsOpen && monthly && (
        <YearTotalsModal monthly={monthly} onClose={() => setTotalsOpen(false)} />
      )}

      {cspOpen && csp && (
        <CspDetailModal
          csp={csp}
          onClose={() => setCspOpen(false)}
          onOpenCategory={(catId) => {
            setCspOpen(false);
            const cat = catId != null ? `&categoryId=${catId}` : "";
            navigate(`/transactions?from=${csp.from}&to=${csp.to}${cat}`, { state: { back: true } });
          }}
        />
      )}

      {/* Health notes */}
      <Card
        title="Financial Health"
        action={
          <span
            className={`font-heading text-lg font-extrabold tabular-nums ${
              scoreTone === "good" ? "text-emerald-600 dark:text-emerald-400"
              : scoreTone === "bad" ? "text-brand-600 dark:text-brand-400"
              : "text-slate-900 dark:text-slate-100"
            }`}
          >
            {s.healthScore}
            <span className="ml-1 text-xs font-semibold text-slate-500 dark:text-slate-400">/ 100</span>
          </span>
        }
      >
        <ul className="grid grid-cols-1 gap-1 text-sm text-slate-600 dark:text-slate-300 md:grid-cols-3">
          {s.healthNotes.map((n) => <li key={n}>• {n}</li>)}
        </ul>
      </Card>
    </div>
  );
}
