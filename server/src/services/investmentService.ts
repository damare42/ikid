/**
 * Quarterly investment records — the database half.
 *
 * The arithmetic lives in quarterCore.ts, which is pure and shared with the
 * in-browser build. This file stores the quarters and keeps them consistent
 * with the asset snapshots that net worth is built from.
 */
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/errors.js";
import {
  INVESTMENT_ACCOUNT_TYPES, compareQuarters, lastClosedQuarter, missingQuarters,
  performanceSeries, plannerBalances, previousQuarter, quarterOf, quarterPerformance,
  quarterRange, summariseQuarters,
  type InvestmentAccountType, type QuarterKey, type QuarterPerformance,
  type SeriesTotals,
} from "./quarterCore.js";

const r2 = (n: number) => Math.round(n * 100) / 100;

const isQuarterKey = (s: string): s is QuarterKey => /^\d{4}-Q[1-4]$/.test(s);

export function assertAccountType(t: string): InvestmentAccountType {
  if (!(INVESTMENT_ACCOUNT_TYPES as readonly string[]).includes(t)) {
    throw new ApiError(400, `Unknown account type: ${t}`);
  }
  return t as InvestmentAccountType;
}

export interface QuarterInput {
  quarter: string;
  /** Omit to take the previous quarter's closing balance. */
  beginning?: number | null;
  contributed: number;
  /** Vested value only, for an RSU account. */
  closing: number;
  /** RSU accounts: value still unvested at the end of the quarter. */
  unvested?: number | null;
  notes?: string | null;
}

/**
 * Record (or correct) one quarter for one account.
 *
 * Two things happen beyond the obvious insert.
 *
 * **The beginning balance is derived, not trusted.** When a previous quarter
 * exists its closing balance *is* this quarter's opening balance — they are the
 * same moment. Letting someone type a different number produces a series with
 * an invisible discontinuity, where money appears or vanishes between December
 * and January and no screen can explain it. An explicit `beginning` is only
 * honoured for the first quarter of an account, where there is nothing to
 * carry forward.
 *
 * **An asset snapshot is written at the quarter's end date.** Net worth is
 * built from snapshots, so without this the quarterly figures and the net-worth
 * chart would drift apart — the account would show a year of growth on one
 * screen and a flat line on the other.
 */
export async function recordQuarter(assetId: number, input: QuarterInput) {
  if (!isQuarterKey(input.quarter)) {
    throw new ApiError(400, `Expected a quarter like "2026-Q1", got "${input.quarter}"`);
  }
  const quarter = input.quarter;

  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) throw new ApiError(404, "Asset not found");
  if (asset.kind !== "investment") {
    throw new ApiError(400, "Quarterly tracking is for investment accounts");
  }

  // A quarter you are standing in has no closing balance yet — whatever gets
  // typed is wrong by the end of the week.
  if (compareQuarters(quarter, lastClosedQuarter()) > 0) {
    throw new ApiError(400, `${quarter} hasn't finished yet — record it once the quarter closes.`);
  }

  const prev = await prisma.investmentQuarter.findUnique({
    where: { assetId_quarter: { assetId, quarter: previousQuarter(quarter) } },
  });
  const beginning = prev ? prev.closing : r2(input.beginning ?? 0);

  const row = await prisma.investmentQuarter.upsert({
    where: { assetId_quarter: { assetId, quarter } },
    update: {
      beginning,
      contributed: r2(input.contributed),
      closing: r2(input.closing),
      unvested: input.unvested == null ? null : r2(input.unvested),
      notes: input.notes ?? null,
    },
    create: {
      assetId,
      quarter,
      beginning,
      contributed: r2(input.contributed),
      closing: r2(input.closing),
      unvested: input.unvested == null ? null : r2(input.unvested),
      notes: input.notes ?? null,
    },
  });

  // row.closing, never closing + unvested. This is the line that keeps a
  // promise out of net worth.
  await syncSnapshot(assetId, quarter, row.closing);

  // Correcting a quarter moves every later opening balance with it, or the
  // series silently keeps the old discontinuity.
  await recarryForward(assetId, quarter);

  return quarterPerformance({
    quarter,
    beginning: row.beginning,
    contributed: row.contributed,
    closing: row.closing,
  });
}

