/**
 * Lossless JSON export / import — the "no lock-in" guarantee, made real.
 *
 * The export is a single human-readable JSON document containing everything in
 * a profile: accounts, categories, merchants, tags, transactions, rules,
 * budgets, goals, assets with their value history and investment quarters,
 * merchant merges, settings, saved calculations and planner conversations.
 *
 * What is in the file, model by model (server/prisma/schema.prisma; the
 * browser's store has the same tables). `EXPORT_COVERAGE` below says the same
 * thing in a form a test checks against the schema, so a new table can't be
 * left out of backups by accident.
 *
 *  - Account, Category, Merchant, Tag, Import, Transaction, Rule, Budget, Goal,
 *    Asset, AssetSnapshot, Setting, SavedCalculation, Conversation: since v1.
 *  - MerchantAlias (v2): nested in its merchant as `aliases`, so a merge
 *    survives the next import after a restore.
 *  - InvestmentQuarter (v2): nested in its asset as `quarters`, beside the
 *    asset's `accountType` (v2) and `snapshots`.
 *  - Transaction.cleared (v2): reconciliation is the user's own work.
 *
 * Not in the file, deliberately: row ids (see below), and timestamps the
 * database stamps by itself (`createdAt`, `updatedAt`). Two settings describe
 * where the data lives rather than the data, and are never taken from a file
 * on restore: the browser's last-backup time (`browserLastExportAt`, never
 * exported; a replace restore sets it to the file's `exportedAt`) and the
 * server's `dedupeHashVersion` (which hash format its rows are in).
 *
 * Design choices that matter:
 *
 *  - **Natural keys, not database IDs.** A transaction references its category,
 *    merchant and account *by name*. That makes the file readable, diffable,
 *    and portable into a different profile (or a rebuilt database) where the
 *    numeric IDs would be meaningless.
 *  - **Dedupe hashes are preserved**, so re-importing an export doesn't create
 *    duplicates and a later statement import still recognises what you have.
 *  - **The pure transforms are separated from the database**, so round-trip
 *    fidelity is unit-tested without needing a live SQLite file.
 *
 * Importing is treated as untrusted input: the document is validated with zod
 * before a single row is written.
 */
import { z } from "zod";
import { EXPORT_FORMAT, LOCKED_EXPORT_FORMAT } from "./backupFileCheck.js";

// Defined beside the quick "is this a backup file?" check, which the app's
// pages use without pulling in zod.
export { EXPORT_FORMAT, LOCKED_EXPORT_FORMAT };
/**
 * 2 added merchant aliases, investment quarters, `accountType` on assets and
 * `cleared` on transactions. All optional, so a version-1 file still restores.
 */
export const EXPORT_VERSION = 2;

/**
 * Every Prisma model, and where it goes in the export. Checked against
 * schema.prisma by export.test.ts: add a model without deciding this and the
 * test fails.
 */
export const EXPORT_COVERAGE: Readonly<Record<string, string>> = {
  Account: "data.accounts",
  Category: "data.categories",
  Merchant: "data.merchants",
  MerchantAlias: "data.merchants[].aliases",
  Tag: "data.tags",
  Transaction: "data.transactions",
  Rule: "data.rules",
  Budget: "data.budgets",
  Goal: "data.goals",
  Import: "data.imports",
  Setting: "data.settings",
  Asset: "data.assets",
  InvestmentQuarter: "data.assets[].quarters",
  AssetSnapshot: "data.assets[].snapshots",
  Conversation: "data.conversations",
  SavedCalculation: "data.savedCalculations",
};

// ---------- the document shape (also the validation schema) ----------

const isoDate = z.string().min(4);

const accountSchema = z.object({
  name: z.string().min(1),
  type: z.string(),
  currency: z.string().default("USD"),
});

const categorySchema = z.object({
  name: z.string().min(1),
  type: z.string(),
  color: z.string(),
});

/**
 * Import history has no single natural key (two files can share a name), so a
 * transaction points at its import with the pair that *is* unique in practice:
 * the filename plus the exact moment it was imported. Still readable, still no
 * database IDs.
 */
const importRefSchema = z.object({ filename: z.string(), importedAt: z.string() });

const importSchema = importRefSchema.extend({
  fileType: z.string().default("csv"),
  status: z.string().default("completed"),
  transactionCount: z.number().default(0),
  duplicateCount: z.number().default(0),
  account: z.string().nullable().optional(),
});

