/**
 * Core read/write endpoints: transactions, the reference tables behind them,
 * budgets, goals and settings.
 *
 * Writes really write. Editing a category, ticking a transaction cleared or
 * adding a goal all mutate the in-memory store and are visible everywhere
 * afterwards — a demo where the buttons don't do anything teaches the visitor
 * that the app doesn't do anything.
 */
import type {
  BudgetStatusDTO, CategoryDTO, GoalDTO, TransactionDTO, TransactionPage, TransactionQuery,
} from "@shared/types";
import { computeGoal } from "@engine/goalMath.js";
import { findDuplicates } from "@engine/duplicateCore.js";
import { aliasKey, computeMerchantGroups } from "@engine/merchantCore.js";
import { daysInMonth as monthDays, monthKey, monthKeyOf, today, yearMonthOf } from "@engine/calendar.js";
import { DemoHttpError, bool, num, route, str } from "./router.js";
import { db, find, insert, remove, type Row } from "./store.js";
import {
  accountDTO, allTxns, asDate, categoryDTO, clockNow, isExpense, merchantDTO,
  queryTxns, round2, sumAmount, txnDTO, ymd,
} from "./data.js";

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

/** Like the server's zod enum: anything else is a 400, not a silently ignored filter. */
function kindParam(v: string | undefined): TransactionQuery["kind"] {
  if (v === undefined || v === "") return undefined;
  if (v === "income" || v === "spending") return v;
  throw new DemoHttpError(400, "kind must be income or spending");
}

route("GET /api/transactions", ({ query }) => {
  const q: TransactionQuery = {
    search: str(query, "search"),
    categoryId: num(query, "categoryId"),
    merchantId: num(query, "merchantId"),
    accountId: num(query, "accountId"),
    unassigned: bool(query, "unassigned"),
    cleared: bool(query, "cleared"),
    from: str(query, "from"),
    to: str(query, "to"),
    minAmount: num(query, "minAmount"),
    maxAmount: num(query, "maxAmount"),
    kind: kindParam(str(query, "kind")),
    sortBy: str(query, "sortBy") as TransactionQuery["sortBy"],
    sortDir: str(query, "sortDir") as TransactionQuery["sortDir"],
    page: num(query, "page"),
    pageSize: num(query, "pageSize"),
  };
  const { items, total, sum } = queryTxns(q);
  const res: TransactionPage<TransactionDTO> = {
    items: items.map(txnDTO),
    total,
    sum,
    page: q.page ?? 1,
    pageSize: q.pageSize ?? 50,
  };
  return res;
});

route("PATCH /api/transactions/:id", ({ params, body }) => {
  const t = find("transaction", Number(params.id));
  if (!t) throw new DemoHttpError(404, "Transaction not found");
  const b = (body ?? {}) as Record<string, unknown>;
  for (const k of ["categoryId", "merchantId", "accountId", "notes", "isTransfer", "cleared", "description"]) {
    if (k in b) t[k] = b[k];
  }
  return txnDTO(t);
});

