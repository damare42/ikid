/**
 * File-import pipeline: parse CSV/PDF -> preview rows (with suggested
 * categories + duplicate flags) -> commit corrected rows to the database.
 */
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { transactionRepo, merchantRepo, ruleRepo, importRepo, categoryRepo } from "../repositories/index.js";
import { extractMerchant } from "./categorization.js";
import { transactionHash } from "./dedupe.js";
import type { RawRow } from "./parsers.js";
import {
  ImportFormatError, PDF_DETECTED_COLUMNS, PDF_UNREADABLE, buildPreview, commitIsTransfer, dateSpan, hashesToCheck,
  lookalikeIndex, lookalikeKey, parseCsvStatement, parsePdfStatement, previewRows, validRows,
} from "./importCore.js";
import type { DuplicateLocation, ImportPreview, ParsedRow } from "../../../shared/types.js";

/**
 * Stored transactions in the rows' date window, keyed account-agnostically —
 * so a statement already imported under another account (or none) is caught.
 * One indexed range query, however many transactions there are in total.
 */
async function storedLookalikes(rows: { date: string }[]): Promise<Map<string, DuplicateLocation>> {
  const span = dateSpan(rows);
  if (!span) return new Map();
  // Dates are stored as instants and keyed by their UTC calendar day (an
  // imported "2026-11-30" is 2026-11-30T00:00Z; one entered with a time can be
  // later that day). So the window is [from 00:00Z, the day after `to` 00:00Z).
  const before = new Date(span.to + "T00:00:00Z");
  before.setUTCDate(before.getUTCDate() + 1);
  const stored = await transactionRepo.lookalikesBetween(new Date(span.from + "T00:00:00Z"), before);
  return lookalikeIndex(stored.map((t) => ({
    date: t.date.toISOString().slice(0, 10),
    amount: t.amount,
    description: t.description,
    accountId: t.accountId,
    accountName: t.account?.name ?? null,
  })));
}

async function toPreviewRows(raw: RawRow[], accountId: number | null): Promise<ParsedRow[]> {
  const rules = await ruleRepo.all();
  const existing = new Set((await transactionRepo.findByHashes(hashesToCheck(raw, accountId))).map((t) => t.hash));
  return previewRows(raw, rules, existing, accountId, await storedLookalikes(validRows(raw)));
}

/** File problems become a 400 with the message intact; anything else is a real error. */
function asApiError<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ImportFormatError) throw new ApiError(400, e.message);
    throw e;
  }
}

export async function previewCsv(
  filename: string,
  content: string,
  accountId: number | null,
): Promise<ImportPreview> {
  const { cols, raw } = asApiError(() => parseCsvStatement(content));
  return buildPreview("csv", filename, cols, await toPreviewRows(raw, accountId));
}

export async function previewPdf(
  filename: string,
  buffer: Buffer,
  accountId: number | null,
): Promise<ImportPreview> {
  // pdf-parse is CJS; import lazily to keep startup fast.
  const { default: pdfParse } = await import("pdf-parse/lib/pdf-parse.js");
  let text: string;
  try {
    const result = await pdfParse(buffer);
    text = result.text;
  } catch (e) {
    logger.error("PDF parse failed", { message: (e as Error).message });
    throw new ApiError(400, PDF_UNREADABLE);
  }
  const raw = asApiError(() => parsePdfStatement(text));
  return buildPreview("pdf", filename, PDF_DETECTED_COLUMNS, await toPreviewRows(raw, accountId));
}

export interface CommitRow {
  date: string;
  description: string;
  amount: number;
  balance?: number | null;
  refNumber?: string | null;
  merchant?: string;
  categoryId?: number | null;
  skip?: boolean;
  /** True when the user manually chose this category — saves a learned rule. */
  learn?: boolean;
  /** Import even though it was flagged a duplicate (override false positives). */
  force?: boolean;
  /** Set when the user picked the category: whether that choice leaves it out of totals. */
  isTransfer?: boolean;
}

export async function commitImport(
  filename: string,
  fileType: string,
  rows: CommitRow[],
  accountId: number | null,
) {
  const unknown = await categoryRepo.byName("Unknown");
  const categories = await categoryRepo.all();
  const transferCatIds = new Set(categories.filter((c) => c.type === "transfer").map((c) => c.id));
  // Look-alikes stored before this import, under any account — the preview
  // flagged these, and only "Import anyway" lets one through. Rows created by
  // this commit aren't added: repeats within a file are the hash's business.
  const lookalikes = await storedLookalikes(rows.filter((r) => !r.skip));
  const imp = await importRepo.create({ filename, fileType, accountId });

  let created = 0;
  let duplicates = 0;
  let forcedCounter = 0;
  for (const r of rows) {
    if (r.skip) continue;
    if (!r.force && lookalikes.has(lookalikeKey(r))) {
      duplicates++;
      continue;
    }
    const merchantName = r.merchant?.trim() || extractMerchant(r.description);
    const merchant = await merchantRepo.upsertByName(merchantName);
    const hash = transactionHash({
      date: r.date, amount: r.amount, description: r.description,
      merchant: merchantName, accountId,
    });

    // Learn from manual corrections made in the review screen.
    if (r.learn && r.categoryId) {
      await ruleRepo.create({
        keyword: merchantName.toUpperCase(),
        categoryId: r.categoryId,
        priority: 5,
        source: "learned",
      });
    }
    const data = {
      date: new Date(r.date),
      description: r.description,
      amount: r.amount,
      balance: r.balance ?? null,
      type: r.amount >= 0 ? "credit" : "debit",
      refNumber: r.refNumber ?? null,
      hash,
      isTransfer: commitIsTransfer(r, transferCatIds),
      categoryId: r.categoryId ?? unknown?.id ?? null,
      merchantId: merchant.id,
      accountId,
      importId: imp.id,
    };
    try {
      await prisma.transaction.create({ data });
      created++;
    } catch (e: any) {
      if (e?.code !== "P2002") throw e; // not a unique-hash collision
      if (r.force) {
        // User overrode a duplicate flag — store it alongside the look-alike
        // with a uniqueness suffix so the hash constraint doesn't reject it.
        await prisma.transaction.create({
          data: { ...data, hash: `${hash}:dup-${Date.now()}-${forcedCounter++}` },
        });
        created++;
      } else {
        duplicates++; // genuine duplicate — skipped
      }
    }
  }
  await importRepo.finish(imp.id, created, duplicates);
  logger.info("Import committed", { filename, created, duplicates });
  return { importId: imp.id, created, duplicates };
}