const transactionSchema = z.object({
  date: isoDate,
  description: z.string(),
  amount: z.number(),
  balance: z.number().nullable().optional(),
  type: z.string().optional(),
  refNumber: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  hash: z.string(),
  isTransfer: z.boolean().optional(),
  cleared: z.boolean().optional(), // v2
  category: z.string().nullable().optional(),
  merchant: z.string().nullable().optional(),
  account: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  import: importRefSchema.nullable().optional(),
});

const ruleSchema = z
  .object({
    keyword: z.string().min(1),
    priority: z.number().default(0),
    source: z.string().default("user"),
    category: z.string().min(1),
  })
  // Built-in rules always rank at 0 in both builds. Backups from the old
  // browser build carry them at their keyword length, which would let a
  // built-in beat a correction the person made; restore them at 0.
  .transform((r) => (r.source === "default" ? { ...r, priority: 0 } : r));

const budgetSchema = z.object({
  category: z.string().min(1),
  monthlyLimit: z.number(),
});

const goalSchema = z.object({
  name: z.string().min(1),
  icon: z.string().optional(),
  targetAmount: z.number(),
  currentSaved: z.number().default(0),
  monthlyContribution: z.number().default(0),
  deadline: isoDate.nullable().optional(),
});

const quarterSchema = z.object({
  quarter: z.string().regex(/^\d{4}-Q[1-4]$/),
  beginning: z.number(),
  contributed: z.number().default(0),
  closing: z.number(),
  unvested: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
});

const merchantSchema = z.object({
  name: z.string().min(1),
  /** Names merged into this merchant (v2), as stored: see merchantCore.aliasKey. */
  aliases: z.array(z.string().min(1)).default([]),
});

const assetSchema = z.object({
  name: z.string().min(1),
  kind: z.string(),
  isLiability: z.boolean(),
  icon: z.string().optional(),
  units: z.number().nullable().optional(),
  unitPrice: z.number().nullable().optional(),
  accountType: z.string().nullable().optional(), // v2
  ratePct: z.number().nullable().optional(),
  monthlyPayment: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
  snapshots: z.array(z.object({ date: isoDate, value: z.number() })).default([]),
  quarters: z.array(quarterSchema).default([]), // v2
});

const savedCalcSchema = z.object({
  kind: z.string(),
  name: z.string(),
  inputs: z.record(z.string(), z.number()),
});

const conversationSchema = z.object({
  title: z.string(),
  messages: z.string(), // stored as serialized JSON
});

export const exportDocumentSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.number(),
  exportedAt: z.string(),
  appVersion: z.string().optional(),
  profile: z.string().optional(),
  counts: z.record(z.string(), z.number()).optional(),
  data: z.object({
    accounts: z.array(accountSchema).default([]),
    categories: z.array(categorySchema).default([]),
    merchants: z.array(merchantSchema).default([]),
    tags: z.array(z.object({ name: z.string().min(1) })).default([]),
    imports: z.array(importSchema).default([]),
    transactions: z.array(transactionSchema).default([]),
    rules: z.array(ruleSchema).default([]),
    budgets: z.array(budgetSchema).default([]),
    goals: z.array(goalSchema).default([]),
    assets: z.array(assetSchema).default([]),
    settings: z.record(z.string(), z.string()).default({}),
    savedCalculations: z.array(savedCalcSchema).default([]),
    conversations: z.array(conversationSchema).default([]),
  }),
});

export type ExportDocument = z.infer<typeof exportDocumentSchema>;
export type ExportData = ExportDocument["data"];

// ---------- pure transforms (unit-tested without a database) ----------