route("POST /api/transactions", ({ body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  const amount = Number(b.amount ?? 0);
  const created = insert("transaction", {
    date: new Date(String(b.date ?? ymd(new Date()))),
    description: String(b.description ?? "Manual entry"),
    amount,
    balance: null,
    type: amount >= 0 ? "credit" : "debit",
    refNumber: null,
    notes: (b.notes as string) ?? null,
    hash: `demo-manual-${Date.now()}-${Math.random()}`,
    isTransfer: Boolean(b.isTransfer),
    cleared: false,
    categoryId: b.categoryId ?? null,
    merchantId: b.merchantId ?? null,
    accountId: b.accountId ?? null,
    importId: null,
    // Counts toward "new since your last backup".
    createdAt: new Date(),
  });
  return txnDTO(created);
});

route("DELETE /api/transactions/:id", ({ params }) => {
  remove("transaction", Number(params.id));
  return { ok: true };
});

/**
 * Delete, and hand back what it takes to undo it. Mirrors the server: the rows
 * travel to the client, which holds them behind an Undo for a few seconds.
 * Ids only — a filter here would make one request able to empty a ledger.
 */
route("POST /api/transactions/bulk-delete", ({ body }) => {
  const ids = ((body ?? {}) as { ids?: number[] }).ids ?? [];
  const rows = allTxns().filter((t) => ids.includes(t.id));
  const restore = rows.map((t) => ({ ...t }));
  for (const t of rows) remove("transaction", t.id);
  return { deleted: rows.length, restore };
});

route("POST /api/transactions/restore", ({ body }) => {
  const rows = ((body ?? {}) as { rows?: Record<string, unknown>[] }).rows ?? [];
  let restored = 0;
  for (const r of rows) {
    const { id: _id, ...rest } = r;
    insert("transaction", rest);
    restored++;
  }
  return { restored, skipped: 0 };
});

/**
 * Possible duplicates, over the same pure matcher the server uses. Worth the
 * demo having: it is a feature people will look for, and a screen that says
 * "not available in the demo" for something this cheap to compute would be
 * laziness rather than honesty.
 */
route("GET /api/transactions/duplicates", () => ({
  groups: findDuplicates(allTxns().map((t) => ({
    id: t.id,
    // ymd(), not String(t.date).slice(0,10): the demo store keeps dates as Date
    // objects, so stringifying one gives "Wed Feb 12 2025…" and the first ten
    // characters are a weekday. Every date comparison then quietly became NaN
    // and the view reported no duplicates at all — the shape of bug this file
    // exists to prevent, found by checking the demo returned what the raw
    // dataset did.
    date: ymd(t.date),
    description: String(t.description),
    amount: Number(t.amount),
    merchant: t.merchantId ? (find("merchant", Number(t.merchantId))?.name as string ?? null) : null,
    account: t.accountId ? (find("account", Number(t.accountId))?.name as string ?? null) : null,
    hash: String(t.hash ?? ""),
    forcedOnImport: false,
  }))),
}));

/** Rows a bulk edit touches — ids when given, otherwise everything matching. */
function bulkTargets(b: { ids?: number[]; filter?: TransactionQuery }) {
  return b.ids
    ? allTxns().filter((t) => b.ids!.includes(t.id))
    : queryTxns({ ...(b.filter ?? {}), page: 1, pageSize: Number.MAX_SAFE_INTEGER }).items;
}

route("POST /api/transactions/assign-account", ({ body }) => {
  const b = (body ?? {}) as { ids?: number[]; accountId?: number | null; filter?: TransactionQuery };
  const targets = bulkTargets(b);
  for (const t of targets) t.accountId = b.accountId ?? null;
  return { updated: targets.length };
});

/**
 * Bulk-categorize. Mirrors the server route, including the part that is easy to
 * leave out: a transfer-type category sets isTransfer, because transfers are
 * excluded from income and spending and a row in Transfers that is still
 * counted as spending is double-counted in every total on the dashboard.
 *
 * Setting only — moving rows into an ordinary category never clears the flag,
 * matching both the server and a single-transaction edit. No rule learning
 * here either.
 */
route("POST /api/transactions/assign-category", ({ body }) => {
  const b = (body ?? {}) as { ids?: number[]; categoryId?: number | null; filter?: TransactionQuery };
  const targets = bulkTargets(b);
  const categoryId = b.categoryId ?? null;
  const category = categoryId == null ? null : find("category", categoryId);
  let flagged = 0;
  for (const t of targets) {
    t.categoryId = categoryId;
    if (category?.type === "transfer" && !t.isTransfer) { t.isTransfer = true; flagged++; }
  }
  return { updated: targets.length, flagged };
});

route("POST /api/transactions/recategorize", () => ({ scanned: allTxns().length, updated: 0 }));
route("POST /api/transactions/detect-transfers", () => ({
  scanned: allTxns().length,
  flagged: allTxns().filter((t) => t.isTransfer).length,
}));

// ---------------------------------------------------------------------------
// Reference tables
// ---------------------------------------------------------------------------

route("GET /api/categories", () =>
  db().category.map((c) => categoryDTO(c.id)).filter(Boolean) as CategoryDTO[]);

route("POST /api/categories", ({ body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  return categoryDTO(insert("category", {
    name: String(b.name ?? "New category"),
    type: b.type ?? "expense",
    color: b.color ?? "#645f5f",
  }).id);
});

route("PATCH /api/categories/:id", ({ params, body }) => {
  const c = find("category", Number(params.id));
  if (!c) throw new DemoHttpError(404, "Category not found");
  Object.assign(c, body ?? {});
  return categoryDTO(c.id);
});

route("DELETE /api/categories/:id", ({ params }) => {
  const id = Number(params.id);
  for (const t of allTxns()) if (t.categoryId === id) t.categoryId = null;
  remove("category", id);
  return { ok: true };
});

route("GET /api/merchants", () =>
  db().merchant.map((m) => ({
    id: m.id,
    name: m.name as string,
    _count: { transactions: allTxns().filter((t) => t.merchantId === m.id).length },
  })));

route("PATCH /api/merchants/:id", ({ params, body }) => {
  const m = find("merchant", Number(params.id));
  if (!m) throw new DemoHttpError(404, "Merchant not found");
  m.name = String((body as { name?: string })?.name ?? m.name);
  return merchantDTO(m.id);
});

/**
 * Merge `sourceIds` into `target` the way merchantService.mergeMerchants does:
 * re-point transactions and existing aliases, delete the sources, and remember
 * every name involved — so the next imported statement lands on the merged
 * merchant instead of recreating the variant.
 */
function mergeInto(target: Row, sourceIds: number[], names: string[]): void {
  const sources = new Set(sourceIds.filter((id) => id !== target.id));
  for (const t of allTxns()) if (sources.has(t.merchantId as number)) t.merchantId = target.id;
  for (const a of db().merchantAlias) if (sources.has(a.merchantId as number)) a.merchantId = target.id;
  for (const id of sources) remove("merchant", id);
  for (const alias of new Set(names.concat(String(target.name)).map(aliasKey))) {
    const existing = db().merchantAlias.find((a) => a.alias === alias);
    if (existing) existing.merchantId = target.id;
    else insert("merchantAlias", { alias, merchantId: target.id });
  }
}

route("POST /api/merchants/merge", ({ body }) => {
  const b = (body ?? {}) as { ids?: number[]; name?: string };
  const ids = b.ids ?? [];
  if (ids.length < 2) throw new DemoHttpError(400, "Pick at least two merchants to merge");
  const targetId = ids[0];
  const target = find("merchant", targetId);
  if (!target) throw new DemoHttpError(404, "Merchant not found");
  const names = ids.map((id) => find("merchant", id)?.name).filter(Boolean).map(String);
  if (b.name) target.name = b.name;
  mergeInto(target, ids, names);
  return { ok: true, targetId };
});

/**
 * Auto-merge, over the same pure grouping the server uses.
 *
 * This was a stub returning zero, so the demo's "Auto-merge" button reported
 * success and did nothing — the drift this codebase keeps producing. The
 * grouping is pure and the demo holds every merchant in memory, so there is
 * nothing here the demo genuinely cannot do.
 */
route("POST /api/merchants/normalize", () => {
  const counts = new Map<number, number>();
  for (const t of allTxns()) {
    const id = t.merchantId as number | null;
    if (id != null) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const merchants = db().merchant.map((m) => ({
    id: m.id as number,
    name: String(m.name),
    transactionCount: counts.get(m.id as number) ?? 0,
  }));

  const groups = computeMerchantGroups(merchants);
  let merchantsTouched = 0;
  const applied: { target: string; from: string[] }[] = [];
  for (const [target, ids] of groups) {
    const from = merchants.filter((m) => ids.includes(m.id)).map((m) => m.name);
    let keep = find("merchant", ids[0]);
    const named = ids.map((id) => find("merchant", id)).find((m) => m && String(m.name) === target);
    if (named) keep = named;
    if (!keep) continue;
    keep.name = target;
    mergeInto(keep, ids, from);
    merchantsTouched += ids.length;
    applied.push({ target, from });
  }
  return { groups: applied.length, merchantsTouched, applied };
});

route("GET /api/accounts", () => {
  const totals = new Map<number, number>();
  for (const t of allTxns()) {
    if (t.accountId == null) continue;
    totals.set(t.accountId as number, (totals.get(t.accountId as number) ?? 0) + (t.amount as number));
  }
  return db().account.map((a) => ({ ...accountDTO(a.id)!, balance: round2(totals.get(a.id) ?? 0) }));
});

route("POST /api/accounts", ({ body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  return accountDTO(insert("account", {
    name: String(b.name ?? "New account"),
    type: b.type ?? "checking",
    currency: "USD",
  }).id);
});

route("GET /api/accounts/status", () => {
  const buckets: Record<string, unknown>[] = [];
  const imports = db().import;
  for (const a of db().account) {
    const rows = allTxns().filter((t) => t.accountId === a.id);
    const dates = rows.map((t) => ymd(t.date)).sort();
    const lastImport = imports
      .filter((i) => i.accountId === a.id)
      .sort((x, y) => asDate(y.importedAt).getTime() - asDate(x.importedAt).getTime())[0];
    buckets.push({
      id: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency ?? "USD",
      txnCount: rows.length,
      balance: sumAmount(rows),
      latestTxnDate: dates.at(-1) ?? null,
      earliestTxnDate: dates[0] ?? null,
      lastImportAt: lastImport ? asDate(lastImport.importedAt).toISOString() : null,
      lastImportFile: (lastImport?.filename as string) ?? null,
    });
  }
  return buckets;
});

route("GET /api/tags", () => []);

route("GET /api/rules", () =>
  db().rule.map((r) => ({
    id: r.id,
    keyword: r.keyword,
    priority: r.priority,
    source: r.source,
    categoryId: r.categoryId,
    categoryName: categoryDTO(r.categoryId)?.name,
  })));

route("POST /api/rules", ({ body }) => {
  const b = (body ?? {}) as { keyword?: string; categoryId?: number; priority?: number };
  const created = insert("rule", {
    keyword: String(b.keyword ?? "").toUpperCase(),
    categoryId: b.categoryId,
    // The server's default. Not the keyword's length: that put a rule typed
    // here above a correction learned at import (priority 5).
    priority: typeof b.priority === "number" ? b.priority : 0,
    source: "user",
  });
  return { ...created, categoryName: categoryDTO(created.categoryId)?.name };
});

route("DELETE /api/rules/:id", ({ params }) => {
  remove("rule", Number(params.id));
  return { ok: true };
});

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

route("GET /api/budgets", ({ query }) => {
  const [latestYear, latestMonth] = yearMonthOf(clockNow());
  const year = num(query, "year") ?? latestYear;
  const month = num(query, "month") ?? latestMonth;
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const daysInMonth = monthDays(year, month);
  const to = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

  // Pro-rate the forecast by how far through the month we are — but only when
  // this *is* the running month, otherwise a finished month would be scaled up.
  const real = today();
  const isCurrent = monthKeyOf(real) === monthKey(year, month);
  const daysElapsed = isCurrent ? Math.max(1, real.getUTCDate()) : daysInMonth;

  const out: BudgetStatusDTO[] = [];
  for (const b of db().budget) {
    const cat = categoryDTO(b.categoryId);
    if (!cat) continue;
    const spent = round2(
      -allTxns()
        .filter((t) => t.categoryId === b.categoryId && isExpense(t) && ymd(t.date) >= from && ymd(t.date) <= to)
        .reduce((s, t) => s + (t.amount as number), 0),
    );
    const limit = b.monthlyLimit as number;
    out.push({
      id: b.id,
      categoryId: b.categoryId as number,
      categoryName: cat.name,
      categoryColor: cat.color,
      monthlyLimit: limit,
      spent,
      remaining: round2(limit - spent),
      pctUsed: limit > 0 ? Math.round((spent / limit) * 100) : 0,
      overBudget: spent > limit,
      forecast: round2((spent / daysElapsed) * daysInMonth),
    });
  }
  return out.sort((a, b) => b.pctUsed - a.pctUsed);
});

route("PUT /api/budgets", ({ body }) => {
  const b = (body ?? {}) as { categoryId?: number; monthlyLimit?: number };
  const existing = db().budget.find((r) => r.categoryId === b.categoryId);
  if (existing) {
    existing.monthlyLimit = b.monthlyLimit;
    return existing;
  }
  return insert("budget", { categoryId: b.categoryId, monthlyLimit: b.monthlyLimit });
});

route("DELETE /api/budgets/:id", ({ params }) => {
  remove("budget", Number(params.id));
  return { ok: true };
});

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

function goalDTO(g: Record<string, unknown>): GoalDTO {
  const computed = computeGoal({
    targetAmount: g.targetAmount as number,
    currentSaved: g.currentSaved as number,
    monthlyContribution: g.monthlyContribution as number,
    deadline: g.deadline ? new Date(String(g.deadline)) : null,
  });
  return {
    id: g.id as number,
    name: g.name as string,
    icon: (g.icon as string) ?? "🎯",
    targetAmount: g.targetAmount as number,
    currentSaved: g.currentSaved as number,
    monthlyContribution: g.monthlyContribution as number,
    deadline: g.deadline ? ymd(g.deadline) : null,
    ...computed,
  };
}

route("GET /api/goals", () => db().goal.map(goalDTO));

route("POST /api/goals", ({ body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  return goalDTO(insert("goal", {
    name: String(b.name ?? "New goal"),
    icon: b.icon ?? "🎯",
    targetAmount: Number(b.targetAmount ?? 0),
    currentSaved: Number(b.currentSaved ?? 0),
    monthlyContribution: Number(b.monthlyContribution ?? 0),
    deadline: b.deadline ? new Date(String(b.deadline)) : null,
  }));
});

route("PATCH /api/goals/:id", ({ params, body }) => {
  const g = find("goal", Number(params.id));
  if (!g) throw new DemoHttpError(404, "Goal not found");
  const b = (body ?? {}) as Record<string, unknown>;
  if ("deadline" in b) g.deadline = b.deadline ? new Date(String(b.deadline)) : null;
  for (const k of ["name", "icon", "targetAmount", "currentSaved", "monthlyContribution"]) {
    if (k in b) g[k] = b[k];
  }
  return goalDTO(g);
});

route("DELETE /api/goals/:id", ({ params }) => {
  remove("goal", Number(params.id));
  return { ok: true };
});

route("POST /api/goals/what-if", ({ body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  return computeGoal({
    targetAmount: Number(b.targetAmount ?? 0),
    currentSaved: Number(b.currentSaved ?? 0),
    monthlyContribution: Number(b.monthlyContribution ?? 0),
    deadline: b.deadline ? new Date(String(b.deadline)) : null,
  });
});

// ---------------------------------------------------------------------------
// Settings + imports
// ---------------------------------------------------------------------------

route("GET /api/settings", () => {
  const get = (k: string) => db().setting.find((s) => s.key === k)?.value as string | undefined;
  return {
    currency: get("currency") ?? "USD",
    dateFormat: get("dateFormat") ?? "MM/DD/YYYY",
    theme: get("theme") ?? "system",
  };
});

route("PATCH /api/settings", ({ body }) => {
  const b = (body ?? {}) as Record<string, string>;
  for (const [key, value] of Object.entries(b)) {
    const found = db().setting.find((s) => s.key === key);
    if (found) found.value = value;
    else db().setting.push({ id: 0, key, value });
  }
  return b;
});

route("GET /api/imports", () =>
  db().import
    .map((i) => ({
      id: i.id,
      filename: i.filename,
      fileType: i.fileType ?? "csv",
      status: i.status ?? "completed",
      transactionCount: i.transactionCount ?? 0,
      duplicateCount: i.duplicateCount ?? 0,
      importedAt: asDate(i.importedAt).toISOString(),
      accountId: i.accountId ?? null,
    }))
    .sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt))));

route("PATCH /api/imports/:id", ({ params, body }) => {
  const i = find("import", Number(params.id));
  if (!i) throw new DemoHttpError(404, "Import not found");
  i.filename = String((body as { filename?: string })?.filename ?? i.filename);
  return i;
});

route("POST /api/imports/:id/assign-account", ({ params, body }) => {
  const id = Number(params.id);
  const accountId = (body as { accountId?: number | null })?.accountId ?? null;
  const i = find("import", id);
  if (i) i.accountId = accountId;
  let updated = 0;
  for (const t of allTxns()) {
    if (t.importId === id) { t.accountId = accountId; updated++; }
  }
  return { updated };
});

route("DELETE /api/imports/:id", ({ params }) => {
  const id = Number(params.id);
  const store = db();
  store.transaction = store.transaction.filter((t) => t.importId !== id);
  remove("import", id);
  return { ok: true };
});
