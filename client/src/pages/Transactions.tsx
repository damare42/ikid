import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { AccountDTO, CategoryDTO, MerchantDTO, TransactionDTO, TransactionPage } from "@shared/types";
import { api, qs } from "../lib/api";
import { useFetch } from "../hooks/useFetch";
import { fmtDate, fmtMoney, fmtSigned } from "../lib/format";
import { Badge, Card, EmptyState, ErrorNote, Modal, RowMenu, Spinner, UndoToast } from "../components/ui";
import { txnCardAccount, txnCardTitle } from "../lib/phoneUi";
import { manualEntryDefaults } from "../lib/manualEntry";

/** Mirrors services/duplicateCore.ts — see there for why the rules are these. */
interface DuplicateRowDTO {
  id: number;
  date: string;
  description: string;
  amount: number;
  merchant: string | null;
  account: string | null;
  forcedOnImport: boolean;
}
interface DuplicateGroupDTO {
  reason: "imported-over-warning" | "same-amount-near-date";
  explanation: string;
  confidence: "exact" | "likely";
  amount: number;
  rows: DuplicateRowDTO[];
}

/** The URL's `kind`, or "" for anything else (an unknown value shows everything rather than nothing). */
function kindOf(v: string | null): "" | "income" | "spending" {
  return v === "income" || v === "spending" ? v : "";
}

