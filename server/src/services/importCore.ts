/**
 * The pure half of the import pipeline: file content in, preview rows out.
 *
 * Lifted out of importService so the browser version imports statements with
 * the same code as the server rather than a copy of it — column detection,
 * categorisation, merchant extraction and duplicate flagging all happen here.
 * What stays in importService is only what needs the database: loading the
 * rules and looking up which hashes already exist.
 *
 * No Prisma, no Express and no Node-only imports, so it runs unchanged in the
 * browser — including the duplicate hash (dedupe.ts), which is the same
 * SHA-256 in both.
 */
import Papa from "papaparse";
import type { ImportPreview, ParsedRow } from "../../../shared/types.js";
import { categorize, extractMerchant, isPersonPayment, isTransferDescription, type MatchRule } from "./categorization.js";
import { PERSON_PAYMENT_KEYWORDS, TRANSFER_KEYWORDS } from "./defaults.js";
import { transactionHash } from "./dedupe.js";
import { detectColumns, parsePdfText, rowFromCsv, type RawRow } from "./parsers.js";

/** A problem with the file itself, as opposed to a bug. Shown to the user verbatim. */
export class ImportFormatError extends Error {}

/** A rule with the category it points at — what `ruleRepo.all()` returns. */
export type RuleWithCategory = MatchRule & {
  id: number;
  category?: { id: number; name: string; type?: string } | null;
};

/** The bank's text says money moved between your own accounts (never a payment to a person). */
export const looksLikeTransfer = (description: string): boolean =>
  isTransferDescription(description, TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS);

/**
 * Whether a committed row is left out of income and spending.
 *
 * `isTransfer` is set by the review screen on any row whose category the user
 * changed, and then it decides: picking Housing for a row whose text says
 * "TRANSFER" means it was a payment, and it counts. Without it, the row's text
 * or a transfer-type category decides, as before.
 */
export function commitIsTransfer(
  row: { description: string; categoryId?: number | null; isTransfer?: boolean },
  transferCategoryIds: Set<number>,
): boolean {
  if (typeof row.isTransfer === "boolean") return row.isTransfer;
  return looksLikeTransfer(row.description) || (row.categoryId != null && transferCategoryIds.has(row.categoryId));
}

/** The duplicate identity used by preview and commit alike. */
export const rowHash = (r: { date: string; amount: number; description: string }, accountId: number | null, merchant?: string) =>
  transactionHash({
    date: r.date,
    amount: r.amount,
    description: r.description,
    merchant: merchant ?? extractMerchant(r.description),
    accountId,
  });

/** Hashes of the rows worth looking up — invalid rows have no identity. */
export const hashesToCheck = (raw: RawRow[], accountId: number | null): string[] =>
  raw.filter((r) => r.problems.length === 0).map((r) => rowHash(r, accountId));

/**
 * Suggest a category and flag duplicates, against what's already stored
 * (`existing`) and against earlier rows in the same file.
 */
export function previewRows(
  raw: RawRow[],
  rules: RuleWithCategory[],
  existing: Set<string>,
  accountId: number | null,
): ParsedRow[] {
  const seenInFile = new Set<string>();
  return raw.map((r) => {
    const valid = r.problems.length === 0;
    let duplicate = false;
    if (valid) {
      const h = rowHash(r, accountId);
      duplicate = existing.has(h) || seenInFile.has(h);
      seenInFile.add(h);
    }
    const matched = valid ? categorize(r.description, rules) : null;
    const matchedCat = matched ? rules.find((x) => x.id === matched.id)?.category : null;
    return {
      date: r.date,
      description: r.description,
      amount: r.amount,
      balance: r.balance,
      type: r.type,
      refNumber: r.refNumber,
      merchant: valid ? extractMerchant(r.description) : "",
      suggestedCategoryId: matchedCat?.id ?? null,
      suggestedCategoryName: matchedCat?.name ?? null,
      transfer: valid && (looksLikeTransfer(r.description) || matchedCat?.type === "transfer"),
      personPayment: valid && isPersonPayment(r.description),
      duplicate,
      valid,
      problems: r.problems,
    };
  });
}

/** Parse a CSV statement into raw rows, or explain why it can't be read. */
export function parseCsvStatement(content: string): { cols: Record<string, string | null>; raw: RawRow[] } {
  const parsed = Papa.parse<Record<string, unknown>>(content, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });
  if (!parsed.meta.fields || parsed.meta.fields.length < 2) {
    throw new ImportFormatError("Could not read CSV headers. Is the file a valid CSV export?");
  }
  const cols = detectColumns(parsed.meta.fields);
  if (!cols.date || (!cols.amount && !cols.debit && !cols.credit)) {
    throw new ImportFormatError(
      `Could not detect required columns. Found headers: ${parsed.meta.fields.join(", ")}. Need at least a date column and an amount (or debit/credit) column.`,
    );
  }
  return { cols, raw: parsed.data.map((rec) => rowFromCsv(rec as Record<string, any>, cols)) };
}

export const PDF_UNREADABLE = "Could not read this PDF. It may be scanned/image-only.";

/** Raw rows from a PDF's extracted text, or explain why there are none. */
export function parsePdfStatement(text: string): RawRow[] {
  const raw = parsePdfText(text);
  if (raw.length === 0) {
    throw new ImportFormatError(
      "No transactions found in this PDF. Ikid looks for lines like 'MM/DD DESCRIPTION $AMOUNT'. Try the CSV export from your bank instead.",
    );
  }
  return raw;
}

export const PDF_DETECTED_COLUMNS = { date: "auto", description: "auto", amount: "auto", balance: "auto" };

export function buildPreview(
  fileType: "csv" | "pdf",
  filename: string,
  detectedColumns: Record<string, string | null>,
  rows: ParsedRow[],
): ImportPreview {
  return {
    fileType,
    filename,
    detectedColumns,
    rows,
    totalRows: rows.length,
    duplicates: rows.filter((r) => r.duplicate).length,
  };
}

/**
 * pdf-parse's page renderer, reproduced so both builds turn a PDF into the
 * same text: items on the same baseline are concatenated as-is, a change of
 * baseline starts a new line, pages are separated by a blank line.
 * `parsePdfText` was written against exactly this output.
 */
export function textFromPdfItems(pages: { str: string; transform: number[] }[][]): string {
  return pages
    .map((items) => {
      let lastY: number | undefined;
      let text = "";
      for (const item of items) {
        const y = item.transform[5];
        // `!lastY`, not `=== undefined`: pdf-parse treats a baseline of 0 as
        // "no previous line" too, and matching it exactly is the point.
        if (lastY === y || !lastY) text += item.str;
        else text += "\n" + item.str;
        lastY = y;
      }
      return text;
    })
    .join("\n\n");
}
