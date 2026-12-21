// For the `?url` import of the pdf.js worker. Named here because the server
// workspace typechecks this file too (its tests import the in-browser API).
/// <reference types="vite/client" />
/**
 * Statement import in the browser version.
 *
 * The file is read and parsed inside this tab — `File.text()` for a CSV,
 * pdf.js for a PDF — and the rows go straight into the in-browser store. No
 * byte of it is uploaded anywhere: there is no server to upload it to.
 *
 * Parsing, categorisation, merchant extraction and duplicate detection are the
 * server's own code (`@engine/importCore`), so a statement previews the same
 * way in both builds. What's written here is only the part the server does
 * with Prisma: the commit, against the in-memory tables.
 *
 * Demo data and real statements never mix: import is refused while the
 * browser holds the generated demo (see `isDemoData`), and the dialog offers
 * "Start with my own data" instead.
 */
import { DEMO_MARKER_KEY } from "@shared/demo";
import { extractMerchant } from "@engine/categorization.js";
import { aliasKey, canonicalMerchantName } from "@engine/merchantCore.js";
import {
  ImportFormatError, PDF_DETECTED_COLUMNS, PDF_UNREADABLE, buildPreview, commitIsTransfer, dateSpan, lookalikeIndex,
  lookalikeKey, parseCsvStatement, parsePdfStatement, previewRows, rowHash, textFromPdfItems, validRows,
  type RuleWithCategory,
} from "@engine/importCore.js";
import type { DuplicateLocation } from "@shared/types";
import { DemoHttpError, route } from "./router.js";
import { db, insert, type Row } from "./store.js";
import { categoryDTO, ymd } from "./data.js";

const MAX_BYTES = 25 * 1024 * 1024; // same limit as the server's multer config

/**
 * The browser version holds one dataset: the generated demo or the visitor's
 * own. The marker is the same settings row the installed app's
 * `loadDemoInto` writes, so "is this demo data?" has one answer in both.
 */
export const isDemoData = (): boolean =>
  db().setting.some((s) => s.key === DEMO_MARKER_KEY && s.value === "1");

function refuseOnDemoData(): void {
  if (isDemoData()) {
    throw new DemoHttpError(
      400,
      "Ikid is showing sample data. Choose “Start with my own data” first, so your statement isn't mixed in with invented transactions.",
    );
  }
}

/**
 * Rules joined to their category, shaped and ordered like `ruleRepo.all()`
 * (priority high to low, then keyword). The order only matters on an exact
 * tie, but then it decides, so it has to be the server's.
 */
function rulesWithCategory(): RuleWithCategory[] {
  return db().rule
    .map((r) => {
      const c = categoryDTO(r.categoryId);
      return {
        id: r.id,
        keyword: String(r.keyword),
        categoryId: r.categoryId as number,
        priority: Number(r.priority ?? 0),
        source: String(r.source ?? "user"),
        category: c ? { id: c.id, name: c.name, type: c.type } : null,
      };
    })
    .sort((a, b) => b.priority - a.priority || (a.keyword < b.keyword ? -1 : a.keyword > b.keyword ? 1 : 0));
}

const existingHashes = (): Set<string> => new Set(db().transaction.map((t) => String(t.hash)));

/**
 * Stored transactions in the rows' date window, keyed account-agnostically
 * (the engine's `lookalikeKey`), so a statement already imported under
 * another account — or none — is flagged. Same as the server's
 * `storedLookalikes`: dates compared as UTC calendar days.
 */
function storedLookalikes(rows: { date: string }[]): Map<string, DuplicateLocation> {
  const span = dateSpan(rows);
  if (!span) return new Map();
  const store = db();
  const names = new Map(store.account.map((a) => [a.id, String(a.name)]));
  const stored = [];
  for (const t of store.transaction) {
    const date = ymd(t.date);
    if (date < span.from || date > span.to) continue;
    const accountId = (t.accountId as number | null) ?? null;
    stored.push({
      date,
      amount: Number(t.amount),
      description: String(t.description),
      accountId,
      accountName: accountId != null ? names.get(accountId) ?? null : null,
    });
  }
  return lookalikeIndex(stored);
}