/** Raw rows as they come back from Prisma, with relations included. */
export interface RawSnapshot {
  accounts: { name: string; type: string; currency: string }[];
  categories: { name: string; type: string; color: string }[];
  merchants: { name: string; aliases: { alias: string }[] }[];
  tags: { name: string }[];
  imports: {
    filename: string; fileType: string; status: string;
    transactionCount: number; duplicateCount: number; importedAt: Date;
    account: { name: string } | null;
  }[];
  transactions: {
    date: Date; description: string; amount: number; balance: number | null;
    type: string; refNumber: string | null; notes: string | null; hash: string;
    isTransfer: boolean; cleared: boolean;
    category: { name: string } | null;
    merchant: { name: string } | null;
    account: { name: string } | null;
    import: { filename: string; importedAt: Date } | null;
    tags: { name: string }[];
  }[];
  rules: { keyword: string; priority: number; source: string; category: { name: string } }[];
  budgets: { monthlyLimit: number; category: { name: string } }[];
  goals: {
    name: string; icon: string; targetAmount: number; currentSaved: number;
    monthlyContribution: number; deadline: Date | null;
  }[];
  assets: {
    name: string; kind: string; isLiability: boolean; icon: string;
    units: number | null; unitPrice: number | null; accountType: string | null;
    ratePct: number | null; monthlyPayment: number | null; notes: string | null;
    snapshots: { date: Date; value: number }[];
    quarters: {
      quarter: string; beginning: number; contributed: number; closing: number;
      unvested: number | null; notes: string | null;
    }[];
  }[];
  settings: { key: string; value: string }[];
  savedCalculations: { kind: string; name: string; inputs: string }[];
  conversations: { title: string; messages: string }[];
}

const ymd = (d: Date) => new Date(d).toISOString().slice(0, 10);

/** Build the export document from raw rows. Pure — no I/O. */
export function toExportDocument(
  raw: RawSnapshot,
  meta: { profile?: string; appVersion?: string; now?: Date } = {},
): ExportDocument {
  const data: ExportData = {
    accounts: raw.accounts.map((a) => ({ name: a.name, type: a.type, currency: a.currency })),
    categories: raw.categories.map((c) => ({ name: c.name, type: c.type, color: c.color })),
    merchants: raw.merchants.map((m) => ({
      name: m.name,
      aliases: m.aliases.map((a) => a.alias).sort(),
    })),
    tags: raw.tags.map((t) => ({ name: t.name })),
    imports: raw.imports.map((i) => ({
      filename: i.filename,
      importedAt: new Date(i.importedAt).toISOString(),
      fileType: i.fileType,
      status: i.status,
      transactionCount: i.transactionCount,
      duplicateCount: i.duplicateCount,
      account: i.account?.name ?? null,
    })),
    transactions: raw.transactions.map((t) => ({
      date: ymd(t.date),
      description: t.description,
      amount: t.amount,
      balance: t.balance,
      type: t.type,
      refNumber: t.refNumber,
      notes: t.notes,
      hash: t.hash,
      isTransfer: t.isTransfer,
      cleared: t.cleared,
      category: t.category?.name ?? null,
      merchant: t.merchant?.name ?? null,
      account: t.account?.name ?? null,
      import: t.import
        ? { filename: t.import.filename, importedAt: new Date(t.import.importedAt).toISOString() }
        : null,
      tags: t.tags.map((x) => x.name),
    })),
    rules: raw.rules.map((r) => ({
      keyword: r.keyword, priority: r.priority, source: r.source, category: r.category.name,
    })),
    budgets: raw.budgets.map((b) => ({ category: b.category.name, monthlyLimit: b.monthlyLimit })),
    goals: raw.goals.map((g) => ({
      name: g.name, icon: g.icon, targetAmount: g.targetAmount,
      currentSaved: g.currentSaved, monthlyContribution: g.monthlyContribution,
      deadline: g.deadline ? ymd(g.deadline) : null,
    })),
    assets: raw.assets.map((a) => ({
      name: a.name, kind: a.kind, isLiability: a.isLiability, icon: a.icon,
      units: a.units, unitPrice: a.unitPrice, accountType: a.accountType, ratePct: a.ratePct,
      monthlyPayment: a.monthlyPayment, notes: a.notes,
      snapshots: a.snapshots.map((s) => ({ date: ymd(s.date), value: s.value })),
      quarters: [...a.quarters]
        .sort((x, y) => x.quarter.localeCompare(y.quarter))
        .map((q) => ({
          quarter: q.quarter, beginning: q.beginning, contributed: q.contributed, closing: q.closing,
          unvested: q.unvested, notes: q.notes,
        })),
    })),
    settings: Object.fromEntries(raw.settings.map((s) => [s.key, s.value])),
    savedCalculations: raw.savedCalculations.map((c) => ({
      kind: c.kind, name: c.name, inputs: safeParseInputs(c.inputs),
    })),
    conversations: raw.conversations.map((c) => ({ title: c.title, messages: c.messages })),
  };

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: (meta.now ?? new Date()).toISOString(),
    appVersion: meta.appVersion,
    profile: meta.profile,
    counts: {
      accounts: data.accounts.length,
      categories: data.categories.length,
      merchants: data.merchants.length,
      merchantAliases: data.merchants.reduce((n, m) => n + m.aliases.length, 0),
      tags: data.tags.length,
      imports: data.imports.length,
      transactions: data.transactions.length,
      rules: data.rules.length,
      budgets: data.budgets.length,
      goals: data.goals.length,
      assets: data.assets.length,
      investmentQuarters: data.assets.reduce((n, a) => n + a.quarters.length, 0),
      savedCalculations: data.savedCalculations.length,
      conversations: data.conversations.length,
    },
    data,
  };
}

