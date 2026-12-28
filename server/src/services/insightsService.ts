/**
 * Smart insights: month-over-month category/merchant movements, subscription
 * audit, savings opportunities.
 *
 * This file is now only the fetching. The heuristics are pure and live in
 * insightsCore, so the hosted demo runs the same ones instead of a shorter
 * version of its own — see the note there.
 */
import { categoryBreakdown, merchantBreakdown, monthlySeries, recurringPayments } from "./analyticsService.js";
import { billsSummary } from "./billsService.js";
import { buildInsights } from "./insightsCore.js";
import { monthEnd, monthStart, today, yearMonthOf } from "./calendar.js";
import type { InsightDTO } from "../../../shared/types.js";

export async function generateInsights(): Promise<InsightDTO[]> {
  const [y, m] = yearMonthOf(today());
  const curFrom = monthStart(y, m - 1); // last full month
  const curTo = monthEnd(y, m - 1);
  const prevFrom = monthStart(y, m - 2);
  const prevTo = monthEnd(y, m - 2);

  const [currentCategories, previousCategories, currentMerchants, previousMerchants, series, recurring, bills] =
    await Promise.all([
      categoryBreakdown(curFrom, curTo),
      categoryBreakdown(prevFrom, prevTo),
      merchantBreakdown(curFrom, curTo, 50),
      merchantBreakdown(prevFrom, prevTo, 50),
      monthlySeries(12),
      recurringPayments(),
      billsSummary(30),
    ]);

  return buildInsights({
    currentCategories, previousCategories, currentMerchants, previousMerchants, series, recurring,
    bills: { monthlyCommitted: bills.monthlyCommitted, count: bills.bills.length },
  });
}