/**
 * Same behaviour as `merchantRepo.upsertByName`: a remembered alias wins
 * (that's what keeps a merge merged), otherwise find-or-create by canonical name.
 */
function upsertMerchant(name: string): Row {
  const store = db();
  const alias = store.merchantAlias.find((a) => a.alias === aliasKey(name));
  if (alias) {
    const m = store.merchant.find((x) => x.id === alias.merchantId);
    if (m) return m;
  }
  const canonical = canonicalMerchantName(name);
  return store.merchant.find((m) => m.name === canonical) ?? insert("merchant", { name: canonical });
}

/** Same as `ruleRepo.create`: upsert on (keyword, category). */
function upsertRule(keyword: string, categoryId: number, priority: number, source: string): void {
  const existing = db().rule.find((r) => r.keyword === keyword && r.categoryId === categoryId);
  if (existing) Object.assign(existing, { priority, source });
  else insert("rule", { keyword, categoryId, priority, source });
}

// ---------------------------------------------------------------------------
// PDF text, via pdf.js
// ---------------------------------------------------------------------------

/**
 * Lazy: pdf.js is the largest thing in the bundle, and most people import
 * CSVs. It's only fetched — from this same site — the first time a PDF is
 * dropped.
 */
async function pdfText(data: ArrayBuffer): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfTextWith(pdfjs, data);
}

/** The subset of pdf.js used here, so Node's build of it can be passed in tests. */
export interface PdfJs {
  getDocument(src: { data: Uint8Array; isEvalSupported: boolean }): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{ getTextContent(): Promise<{ items: object[] }> }>;
      destroy(): Promise<void>;
    }>;
  };
}

export async function pdfTextWith(pdfjs: PdfJs, data: ArrayBuffer): Promise<string> {
  // isEvalSupported:false — a statement is untrusted input, and pdf.js's
  // font-program fast path compiles code from it with `new Function`.
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
  try {
    const pages: { str: string; transform: number[] }[][] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(
        (content.items as { str?: string; transform?: number[] }[])
          .filter((it): it is { str: string; transform: number[] } => typeof it.str === "string" && Array.isArray(it.transform))
          .map((it) => ({ str: it.str, transform: it.transform })),
      );
    }
    return textFromPdfItems(pages);
  } finally {
    await doc.destroy();
  }
}

/** Swappable so the tests (in Node) can supply the text extractor. */
let extractPdfText: (data: ArrayBuffer) => Promise<string> = pdfText;
export function setPdfTextExtractor(fn: (data: ArrayBuffer) => Promise<string>): void {
  extractPdfText = fn;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

function fileFrom(body: unknown): { file: File; accountId: number | null } {
  if (!(body instanceof FormData)) throw new DemoHttpError(400, "No file uploaded (field name: file)");
  const file = body.get("file");
  if (!(file instanceof File)) throw new DemoHttpError(400, "No file uploaded (field name: file)");
  if (file.size > MAX_BYTES) throw new DemoHttpError(400, "That file is over 25 MB — is it really a statement?");
  const acc = body.get("accountId");
  return { file, accountId: acc ? Number(acc) : null };
}

const asHttp = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ImportFormatError) throw new DemoHttpError(400, e.message);
    throw e;
  }
};