function safeParseInputs(json: string): Record<string, number> {
  try {
    const parsed = JSON.parse(json);
    if (parsed && typeof parsed === "object") {
      return Object.fromEntries(
        Object.entries(parsed).filter(([, v]) => typeof v === "number"),
      ) as Record<string, number>;
    }
  } catch { /* corrupt row — export it as empty rather than failing the whole file */ }
  return {};
}

export class ImportFormatError extends Error {}

/**
 * What a locked backup file sent as it is gets back. Only the page opens a
 * locked file — it asks for the phrase or code and sends the plain export —
 * so the server (and the browser build's restore) never holds the secret.
 */
export const LOCKED_FILE_REFUSED =
  "This backup is locked. Choose it in Ikid's Settings, which asks for the unlock phrase or recovery code " +
  "and opens it on this device first.";

/**
 * Validate an untrusted document. Throws ImportFormatError with a readable
 * message rather than a zod dump.
 */
export function parseExportDocument(input: unknown): ExportDocument {
  if (input && typeof input === "object" && (input as { format?: unknown }).format === LOCKED_EXPORT_FORMAT) {
    throw new ImportFormatError(LOCKED_FILE_REFUSED);
  }
  const result = exportDocumentSchema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.join(".") || "the file";
    throw new ImportFormatError(
      `This doesn't look like an ikid export (${where}: ${first?.message ?? "invalid"}).`,
    );
  }
  if (result.data.version > EXPORT_VERSION) {
    throw new ImportFormatError(
      `This export was made by a newer version of ikid (format v${result.data.version}; this build understands v${EXPORT_VERSION}). Update ikid and try again.`,
    );
  }
  return result.data;
}

/** Summary of what an import would (or did) write. */
export interface ImportSummary {
  accounts: number;
  categories: number;
  merchants: number;
  merchantAliases: number;
  tags: number;
  imports: number;
  transactions: number;
  duplicateTransactions: number;
  rules: number;
  budgets: number;
  goals: number;
  assets: number;
  investmentQuarters: number;
  settings: number;
  savedCalculations: number;
  conversations: number;
}

export const emptySummary = (): ImportSummary => ({
  accounts: 0, categories: 0, merchants: 0, merchantAliases: 0, tags: 0, imports: 0, transactions: 0,
  duplicateTransactions: 0, rules: 0, budgets: 0, goals: 0, assets: 0, investmentQuarters: 0,
  settings: 0, savedCalculations: 0, conversations: 0,
});

/** Stable in-file key for an import record (filename + exact import moment). */
export const importKey = (ref: { filename: string; importedAt: string }): string =>
  `${ref.importedAt}\u0000${ref.filename}`;

/**
 * Every entity name a document references, so an import can create the
 * supporting rows even if the file's own lists are incomplete (hand-edited
 * files, or one exported from an older version).
 */
export function referencedNames(data: ExportData): {
  accounts: Set<string>; categories: Set<string>; merchants: Set<string>; tags: Set<string>;
} {
  const accounts = new Set(data.accounts.map((a) => a.name));
  const categories = new Set(data.categories.map((c) => c.name));
  const merchants = new Set(data.merchants.map((m) => m.name));
  const tags = new Set(data.tags.map((t) => t.name));

  for (const i of data.imports) if (i.account) accounts.add(i.account);
  for (const t of data.transactions) {
    if (t.account) accounts.add(t.account);
    if (t.category) categories.add(t.category);
    if (t.merchant) merchants.add(t.merchant);
    for (const tag of t.tags ?? []) tags.add(tag);
  }
  for (const r of data.rules) categories.add(r.category);
  for (const b of data.budgets) categories.add(b.category);
  return { accounts, categories, merchants, tags };
}
