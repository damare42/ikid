import { prisma } from "../lib/prisma.js";
import { budgetRepo } from "../repositories/index.js";
import type { BudgetStatusDTO } from "../../../shared/types.js";
import { daysInMonth as monthDays, monthEnd, monthStart, today } from "./calendar.js";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Budget status for a given month, with an end-of-month spend forecast. */
export async function budgetStatus(year: number, month: number): Promise<BudgetStatusDTO[]> {
  const budgets = await budgetRepo.all();
  if (budgets.length === 0) return [];

  const from = monthStart(year, month);
  const to = monthEnd(year, month);
  const now = today();
  const daysInMonth = monthDays(year, month);
  const isCurrentMonth = now >= from && now <= to;
  const daysElapsed = isCurrentMonth ? Math.max(1, now.getUTCDate()) : daysInMonth;

  const spentRows = await prisma.transaction.groupBy({
    by: ["categoryId"],
    where: {
      categoryId: { in: budgets.map((b) => b.categoryId) },
      date: { gte: from, lte: to },
      amount: { lt: 0 },
      isTransfer: false,
    },
    _sum: { amount: true },
  });
  const spentByCat = new Map(spentRows.map((r) => [r.categoryId, -(r._sum.amount ?? 0)]));

  return budgets
    .map((b) => {
      const spent = round2(spentByCat.get(b.categoryId) ?? 0);
      const remaining = round2(b.monthlyLimit - spent);
      const forecast = round2((spent / daysElapsed) * daysInMonth);
      return {
        id: b.id,
        categoryId: b.categoryId,
        categoryName: b.category.name,
        categoryColor: b.category.color,
        monthlyLimit: b.monthlyLimit,
        spent,
        remaining,
        pctUsed: b.monthlyLimit > 0 ? round2((spent / b.monthlyLimit) * 100) : 0,
        overBudget: spent > b.monthlyLimit,
        forecast,
      };
    })
    .sort((a, b) => b.pctUsed - a.pctUsed);
}