/** Keep the net-worth snapshot for a quarter in step with its closing balance. */
async function syncSnapshot(assetId: number, quarter: QuarterKey, closing: number) {
  const { to } = quarterRange(quarter);
  const date = new Date(`${to}T12:00:00.000Z`);
  const existing = await prisma.assetSnapshot.findFirst({ where: { assetId, date } });
  if (existing) {
    await prisma.assetSnapshot.update({ where: { id: existing.id }, data: { value: Math.abs(closing) } });
  } else {
    await prisma.assetSnapshot.create({ data: { assetId, date, value: Math.abs(closing) } });
  }
}

/**
 * After a quarter changes, push its closing balance into the next quarter's
 * opening balance, and onward for as long as records exist.
 */
async function recarryForward(assetId: number, from: QuarterKey) {
  const later = (await prisma.investmentQuarter.findMany({ where: { assetId } }))
    .filter((q) => compareQuarters(q.quarter as QuarterKey, from) > 0)
    .sort((a, b) => compareQuarters(a.quarter as QuarterKey, b.quarter as QuarterKey));

  let prevClosing = (await prisma.investmentQuarter.findUnique({
    where: { assetId_quarter: { assetId, quarter: from } },
  }))!.closing;

  for (const q of later) {
    if (q.beginning !== prevClosing) {
      await prisma.investmentQuarter.update({
        where: { id: q.id },
        data: { beginning: prevClosing },
      });
    }
    prevClosing = q.closing;
  }
}

export interface AccountQuarters {
  assetId: number;
  name: string;
  accountType: InvestmentAccountType | null;
  quarters: QuarterPerformance[];
  totals: SeriesTotals;
  /** Closed quarters with no record yet, oldest first. */
  missing: QuarterKey[];
}

export async function accountQuarters(assetId: number): Promise<AccountQuarters> {
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    include: { quarters: true },
  });
  if (!asset) throw new ApiError(404, "Asset not found");

  const entries = asset.quarters
    .map((q) => ({
      quarter: q.quarter as QuarterKey,
      beginning: q.beginning,
      contributed: q.contributed,
      closing: q.closing,
      unvested: q.unvested ?? undefined,
    }))
    .sort((a, b) => compareQuarters(a.quarter, b.quarter));

  return {
    assetId: asset.id,
    name: asset.name,
    accountType: (asset.accountType as InvestmentAccountType | null) ?? null,
    quarters: performanceSeries(entries),
    totals: summariseQuarters(entries),
    missing: missingQuarters(entries.map((e) => e.quarter), {
      since: quarterOf(asset.createdAt.toISOString().slice(0, 10)),
    }),
  };
}

/** Every investment account, with its quarters — what the Investments view shows. */
export async function allAccountQuarters(): Promise<AccountQuarters[]> {
  const assets = await prisma.asset.findMany({
    where: { kind: "investment" },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  return Promise.all(assets.map((a) => accountQuarters(a.id)));
}

/**
 * The accounts whose balances the retirement planner should start from.
 *
 * Only tagged accounts count. An untagged investment has no tax treatment the
 * planner can reason about, and guessing one would put real money in the wrong
 * bucket — the difference between Traditional and Roth is the entire point of
 * the bridge calculation.
 */
export async function retirementPrefill() {
  const assets = await prisma.asset.findMany({
    where: { kind: "investment", accountType: { not: null } },
    include: { quarters: true, snapshots: { orderBy: { date: "desc" }, take: 1 } },
  });

  const accounts = assets.map((a) => {
    const entries = a.quarters.map((q) => ({
      quarter: q.quarter as QuarterKey,
      beginning: q.beginning,
      contributed: q.contributed,
      // Vested only. The planner must never see the unvested figure.
      closing: q.closing,
    }));
    const totals = summariseQuarters(entries);
    return {
      name: a.name,
      type: a.accountType as InvestmentAccountType,
      // The quarterly series is the better source when it exists; otherwise
      // fall back to the plain snapshot so an account tracked the old way is
      // still counted.
      balance: entries.length ? totals.balance : r2(a.snapshots[0]?.value ?? 0),
      contributed: entries.length ? totals.contributed : undefined,
    };
  });

  return {
    accounts: accounts.map((a) => ({ name: a.name, type: a.type, balance: a.balance })),
    balances: plannerBalances(accounts),
    /** False when nothing is tagged, so the UI can explain rather than show zeroes. */
    available: accounts.length > 0,
  };
}
