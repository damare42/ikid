/**
 * File-import pipeline: parse CSV/PDF -> preview rows (with suggested
 * categories + duplicate flags) -> commit corrected rows to the database.
 */
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { transactionRepo, merchantRepo, ruleRepo, importRepo, categoryRepo } from "../repositories/index.js";
import { extractMerchant, isTransferDescription } from "./categorization.js";
import { transactionHash } from "./dedupe.js";
import type { RawRow } from "./parsers.js";
import { TRANSFER_KEYWORDS } from "./defaults.js";
import {
  ImportFormatError, PDF_DETECTED_COLUMNS, PDF_UNREADABLE, buildPreview, hashesToCheck,
  parseCsvStatement, parsePdfStatement, previewRows,
} from "./importCore.js";
import type { ImportPreview, ParsedRow } from "../../../shared/types.js";

async function toPreviewRows(raw: RawRow[], accountId: number | null): Promise<ParsedRow[]> {
  const rules = await ruleRepo.all();
  const existing = new Set((await transactionRepo.findByHashes(hashesToCheck(raw, accountId))).map((t) => t.hash));
  return previewRows(raw, rules, existing, accountId);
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
  const imp = await importRepo.create({ filename, fileType, accountId });

  let created = 0;
  let duplicates = 0;
  let forcedCounter = 0;
  for (const r of rows) {
    if (r.skip) continue;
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
      isTransfer:
        isTransferDescription(r.description, TRANSFER_KEYWORDS) ||
        (r.categoryId != null && transferCatIds.has(r.categoryId)),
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
