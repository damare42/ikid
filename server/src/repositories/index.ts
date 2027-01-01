/**
 * Repository layer: all Prisma access lives here so services and routes
 * never talk to the database directly.
 */
import { prisma } from "../lib/prisma.js";
import type { Prisma } from "@prisma/client";
import type { TransactionQuery } from "../../../shared/types.js";
import { aliasKey, canonicalMerchantName } from "../services/merchantCore.js";
import { dayOf, endOfDay } from "../services/calendar.js";
import { isKind, round2, slimTxn, type TxnKind } from "../services/analyticsTypes.js";

export const TRANSACTION_INCLUDE = {
  category: true,
  merchant: true,
  account: true,
  tags: true,
} satisfies Prisma.TransactionInclude;

export const transactionRepo = {
  buildWhere(q: TransactionQuery): Prisma.TransactionWhereInput {
    const where: Prisma.TransactionWhereInput = {};
    if (q.search) {
      where.OR = [
        { description: { contains: q.search } },
        { notes: { contains: q.search } },
        { merchant: { name: { contains: q.search } } },
      ];
    }
    if (q.categoryId) where.categoryId = q.categoryId;
    if (q.merchantId) where.merchantId = q.merchantId;
    if (q.unassigned) where.accountId = null;
    else if (q.accountId) where.accountId = q.accountId;
    // Explicit undefined check: `false` is a meaningful filter here (show me
    // only what I haven't reconciled), so truthiness would drop it silently.
    if (q.cleared !== undefined) where.cleared = q.cleared;
    if (q.from || q.to) {
      where.date = {};
      // Calendar days, UTC like the stored dates (services/calendar.ts). The
      // "to" bound used to be local 23:59:59, which west of UTC is already
      // the next day — filtering to 31 October also showed 1 November.
      if (q.from) where.date.gte = dayOf(q.from);
      if (q.to) where.date.lte = endOfDay(dayOf(q.to));
    }
    if (q.minAmount != null || q.maxAmount != null) {
      // filter on magnitude regardless of sign
      const abs: Prisma.TransactionWhereInput[] = [];
      const min = q.minAmount ?? 0;
      const max = q.maxAmount ?? Number.MAX_SAFE_INTEGER;
      abs.push({ amount: { gte: min, lte: max } });
      abs.push({ amount: { gte: -max, lte: -min } });
      where.AND = [...((where.AND as Prisma.TransactionWhereInput[]) ?? []), { OR: abs }];
    }
    return where;
  },

  /**
   * Ids of the rows matching `q` that are on the `kind` side, in `q`'s order.
   *
   * Decided in code with the dashboard's own predicate (isKind), not restated
   * as a Prisma where: what counts as income depends on the transfer flag, the
   * category's type, a missing category and the Investment category, and a
   * second copy of that in query form is how the list and the card would come
   * to disagree. One pass over the period's slim rows is what the dashboard
   * itself does.
   */
  async kindRows(q: TransactionQuery & { kind: TxnKind }): Promise<{ id: number; amount: number }[]> {
    const rows = await prisma.transaction.findMany({
      where: this.buildWhere(q),
      select: {
        id: true, date: true, amount: true, description: true, isTransfer: true, categoryId: true,
        category: { select: { name: true, color: true, type: true } },
      },
    });
    const dir = q.sortDir === "asc" ? 1 : -1;
    const key = q.sortBy ?? "date";
    return rows
      .filter((r) => isKind(slimTxn(r), q.kind))
      .sort((a, b) => {
        const cmp =
          key === "amount" ? a.amount - b.amount
          : key === "description" ? (a.description < b.description ? -1 : a.description > b.description ? 1 : 0)
          : a.date.getTime() - b.date.getTime();
        // Stable tiebreak, so paging can't drop or repeat a row.
        return (cmp !== 0 ? cmp : a.id - b.id) * dir;
      });
  },

  /**
   * The where for a bulk edit over everything matching `q`. With a kind, the
   * matching ids (an `in` list is fine for updateMany/count; it is only
   * paging with `take` over a long one that Prisma gets wrong, which list()
   * avoids by slicing the ids itself).
   */
  async whereFor(q: TransactionQuery): Promise<Prisma.TransactionWhereInput> {
    if (!q.kind) return this.buildWhere(q);
    const ids = (await this.kindRows({ ...q, kind: q.kind })).map((r) => r.id);
    return { id: { in: ids } };
  },

  async list(q: TransactionQuery) {
    const page = q.page ?? 1;
    const pageSize = Math.min(q.pageSize ?? 50, 100000);
    if (q.kind) {
      const rows = await this.kindRows({ ...q, kind: q.kind });
      const pageIds = rows.slice((page - 1) * pageSize, page * pageSize).map((r) => r.id);
      const found = await prisma.transaction.findMany({
        where: { id: { in: pageIds } },
        include: TRANSACTION_INCLUDE,
      });
      const byId = new Map(found.map((t) => [t.id, t]));
      const items = pageIds.map((id) => byId.get(id)).filter((t) => t !== undefined);
      const sum = round2(rows.reduce((s, r) => s + r.amount, 0));
      return { items, total: rows.length, sum, page, pageSize };
    }
    const where = this.buildWhere(q);
    const [items, total, agg] = await Promise.all([
      prisma.transaction.findMany({
        where,
        include: TRANSACTION_INCLUDE,
        orderBy: { [q.sortBy ?? "date"]: q.sortDir ?? "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.transaction.count({ where }),
      prisma.transaction.aggregate({ where, _sum: { amount: true } }),
    ]);
    return { items, total, sum: round2(agg._sum.amount ?? 0), page, pageSize };
  },

  findById: (id: number) =>
    prisma.transaction.findUnique({ where: { id }, include: TRANSACTION_INCLUDE }),
  findByHashes: (hashes: string[]) =>
    prisma.transaction.findMany({ where: { hash: { in: hashes } }, select: { hash: true } }),
  /** What look-alike duplicate detection needs, for dates in [from, before) (uses the date index). */
  lookalikesBetween: (from: Date, before: Date) =>
    prisma.transaction.findMany({
      where: { date: { gte: from, lt: before } },
      select: { date: true, amount: true, description: true, accountId: true, account: { select: { name: true } } },
    }),
  create: (data: Prisma.TransactionCreateInput) =>
    prisma.transaction.create({ data, include: TRANSACTION_INCLUDE }),
  update: (id: number, data: Prisma.TransactionUpdateInput) =>
    prisma.transaction.update({ where: { id }, data, include: TRANSACTION_INCLUDE }),
  delete: (id: number) => prisma.transaction.delete({ where: { id } }),
  inRange: (from: Date, to: Date) =>
    prisma.transaction.findMany({
      where: { date: { gte: from, lte: to } },
      include: TRANSACTION_INCLUDE,
      orderBy: { date: "asc" },
    }),
  all: () =>
    prisma.transaction.findMany({ include: TRANSACTION_INCLUDE, orderBy: { date: "asc" } }),
};

export const categoryRepo = {
  all: () => prisma.category.findMany({ orderBy: { name: "asc" } }),
  create: (data: { name: string; type: string; color: string }) =>
    prisma.category.create({ data }),
  update: (id: number, data: Partial<{ name: string; type: string; color: string }>) =>
    prisma.category.update({ where: { id }, data }),
  delete: (id: number) => prisma.category.delete({ where: { id } }),
  byName: (name: string) => prisma.category.findUnique({ where: { name } }),
};

export const merchantRepo = {
  all: () =>
    prisma.merchant.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { transactions: true } } },
    }),
  /**
   * Resolve an incoming merchant name to a merchant row.
   *
   * Order matters:
   *   1. A **remembered alias** — a merge someone actually performed. This
   *      comes first because it is a decision, and a decision should outrank a
   *      built-in guess about the same name.
   *   2. The **brand list**, which maps the chain variants ("WM SUPERCENTER",
   *      "WAL-MART") onto one name.
   *   3. Otherwise the name as extracted.
   *
   * Step 1 is what was missing. Brands survived every import because step 2
   * runs on every upsert; a user's own merge rewrote existing rows and nothing
   * else, so the next statement recreated the variant it had just been folded
   * into.
   */
  upsertByName: async (name: string) => {
    const alias = await prisma.merchantAlias.findUnique({
      where: { alias: aliasKey(name) },
      include: { merchant: true },
    });
    if (alias) return alias.merchant;

    const canonical = canonicalMerchantName(name);
    return prisma.merchant.upsert({
      where: { name: canonical },
      update: {},
      create: { name: canonical },
    });
  },
  update: (id: number, name: string) => prisma.merchant.update({ where: { id }, data: { name } }),
};

