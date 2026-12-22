/**
 * Merchant normalization — the database half.
 *
 * The grouping rules live in merchantCore.ts, which is pure and shared with the
 * hosted demo. This file is the part that touches rows: performing a merge, and
 * remembering it so the next import doesn't undo it.
 */
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { aliasKey, canonicalMerchantName, computeMerchantGroups } from "./merchantCore.js";

export { aliasKey, canonicalMerchantName, computeMerchantGroups };
export type { MerchantRow } from "./merchantCore.js";

/**
 * Merge the given merchant ids into one merchant named `targetName`, and
 * remember the merge so it survives the next import.
 *
 * The remembering is the point. Moving the transactions and deleting the spare
 * merchant rows fixes the past; without an alias the next statement containing
 * "MALEDA MARKET" calls `upsertByName`, finds no merchant by that name, and
 * creates it again — so the merge appeared to work and then silently came
 * undone. Recording each source name against the target makes a user's merge
 * behave the way the built-in brand list already did.
 */
export async function mergeMerchants(ids: number[], targetName: string): Promise<number> {
  const name = targetName.trim();
  const sources = await prisma.merchant.findMany({ where: { id: { in: ids } }, select: { name: true } });
  const target = await prisma.merchant.upsert({ where: { name }, update: {}, create: { name } });
  const sourceIds = ids.filter((id) => id !== target.id);

  if (sourceIds.length > 0) {
    await prisma.transaction.updateMany({
      where: { merchantId: { in: sourceIds } },
      data: { merchantId: target.id },
    });
    // Aliases first: deleting a merchant cascades to its own aliases, so any
    // name a source merchant had already absorbed has to be re-pointed at the
    // new target before the source row goes. Otherwise merging A into B and
    // then B into C would lose A's aliases and A would come back on the next
    // import — the original bug, one level deeper.
    await prisma.merchantAlias.updateMany({
      where: { merchantId: { in: sourceIds } },
      data: { merchantId: target.id },
    });
    await prisma.merchant.deleteMany({ where: { id: { in: sourceIds } } });
  }

  // Every name involved, including the target's own: an incoming statement
  // line that extracts to the target name should short-circuit here too.
  for (const alias of new Set(sources.map((s) => aliasKey(s.name)).concat(aliasKey(name)))) {
    await prisma.merchantAlias.upsert({
      where: { alias },
      update: { merchantId: target.id },
      create: { alias, merchantId: target.id },
    });
  }
  return target.id;
}

/** Run auto-normalization across all merchants. Returns a summary. */
export async function normalizeAllMerchants() {
  // Counts come along so the group can be named after the spelling people
  // actually see, rather than whichever happens to be shortest.
  const rows = await prisma.merchant.findMany({
    select: { id: true, name: true, _count: { select: { transactions: true } } },
  });
  const merchants = rows.map((m) => ({ id: m.id, name: m.name, transactionCount: m._count.transactions }));
  const groups = computeMerchantGroups(merchants);
  let merged = 0;
  const applied: { target: string; from: string[] }[] = [];
  for (const [target, ids] of groups) {
    const fromNames = merchants.filter((m) => ids.includes(m.id)).map((m) => m.name);
    await mergeMerchants(ids, target);
    merged += ids.length;
    applied.push({ target, from: fromNames });
  }
  logger.info("Merchant normalization complete", { groups: applied.length, merchantsTouched: merged });
  return { groups: applied.length, merchantsTouched: merged, applied };
}