route("POST /api/imports/preview", async ({ body }) => {
  refuseOnDemoData();
  const { file, accountId } = fileFrom(body);
  const lower = file.name.toLowerCase();
  const rules = rulesWithCategory();
  const existing = existingHashes();

  if (lower.endsWith(".csv") || file.type === "text/csv") {
    const content = new TextDecoder("utf-8").decode(new Uint8Array(await file.arrayBuffer()));
    const { cols, raw } = asHttp(() => parseCsvStatement(content));
    return buildPreview("csv", file.name, cols, previewRows(raw, rules, existing, accountId, storedLookalikes(validRows(raw))));
  }
  if (lower.endsWith(".pdf") || file.type === "application/pdf") {
    let text: string;
    try {
      text = await extractPdfText(await file.arrayBuffer());
    } catch {
      throw new DemoHttpError(400, PDF_UNREADABLE);
    }
    const raw = asHttp(() => parsePdfStatement(text));
    return buildPreview(
      "pdf", file.name, PDF_DETECTED_COLUMNS, previewRows(raw, rules, existing, accountId, storedLookalikes(validRows(raw))),
    );
  }
  throw new DemoHttpError(400, `Unsupported file type: ${file.name}. Upload a .csv or .pdf statement.`);
});

interface CommitRow {
  date: string;
  description: string;
  amount: number;
  balance?: number | null;
  refNumber?: string | null;
  merchant?: string;
  categoryId?: number | null;
  skip?: boolean;
  learn?: boolean;
  force?: boolean;
  isTransfer?: boolean;
}

/** Mirrors `commitImport` in importService.ts, step for step. */
route("POST /api/imports/commit", ({ body }) => {
  refuseOnDemoData();
  const b = (body ?? {}) as { filename?: string; fileType?: string; accountId?: number | null; rows?: CommitRow[] };
  const rows = b.rows ?? [];
  for (const r of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date)) || !r.description || typeof r.amount !== "number") {
      throw new DemoHttpError(400, "Some rows are missing a date, description or amount.");
    }
  }
  const accountId = b.accountId ?? null;
  // Look-alikes stored before this import, under any account: the preview
  // flagged them, and only "Import anyway" lets one through.
  const lookalikes = storedLookalikes(rows.filter((r) => !r.skip));
  const store = db();
  const unknown = store.category.find((c) => c.name === "Unknown");
  const transferCatIds = new Set(store.category.filter((c) => c.type === "transfer").map((c) => c.id));
  const imp = insert("import", {
    filename: String(b.filename ?? "statement"),
    fileType: String(b.fileType ?? "csv"),
    accountId,
    status: "processing",
    transactionCount: 0,
    duplicateCount: 0,
    importedAt: new Date(),
  });

  const hashes = existingHashes();
  let created = 0;
  let duplicates = 0;
  let forced = 0;
  for (const r of rows) {
    if (r.skip) continue;
    if (!r.force && lookalikes.has(lookalikeKey(r))) {
      duplicates++;
      continue;
    }
    const merchantName = r.merchant?.trim() || extractMerchant(r.description);
    const merchant = upsertMerchant(merchantName);
    let hash = rowHash(r, accountId, merchantName);

    if (r.learn && r.categoryId) upsertRule(merchantName.toUpperCase(), r.categoryId, 5, "learned");

    if (hashes.has(hash)) {
      if (!r.force) {
        duplicates++;
        continue;
      }
      // Same suffix scheme as the server, so "Find possible duplicates" can
      // tell a row the user deliberately kept from an accidental one.
      hash = `${hash}:dup-${Date.now()}-${forced++}`;
    }
    hashes.add(hash);
    insert("transaction", {
      date: new Date(r.date),
      description: r.description,
      amount: r.amount,
      balance: r.balance ?? null,
      type: r.amount >= 0 ? "credit" : "debit",
      refNumber: r.refNumber ?? null,
      notes: null,
      hash,
      isTransfer: commitIsTransfer(r, transferCatIds),
      cleared: false,
      categoryId: r.categoryId ?? unknown?.id ?? null,
      merchantId: merchant.id,
      accountId,
      importId: imp.id,
      createdAt: new Date(),
    });
    created++;
  }
  Object.assign(imp, { status: "completed", transactionCount: created, duplicateCount: duplicates });
  return { importId: imp.id, created, duplicates };
});