export const accountRepo = {
  all: () => prisma.account.findMany({ orderBy: { name: "asc" } }),
  create: (data: { name: string; type: string; currency?: string }) =>
    prisma.account.create({ data }),
  update: (id: number, data: Partial<{ name: string; type: string; currency: string }>) =>
    prisma.account.update({ where: { id }, data }),
  delete: (id: number) => prisma.account.delete({ where: { id } }),
};

export const tagRepo = {
  all: () => prisma.tag.findMany({ orderBy: { name: "asc" } }),
  upsertByName: (name: string) =>
    prisma.tag.upsert({ where: { name }, update: {}, create: { name } }),
};

export const ruleRepo = {
  all: () => prisma.rule.findMany({ include: { category: true }, orderBy: [{ priority: "desc" }, { keyword: "asc" }] }),
  create: (data: { keyword: string; categoryId: number; priority?: number; source?: string }) =>
    prisma.rule.upsert({
      where: { keyword_categoryId: { keyword: data.keyword, categoryId: data.categoryId } },
      update: { priority: data.priority ?? 0, source: data.source ?? "user" },
      create: { ...data },
    }),
  update: (id: number, data: Partial<{ keyword: string; categoryId: number; priority: number }>) =>
    prisma.rule.update({ where: { id }, data }),
  delete: (id: number) => prisma.rule.delete({ where: { id } }),
};