export default function Transactions() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const cameFromDrillDown = Boolean((location.state as any)?.back);
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [categoryId, setCategoryId] = useState(params.get("categoryId") ?? "");
  const [merchantId, setMerchantId] = useState(params.get("merchantId") ?? "");
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");
  // Income only / Spending only — the dashboard's cards open the list this way,
  // and it counts exactly what the card counts (no transfers, no investing).
  const [kind, setKind] = useState(kindOf(params.get("kind")));
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [sortBy, setSortBy] = useState<"date" | "amount">("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [accountFilter, setAccountFilter] = useState(params.get("account") ?? "");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<TransactionDTO | null>(null);
  const [adding, setAdding] = useState(false);
  // Opens automatically when a filter arrives from a URL — a chart drilling
  // into a category shouldn't leave the reason for the filtered list hidden.
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Bulk edit. `bulkField` picks which column Apply writes to; `bulkValue` is
  // the chosen id, "none" to clear, or "" for nothing picked yet. Two fields
  // behind one picker rather than two dropdowns side by side, because the bar
  // has to survive a 375px screen and a third field shouldn't cost a redesign.
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [selectAllMatching, setSelectAllMatching] = useState(false);
  const [bulkField, setBulkField] = useState<"account" | "category">("account");
  const [bulkValue, setBulkValue] = useState("");
  const [assigning, setAssigning] = useState(false);
  // Rows the server just deleted, held for the length of the Undo toast. The
  // database doesn't remember them — this is the only copy, so navigating away
  // ends the undo window. That is the trade for not adding an `archived`
  // column and teaching every query, total and report to exclude it.
  const [undo, setUndo] = useState<{ message: string; rows: unknown[] } | null>(null);
  const [showDuplicates, setShowDuplicates] = useState(false);

  // Keep filters in sync when navigating here from a chart click or top-bar search.
  useEffect(() => {
    setSearch(params.get("search") ?? "");
    if (params.get("categoryId") !== null) setCategoryId(params.get("categoryId") ?? "");
    if (params.get("merchantId") !== null) setMerchantId(params.get("merchantId") ?? "");
    if (params.get("from") !== null) setFrom(params.get("from") ?? "");
    if (params.get("to") !== null) setTo(params.get("to") ?? "");
    if (params.get("kind") !== null) setKind(kindOf(params.get("kind")));
  }, [params]);
  useEffect(() => setPage(1), [search, categoryId, merchantId, accountFilter, from, to, minAmount, maxAmount, kind]);
  // Clear any selection whenever the visible set changes.
  useEffect(() => { setSelected(new Set()); setSelectAllMatching(false); },
    [search, categoryId, merchantId, accountFilter, from, to, minAmount, maxAmount, kind, page, sortBy, sortDir]);

  const accountParams =
    accountFilter === "none" ? { unassigned: "true" }
    : accountFilter ? { accountId: accountFilter }
    : {};

  const query = useMemo(
    () =>
      qs({
        search, categoryId, merchantId, ...accountParams, from, to,
        minAmount, maxAmount, kind, sortBy, sortDir, page,
        // 50 rows is a lot of scrolling before the pager, and on a phone it is
        // several screens of near-identical lines. 25 fits a laptop viewport
        // and keeps the pager somewhere you'll actually meet it.
        pageSize: 25,
      }),
    [search, categoryId, merchantId, accountFilter, from, to, minAmount, maxAmount, kind, sortBy, sortDir, page],
  );

  const { data, loading, error, refresh } = useFetch<TransactionPage<TransactionDTO>>(`/api/transactions${query}`);
  const { data: categories } = useFetch<CategoryDTO[]>("/api/categories");
  const { data: merchants } = useFetch<(MerchantDTO & { _count: { transactions: number } })[]>("/api/merchants");
  const { data: accounts } = useFetch<AccountDTO[]>("/api/accounts");

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  /** The filter the server should use for "assign all matching". */
  function filterObject() {
    return {
      ...(search ? { search } : {}),
      ...(categoryId ? { categoryId: Number(categoryId) } : {}),
      ...(merchantId ? { merchantId: Number(merchantId) } : {}),
      ...(accountFilter === "none" ? { unassigned: true } : accountFilter ? { accountId: Number(accountFilter) } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(minAmount ? { minAmount: Number(minAmount) } : {}),
      ...(maxAmount ? { maxAmount: Number(maxAmount) } : {}),
      ...(kind ? { kind } : {}),
    };
  }

  const pageIds = data?.items.map((t) => t.id) ?? [];
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  function togglePage() {
    setSelectAllMatching(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (allPageSelected) pageIds.forEach((id) => next.delete(id));
      else pageIds.forEach((id) => next.add(id));
      return next;
    });
  }
  function toggleRow(id: number) {
    setSelectAllMatching(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const selectionCount = selectAllMatching ? (data?.total ?? 0) : selected.size;

  async function applyAssign() {
    if (!bulkValue) return;

    // "Select all matching" is one click, and the next click can rewrite every
    // row behind the current filter. Ticking 30 boxes is a decision you made 30
    // times; this is a decision you made once, about a number you may not have
    // read. There is no undo, and category is what every report is built from.
    //
    // Only this path asks. Explicitly ticked rows don't, because a confirm on
    // the ordinary case is the kind of dialog people learn to dismiss without
    // reading, which would cost the warning its meaning here.
    if (selectAllMatching) {
      const what = bulkField === "account" ? "account" : "category";
      const to = bulkValue === "none"
        ? (bulkField === "account" ? "unassigned" : "no category")
        : (bulkField === "account"
          ? accounts?.find((a) => String(a.id) === bulkValue)?.name
          : categories?.find((c) => String(c.id) === bulkValue)?.name) ?? bulkValue;
      const ok = window.confirm(
        `Set the ${what} of all ${selectionCount} matching transactions to ${to}?\n\n` +
        "This can't be undone.",
      );
      if (!ok) return;
    }

    setAssigning(true);
    const id = bulkValue === "none" ? null : Number(bulkValue);
    // Whole-selection edits go as a filter, not 1,400 ids in a request body.
    const target = selectAllMatching ? { filter: filterObject() } : { ids: [...selected] };
    try {
      if (bulkField === "account") {
        await api.post<{ updated: number }>("/api/transactions/assign-account", { accountId: id, ...target });
      } else {
        await api.post<{ updated: number; flagged: number }>(
          "/api/transactions/assign-category", { categoryId: id, ...target });
      }
      setSelected(new Set());
      setSelectAllMatching(false);
      setBulkValue("");
      refresh();
    } finally {
      setAssigning(false);
    }
  }

  /**
   * Delete rows, then hold what came back behind an Undo.
   *
   * The server returns the full rows it removed, so undo is a restore call
   * rather than anything the database has to remember. That is why this is the
   * one destructive action in the app that doesn't need a confirm for a single
   * row: the undo *is* the safety, and it is a better one than a dialog, which
   * people dismiss reflexively and which doesn't help at all once the thing is
   * actually gone.
   *
   * Bulk still confirms. Ten rows disappearing at once is harder to recognise
   * as a mistake from the list afterwards, and the toast names a count rather
   * than a transaction you can check.
   */
  async function deleteRows(rows: TransactionDTO[], label: string) {
    if (rows.length === 0) return;
    if (rows.length > 1) {
      const ok = window.confirm(`Delete ${rows.length} transactions?\n\nYou can undo this for a few seconds afterwards.`);
      if (!ok) return;
    }
    const res = await api.post<{ deleted: number; restore: unknown[] }>(
      "/api/transactions/bulk-delete", { ids: rows.map((r) => r.id) });
    setSelected(new Set());
    setSelectAllMatching(false);
    setUndo({
      message: rows.length === 1 ? `Deleted ${label}` : `Deleted ${res.deleted} transactions`,
      rows: res.restore,
    });
    refresh();
  }

  async function undoDelete() {
    if (!undo) return;
    const rows = undo.rows;
    setUndo(null);
    await api.post("/api/transactions/restore", { rows });
    refresh();
  }

  function toggleSort(col: "date" | "amount") {
    if (sortBy === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortBy(col); setSortDir("desc"); }
  }

  const filtersActive = Boolean(
    search || categoryId || merchantId || accountFilter || from || to || minAmount || maxAmount || kind,
  );

  function clearFilters() {
    setCategoryId(""); setMerchantId(""); setAccountFilter("");
    setFrom(""); setTo(""); setMinAmount(""); setMaxAmount(""); setKind("");
  }

  /**
   * One chip per filter that is actually doing something, labelled with the
   * value rather than the field — "Groceries", not "Category: Groceries".
   *
   * This is what makes hiding the controls safe. A filter you can't see and
   * can't remember setting is how people conclude their data has vanished; a
   * filter that names itself above the results, and clears on a tap, is just
   * tidy.
   */
  const activeChips: { label: string; clear: () => void }[] = [
    kind && { label: kind === "income" ? "Income only" : "Spending only", clear: () => setKind("") },
    categoryId && {
      label: categories?.find((c) => String(c.id) === categoryId)?.name ?? "Category",
      clear: () => setCategoryId(""),
    },
    merchantId && {
      label: merchants?.find((m) => String(m.id) === merchantId)?.name ?? "Merchant",
      clear: () => setMerchantId(""),
    },
    accountFilter && {
      label: accountFilter === "none"
        ? "Unassigned"
        : accounts?.find((a) => String(a.id) === accountFilter)?.name ?? "Account",
      clear: () => setAccountFilter(""),
    },
    from && { label: `From ${from}`, clear: () => setFrom("") },
    to && { label: `To ${to}`, clear: () => setTo("") },
    minAmount && { label: `Min $${minAmount}`, clear: () => setMinAmount("") },
    maxAmount && { label: `Max $${maxAmount}`, clear: () => setMaxAmount("") },
  ].filter(Boolean) as { label: string; clear: () => void }[];

  const filterCount = activeChips.length;

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <div className="flex items-center gap-2">
          {cameFromDrillDown && (
            <button
              className="btn-ghost !px-2"
              onClick={() => navigate(-1)}
              title="Back to where you were"
            >
              ←
            </button>
          )}
          <div>
            <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-400">
              {data ? `${data.total.toLocaleString()} transaction${data.total === 1 ? "" : "s"} on file` : "Transactions"}
            </div>
            <h1 className="font-heading text-2xl font-extrabold tracking-tight">Transactions</h1>
          </div>
        </div>
        <button className="btn-primary" onClick={() => setAdding(true)}>+ Add transaction</button>
      </div>

      {/* Search stays out; the other seven live behind the funnel.
          They were all on screen at once, which on a phone meant a 362px block
          of controls — 45% of the viewport — before a single transaction. The
          honest split is that searching is what people come here to do, and the
          rest is refinement they reach for occasionally. Anything currently
          applied is shown as a removable chip, so nothing is hidden while it is
          actually affecting the list. */}
      <Card className="!p-3">
        <div className="flex items-center gap-2">
          <input
            className="input min-w-0 flex-1"
            placeholder="Search transactions…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search transactions"
          />
          <button
            className={`btn-ghost shrink-0 gap-1.5 ${filterCount > 0 ? "!border-brand-600 !text-brand-700 dark:!text-brand-400" : ""}`}
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            aria-label={filtersOpen ? "Hide filters" : "Show filters"}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
                 strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
            <span className="hidden sm:inline">Filter</span>
            {filterCount > 0 && (
              <span className="rounded-full bg-brand-600 px-1.5 text-[11px] font-bold leading-[16px] text-white">
                {filterCount}
              </span>
            )}
          </button>
        </div>

        {activeChips.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {activeChips.map((chip) => (
              <button
                key={chip.label}
                onClick={chip.clear}
                className="inline-flex items-center gap-1 rounded-chrome bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                title={`Remove: ${chip.label}`}
              >
                {chip.label}
                <span aria-hidden="true" className="text-slate-500">✕</span>
              </button>
            ))}
            <button className="px-1 text-xs text-brand-700 hover:underline dark:text-brand-400" onClick={clearFilters}>
              Clear all
            </button>
          </div>
        )}

        {filtersOpen && (
          <div className="mt-3 grid grid-cols-1 gap-2 border-t border-slate-200 pt-3 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800">
            <label className="block">
              <span className="label">Show</span>
              <select className="input w-full" value={kind} onChange={(e) => setKind(kindOf(e.target.value))}>
                <option value="">All transactions</option>
                <option value="income">Income only</option>
                <option value="spending">Spending only</option>
              </select>
            </label>
            <label className="block">
              <span className="label">Category</span>
              <select className="input w-full" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">All categories</option>
                {categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="label">Merchant</span>
              <select className="input w-full" value={merchantId} onChange={(e) => setMerchantId(e.target.value)}>
                <option value="">All merchants</option>
                {merchants?.filter((m) => m._count.transactions > 0).map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">Account</span>
              <select className="input w-full" value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
                <option value="">All accounts</option>
                <option value="none">⚠ Unassigned</option>
                {accounts?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="label">From</span>
              <input type="date" className="input w-full" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="block">
              <span className="label">To</span>
              <input type="date" className="input w-full" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="label">Min $</span>
                <input type="number" className="input w-full" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} />
              </label>
              <label className="block">
                <span className="label">Max $</span>
                <input type="number" className="input w-full" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} />
              </label>
            </div>
          </div>
        )}

        {/* Inside the filter fold, not on the toolbar.
            Duplicate-hunting is housekeeping you do occasionally, not a thing
            you come to this page for — and the toolbar has already been cut
            once for taking 45% of a phone screen before showing a single
            transaction. Putting it here costs one tap for the people who want
            it and nothing for everyone else. */}
        {filtersOpen && (
          <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button className="btn-ghost text-xs" onClick={() => setShowDuplicates(true)}>
              🔍 Find possible duplicates
            </button>
          </div>
        )}
      </Card>

      {error && <ErrorNote message={error} />}
      {loading && !data ? (
        <Card><TableSkeleton /></Card>
      ) : data && data.total === 0 ? (
        <Card>
          <EmptyState
            icon="🧾"
            title={filtersActive ? "No transactions match these filters" : "No transactions yet"}
            hint={filtersActive
              ? "Try clearing a filter or widening the date range."
              : "Import a bank statement (⬆ Import) or add one manually to get started."}
          />
        </Card>
      ) : (
        <Card>
          {/* Bulk edit bar */}
          {selectionCount > 0 ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm dark:bg-brand-900/20">
              <span className="font-medium">{selectionCount} selected</span>
              {!selectAllMatching && data && data.total > selected.size && (
                <button className="tap-size text-xs text-brand-600 hover:underline" onClick={() => setSelectAllMatching(true)}>
                  Select all {data.total} matching
                </button>
              )}
              <span className="ml-auto flex flex-wrap items-center gap-2">
                <span className="text-slate-500">Set</span>
                <select
                  className="input !py-1"
                  value={bulkField}
                  aria-label="Field to change"
                  // Changing the field clears the value: the ids in the two
                  // lists are unrelated, so a leftover selection would point at
                  // whatever account happens to share a category's id.
                  onChange={(e) => { setBulkField(e.target.value as "account" | "category"); setBulkValue(""); }}
                >
                  <option value="account">Account</option>
                  <option value="category">Category</option>
                </select>
                <span className="text-slate-500">to</span>
                {bulkField === "account" ? (
                  <select className="input !py-1" aria-label="Account" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)}>
                    <option value="">Choose account…</option>
                    {accounts?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    <option value="none">— Unassign —</option>
                  </select>
                ) : (
                  <select className="input !py-1" aria-label="Category" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)}>
                    <option value="">Choose category…</option>
                    {categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    <option value="none">— Clear category —</option>
                  </select>
                )}
                <button className="btn-primary !py-1 text-xs" disabled={!bulkValue || assigning} onClick={applyAssign}>
                  {assigning ? "Applying…" : "Apply"}
                </button>
                {/* Delete only ever works on rows you ticked, never on
                    "all matching" — the edit routes take a filter so a
                    1,400-row change doesn't need 1,400 ids, but giving
                    deletion that same shortcut makes one request able to empty
                    a ledger. */}
                {!selectAllMatching && (
                  <button
                    className="btn-ghost !py-1 text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    onClick={() => deleteRows(
                      (data?.items ?? []).filter((t) => selected.has(t.id)),
                      `${selected.size} transactions`,
                    )}
                  >
                    Delete
                  </button>
                )}
                <button className="btn-ghost !py-1 text-xs" onClick={() => { setSelected(new Set()); setSelectAllMatching(false); }}>
                  Clear
                </button>
              </span>
              {/* Single edits remember merchant → category for future imports;
                  bulk deliberately doesn't, because one careless selection
                  would teach the importer a dozen wrong rules that then apply
                  silently to data that doesn't exist yet. Worth one line —
                  behaviour that differs from the obvious neighbouring case
                  should say so rather than surprise someone later. */}
              {bulkField === "category" && bulkValue && bulkValue !== "none" && (
                <span className="w-full text-xs text-slate-500">
                  Sets the category on these {selectionCount} only — no rule is saved for future imports.
                </span>
              )}
            </div>
          ) : (
            <div className="mb-2 text-sm text-slate-500">
              {data?.total ?? 0} transactions
              {/* The figure the dashboard card showed, worked out from these
                  rows — so the card can be checked line by line. */}
              {kind && data && (
                <span className="ml-1" data-testid="kind-total">
                  · <span className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                    {fmtMoney(kind === "income" ? data.sum : -data.sum)}
                  </span>{" "}
                  {kind === "income" ? "income" : "spending"}
                </span>
              )}
              {accountFilter === "none" && (data?.total ?? 0) > 0 && (
                <span className="ml-2 text-xs text-amber-600">— tick rows to set their account or category in bulk</span>
              )}
            </div>
          )}
          {/* Phones get cards, not the table. Eight columns at 390px meant
              scrolling sideways to find the amount, which is the one thing you
              came to read. A card shows the merchant and amount on one line
              and the rest underneath; tapping it opens Edit, where Delete
              lives too. The checkbox keeps its own 44px so bulk edit still
              works with a thumb. */}
          <ul className="-mx-4 divide-y divide-slate-100 border-t border-slate-100 sm:hidden dark:divide-slate-800 dark:border-slate-800">
            {data?.items.map((t) => {
              const acct = txnCardAccount(t);
              const isSelected = selectAllMatching || selected.has(t.id);
              return (
                <li key={t.id} className={`flex items-stretch ${selected.has(t.id) ? "bg-brand-50/60 dark:bg-brand-900/10" : ""}`}>
                  <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center self-center">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleRow(t.id)}
                      aria-label={`Select ${txnCardTitle(t)}, ${fmtSigned(t.amount)} on ${fmtDate(t.date)}`}
                    />
                  </label>
                  <button
                    type="button"
                    className="min-w-0 flex-1 py-2.5 pr-4 text-left"
                    onClick={() => setEditing(t)}
                    aria-label={`Edit ${txnCardTitle(t)}, ${fmtSigned(t.amount)} on ${fmtDate(t.date)}`}
                  >
                    <span className="flex items-baseline gap-3">
                      <span className="min-w-0 flex-1 truncate font-semibold" title={t.description}>{txnCardTitle(t)}</span>
                      <span className={`shrink-0 font-semibold tabular-nums ${t.amount > 0 ? "text-emerald-600 dark:text-emerald-400" : ""}`}>
                        {fmtSigned(t.amount)}
                      </span>
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-slate-600 dark:text-slate-400">
                      <span className="whitespace-nowrap">{fmtDate(t.date)}</span>
                      {/* Each separator travels with the item after it, so a
                          wrap never leaves a dot hanging at a line end. */}
                      {t.category && (
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden="true">·</span><Badge color={t.category.color}>{t.category.name}</Badge>
                        </span>
                      )}
                      <span className={`min-w-0 ${acct.unassigned ? "text-amber-600 dark:text-amber-400" : ""}`}>
                        <span aria-hidden="true">· </span>{acct.label}
                      </span>
                      {t.isTransfer && (
                        <span className="rounded-chrome bg-slate-200 px-1.5 text-[12px] text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                          Left out of totals
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="th w-8">
                    <input type="checkbox" checked={allPageSelected} onChange={togglePage} title="Select all on this page" />
                  </th>
                  <th className="th cursor-pointer select-none" onClick={() => toggleSort("date")}>
                    Date {sortBy === "date" && (sortDir === "asc" ? "↑" : "↓")}
                  </th>
                  <th className="th">Description</th>
                  <th className="th">Merchant</th>
                  <th className="th">Account</th>
                  <th className="th">Category</th>
                  <th className="th cursor-pointer select-none text-right" onClick={() => toggleSort("amount")}>
                    Amount {sortBy === "amount" && (sortDir === "asc" ? "↑" : "↓")}
                  </th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data?.items.map((t) => (
                  <tr key={t.id} className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 ${selected.has(t.id) ? "bg-brand-50/60 dark:bg-brand-900/10" : ""}`}>
                    <td className="td">
                      <label className="tap-target cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectAllMatching || selected.has(t.id)}
                          onChange={() => toggleRow(t.id)}
                          aria-label={`Select ${t.description}, ${fmtSigned(t.amount)} on ${fmtDate(t.date)}`}
                        />
                      </label>
                    </td>
                    <td className="td whitespace-nowrap">{fmtDate(t.date)}</td>
                    <td className="td max-w-64 truncate" title={t.description}>
                      {t.description}
                      {t.isTransfer && <span className="ml-1.5 rounded bg-slate-200 px-1 text-[12px] dark:bg-slate-700">transfer</span>}
                      {/* Inline rather than its own column — reconciliation
                          state is context on a row, not a thing you scan a
                          whole column of. Glyph plus word, never colour alone. */}
                      {t.cleared && <span className="ml-1.5 whitespace-nowrap text-[12px] text-emerald-700 dark:text-emerald-300" title="Confirmed against a bank statement">✓ cleared</span>}
                    </td>
                    <td className="td whitespace-nowrap">
                      <span className="block max-w-[9rem] truncate" title={t.merchant?.name}>{t.merchant?.name ?? "—"}</span>
                    </td>
                    <td className="td whitespace-nowrap text-xs">
                      {/* Capped, as Merchant is, with the full name on hover:
                          long names pushed the Amount column out of view at
                          1280px. */}
                      {t.account
                        ? <span className="block max-w-[9rem] truncate text-slate-600 dark:text-slate-300" title={t.account.name}>{t.account.name}</span>
                        : <span className="text-amber-500">unassigned</span>}
                    </td>
                    <td className="td">{t.category && <Badge color={t.category.color}>{t.category.name}</Badge>}</td>
                    <td className={`td text-right tabular-nums ${t.amount > 0 ? "text-emerald-600 dark:text-emerald-400" : ""}`}>{fmtSigned(t.amount)}</td>
                    <td className="td">
                      {/* One trigger, not two buttons. Twenty-five rows of
                          Edit-and-Delete is a lot of chrome for things you do
                          occasionally, and it leaves a destructive action
                          permanently one mis-aimed tap from a routine one.

                          Labelled with the row it belongs to, so a screen
                          reader hears which transaction the menu is for rather
                          than the twenty-fifth "Actions" on the page. */}
                      <span className="flex justify-end">
                        <RowMenu
                          label={`Actions for ${t.description}, ${fmtSigned(t.amount)} on ${fmtDate(t.date)}`}
                          actions={[
                            { label: "Edit", onSelect: () => setEditing(t) },
                            {
                              label: "Delete",
                              destructive: true,
                              onSelect: () => deleteRows([t], `${t.description} · ${fmtSigned(t.amount)}`),
                            },
                          ]}
                        />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between text-sm">
            <button className="btn-ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Prev</button>
            <span className="text-slate-500">Page {page} of {pages}</span>
            <button className="btn-ghost" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        </Card>
      )}

      {adding && categories && (
        <AddDialog
          categories={categories}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); refresh(); }}
        />
      )}

      {editing && categories && (
        <EditDialog
          txn={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refresh(); }}
          onDelete={() => {
            const t = editing;
            setEditing(null);
            void deleteRows([t], `${t.description} · ${fmtSigned(t.amount)}`);
          }}
        />
      )}

      {showDuplicates && (
        <DuplicatesDialog
          onClose={() => setShowDuplicates(false)}
          onDeleted={(msg, rows) => { setUndo({ message: msg, rows }); refresh(); }}
        >
          {undo && (
            <UndoToast message={undo.message} onAction={undoDelete} onDismiss={() => setUndo(null)} />
          )}
        </DuplicatesDialog>
      )}

      {undo && !showDuplicates && (
        <UndoToast
          message={undo.message}
          onAction={undoDelete}
          onDismiss={() => setUndo(null)}
        />
      )}
    </div>
  );
}

/** Loading placeholder for the table — pulsing rows (aria-busy). */
function TableSkeleton() {
  return (
    <div aria-busy="true" className="animate-pulse">
      <div className="mb-3 h-4 w-40 bg-slate-200 dark:bg-slate-800" />
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 border-t border-slate-100 py-3 dark:border-slate-800">
          <div className="h-3 w-4 bg-slate-200 dark:bg-slate-800" />
          <div className="h-3 w-20 bg-slate-200 dark:bg-slate-800" />
          <div className="h-3 flex-1 bg-slate-200 dark:bg-slate-800" />
          <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800" />
          <div className="h-3 w-16 bg-slate-200 dark:bg-slate-800" />
        </div>
      ))}
    </div>
  );
}

function AddDialog({ categories, onClose, onSaved }: {
  categories: CategoryDTO[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const defaults = manualEntryDefaults([]);
  const [kind, setKind] = useState<"income" | "expense">(defaults.kind);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState<number | "">("");
  const [accountId, setAccountId] = useState<number | "">(defaults.accountId);
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [notes, setNotes] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [repeatMonths, setRepeatMonths] = useState("5");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<AccountDTO[]>("/api/accounts").then((list) => {
      setAccounts(list);
      // Only one account: nothing to choose, so it's chosen (unless already picked).
      setAccountId((current) => (current === "" ? manualEntryDefaults(list).accountId : current));
    }).catch(() => {});
  }, []);

  /** Same day-of-month, i months earlier (day clamped to shorter months). */
  function shiftMonths(iso: string, i: number): string {
    const [y, m, d] = iso.split("-").map(Number);
    const first = new Date(y, m - 1 - i, 1);
    const day = Math.min(d, new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate());
    return `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  // Default the category to Salary for income entries.
  useEffect(() => {
    const fallback = kind === "income" ? categories.find((c) => c.name === "Salary") : undefined;
    setCategoryId(fallback?.id ?? "");
  }, [kind, categories]);

  const shownCategories = categories.filter((c) =>
    kind === "income" ? c.type === "income" : c.type !== "income",
  );

  async function save() {
    setSaving(true);
    setError(null);
    const abs = Math.abs(Number(amount));
    const extra = repeat ? Math.min(Math.max(Number(repeatMonths) || 0, 0), 36) : 0;
    const dates = Array.from({ length: extra + 1 }, (_, i) => shiftMonths(date, i));
    try {
      for (const d of dates) {
        await api.post("/api/transactions", {
          date: d,
          description: description.trim(),
          amount: kind === "income" ? abs : -abs,
          categoryId: categoryId === "" ? null : categoryId,
          accountId: accountId === "" ? null : accountId,
          notes: notes.trim() || null,
        });
      }
      onSaved();
    } catch (e: any) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="Add transaction" onClose={onClose}>
      <div className="space-y-3">
        {error && <ErrorNote message={error} />}
        <div className="flex gap-1 rounded-lg bg-slate-200 p-1 dark:bg-slate-800">
          {(["income", "expense"] as const).map((k) => (
            <button
              key={k}
              className={`flex-1 rounded-md px-3 py-1.5 text-sm capitalize ${kind === k ? "bg-white font-medium shadow dark:bg-slate-700" : "text-slate-500"}`}
              onClick={() => setKind(k)}
            >
              {k === "income" ? "💵 Income" : "💸 Expense"}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label">Date</label>
            <input type="date" className="input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className="label">Amount ($)</label>
            <input type="number" min="0" step="0.01" className="input w-full" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </div>
        </div>
        <div>
          <label className="label">Description</label>
          <input
            className="input w-full"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={kind === "income" ? "Freelance payment, rent from tenant…" : "Cash purchase, reimbursement…"}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label">Category</label>
            <select className="input w-full" value={categoryId} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">Auto-detect</option>
              {shownCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Account</label>
            <select className="input w-full" value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">— None —</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="label">Notes (optional)</label>
          <input className="input w-full" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
            Repeat for previous months
          </label>
          {repeat && (
            <div className="mt-2 flex items-center gap-2 text-sm">
              <span>Also add the last</span>
              <input
                type="number"
                min="1"
                max="36"
                className="input w-20"
                value={repeatMonths}
                onChange={(e) => setRepeatMonths(e.target.value)}
              />
              <span>months</span>
            </div>
          )}
          {repeat && Number(repeatMonths) > 0 && (
            <p className="mt-2 text-xs text-slate-500">
              Adds {Number(repeatMonths) + 1} entries total — same amount on the same day each month, ending {date}. Great for backfilling a monthly salary.
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button
            className="btn-primary"
            onClick={save}
            disabled={saving || !description.trim() || !Number(amount)}
          >
            {saving
              ? "Saving…"
              : repeat && Number(repeatMonths) > 0
                ? `Add ${Number(repeatMonths) + 1} entries`
                : `Add ${kind}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function EditDialog({ txn, categories, onClose, onSaved, onDelete }: {
  txn: TransactionDTO;
  categories: CategoryDTO[];
  onClose: () => void;
  onSaved: () => void;
  onDelete: () => void;
}) {
  const [categoryId, setCategoryId] = useState<number | "">(txn.category?.id ?? "");
  const [accountId, setAccountId] = useState<number | "">(txn.account?.id ?? "");
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [merchant, setMerchant] = useState(txn.merchant?.name ?? "");
  const [notes, setNotes] = useState(txn.notes ?? "");
  const [tags, setTags] = useState(txn.tags.map((t) => t.name).join(", "));
  const [isTransfer, setIsTransfer] = useState(txn.isTransfer);
  const [learn, setLearn] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<AccountDTO[]>("/api/accounts").then(setAccounts).catch(() => {});
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/api/transactions/${txn.id}`, {
        categoryId: categoryId === "" ? null : categoryId,
        accountId: accountId === "" ? null : accountId,
        merchant: merchant.trim() || undefined,
        notes: notes.trim() || null,
        tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
        isTransfer,
        learn: learn && categoryId !== "" && categoryId !== txn.category?.id,
      });
      onSaved();
    } catch (e: any) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="Edit transaction" onClose={onClose}>
      <div className="space-y-3">
        {error && <ErrorNote message={error} />}
        <div className="rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">
          <div className="font-medium">{txn.description}</div>
          <div className="text-slate-500">{fmtDate(txn.date)} · {fmtSigned(txn.amount)}</div>
        </div>
        <div>
          <label className="label">Category</label>
          <select className="input w-full" value={categoryId} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : "")}>
            <option value="">— None —</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Account</label>
          <select className="input w-full" value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : "")}>
            <option value="">— Unassigned —</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Merchant</label>
          <input className="input w-full" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
        </div>
        <div>
          <label className="label">Notes</label>
          <textarea className="input w-full" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="edit-txn-tags">Tags</label>
          <input
            id="edit-txn-tags"
            className="input w-full"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="vacation, reimbursable"
            aria-describedby="edit-txn-tags-hint"
          />
          <p id="edit-txn-tags-hint" className="mt-1 text-xs text-slate-500 dark:text-slate-400">Separate with commas</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isTransfer} onChange={(e) => setIsTransfer(e.target.checked)} />
          Leave out of my totals (money moved between my own accounts)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={learn} onChange={(e) => setLearn(e.target.checked)} />
          Use this category for this shop from now on
        </label>
        <div className="flex items-center gap-2 pt-2">
          {/* Left, away from Save. The destructive action shares a dialog with
              the one people came here to press, and muscle memory aims at the
              right-hand side. */}
          <button
            className="btn-ghost text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
            onClick={onDelete}
          >
            Delete
          </button>
          <span className="ml-auto flex gap-2">
            <button className="btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
          </span>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Possible duplicates, grouped.
 *
 * The reason this exists as its own view rather than a filter on the table:
 * duplicates are only meaningful in pairs. A flat list of suspect rows makes
 * you hold the comparison in your head and work out which of two near-identical
 * lines is the copy. Grouped, with the reason printed above each group, the
 * comparison is done for you and the decision is the only thing left.
 *
 * Nothing here deletes automatically, and there is no "remove all duplicates"
 * button. The exact group could support one; the near-match group could not,
 * and a single button that is safe for half its input is worse than no button.
 */
function DuplicatesDialog({ onClose, onDeleted, children }: {
  onClose: () => void;
  onDeleted: (message: string, rows: unknown[]) => void;
  /** The Undo toast. It has to sit inside the dialog to be clickable: an
      open dialog makes the rest of the page inert. */
  children?: ReactNode;
}) {
  const { data, loading, error, refresh } = useFetch<{ groups: DuplicateGroupDTO[] }>(
    "/api/transactions/duplicates");
  const [busy, setBusy] = useState<number | null>(null);

  async function remove(row: DuplicateRowDTO) {
    setBusy(row.id);
    try {
      const res = await api.post<{ deleted: number; restore: unknown[] }>(
        "/api/transactions/bulk-delete", { ids: [row.id] });
      onDeleted(`Deleted ${row.description} · ${fmtSigned(row.amount)}`, res.restore);
      refresh();
    } finally {
      setBusy(null);
    }
  }

  const groups = data?.groups ?? [];

  return (
    <Modal title="Possible duplicates" onClose={onClose} wide>
      <div className="space-y-4">
        {loading && <Spinner />}
        {error && <ErrorNote message={error} />}

        {!loading && groups.length === 0 && (
          <EmptyState
            icon="✓"
            title="No duplicates found"
            hint="Exact duplicates can't be imported twice — the app rejects them. This looks for the two kinds that get through: rows you imported over a duplicate warning, and the same amount charged again within a few days."
          />
        )}

        {groups.map((g, i) => (
          <div key={i} className="rounded-surface border border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-2 flex flex-wrap items-baseline gap-2">
              <span className="font-semibold tabular-nums">{fmtSigned(g.amount)}</span>
              <span className={`rounded-chrome px-1.5 py-0.5 text-[12px] font-semibold ${
                g.confidence === "exact"
                  ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200"
                  : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
              }`}>
                {g.confidence === "exact" ? "Certain" : "Worth checking"}
              </span>
            </div>
            {/* The reason, in words, above the rows it applies to. A confidence
                chip alone tells you how sure the app is but not why, and "why"
                is the thing you need to judge it. */}
            <p className="mb-2 text-[13px] text-slate-600 dark:text-slate-300">{g.explanation}</p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {g.rows.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="whitespace-nowrap text-slate-500">{fmtDate(r.date)}</span>
                  <span className="min-w-0 flex-1 truncate" title={r.description}>{r.description}</span>
                  {r.forcedOnImport && (
                    <span className="whitespace-nowrap rounded bg-slate-200 px-1 text-[12px] dark:bg-slate-700">
                      imported anyway
                    </span>
                  )}
                  <span className="whitespace-nowrap text-xs text-slate-500">{r.account ?? "unassigned"}</span>
                  <button
                    className="btn-ghost !px-2 !py-0.5 text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    aria-label={`Delete ${r.description} on ${fmtDate(r.date)}`}
                    disabled={busy === r.id}
                    onClick={() => remove(r)}
                  >
                    {busy === r.id ? "…" : "Delete"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ))}

        {groups.length > 0 && (
          <p className="text-xs text-slate-400">
            Deleting here can be undone for a few seconds afterwards. Nothing is removed until you
            ask — a repeating charge with a steady amount is not a duplicate, and only you can tell
            the difference from the two lines above.
          </p>
        )}
      </div>
      {children}
    </Modal>
  );
}