export const budgetRepo = {
  all: () => prisma.budget.findMany({ include: { category: true } }),
  upsert: (categoryId: number, monthlyLimit: number) =>
    prisma.budget.upsert({
      where: { categoryId },
      update: { monthlyLimit },
      create: { categoryId, monthlyLimit },
    }),
  delete: (id: number) => prisma.budget.delete({ where: { id } }),
};

export const goalRepo = {
  all: () => prisma.goal.findMany({ orderBy: { createdAt: "asc" } }),
  create: (data: {
    name: string; icon?: string; targetAmount: number;
    currentSaved?: number; monthlyContribution?: number; deadline?: Date | null;
  }) => prisma.goal.create({ data }),
  update: (id: number, data: Partial<{
    name: string; icon: string; targetAmount: number;
    currentSaved: number; monthlyContribution: number; deadline: Date | null;
  }>) => prisma.goal.update({ where: { id }, data }),
  delete: (id: number) => prisma.goal.delete({ where: { id } }),
};

export const importRepo = {
  all: () => prisma.import.findMany({ orderBy: { importedAt: "desc" } }),
  create: (data: { filename: string; fileType: string; accountId?: number | null }) =>
    prisma.import.create({ data }),
  finish: (id: number, transactionCount: number, duplicateCount: number) =>
    prisma.import.update({ where: { id }, data: { transactionCount, duplicateCount, status: "completed" } }),
  rename: (id: number, filename: string) =>
    prisma.import.update({ where: { id }, data: { filename } }),
  /** Assign every transaction from an import to an account (null = unassign). */
  assignAccount: async (id: number, accountId: number | null) => {
    const c = await prisma.transaction.updateMany({ where: { importId: id }, data: { accountId } });
    await prisma.import.update({ where: { id }, data: { accountId } });
    return c.count;
  },
  /** Undo an import: delete its transactions then the import record. */
  undo: async (id: number) => {
    await prisma.transaction.deleteMany({ where: { importId: id } });
    return prisma.import.delete({ where: { id } });
  },
};

export const settingRepo = {
  async getAll(): Promise<Record<string, string>> {
    const rows = await prisma.setting.findMany();
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  },
  set: (key: string, value: string) =>
    prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } }),
};
