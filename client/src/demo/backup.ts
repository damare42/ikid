/**
 * Backup and restore for the browser version.
 *
 * In a browser, the data lives in this site's storage, and "clear browsing
 * data" deletes it. So the JSON export is the backup, and it has to be the
 * real one: the same lossless `ikid-export` document the installed app writes
 * (built by the server's own `toExportDocument`), and restorable with the same
 * merge/replace semantics (`importExport` in backupRestore.ts), validated by
 * the same `parseExportDocument`. A file exported here imports into an
 * install, and the other way round — the browser is never a dead end.
 *
 * The only thing that isn't the server's code is the part that touches tables:
 * gathering rows into a `RawSnapshot`, and writing a parsed document back.
 */
import {
  ImportFormatError, LOCKED_EXPORT_FORMAT, emptySummary, importKey, parseExportDocument, referencedNames, toExportDocument,
  type ImportSummary, type RawSnapshot,
} from "@engine/exportService.js";
import { mayHoldLegacyHashes, restoreHasher } from "@engine/hashRecovery.js";
import { unlockExport, type LockSecret } from "@engine/lockCore.js";
import { aliasKey } from "@engine/merchantCore.js";
import { DemoHttpError, route } from "./router.js";
import {
  LAST_EXPORT_KEY, LockedError, REPLACEMENT_NOT_SAVED_MESSAGE, ReadOnlyError, backupFileFor, db, endFirstRun, insert,
  readOnlyState, refuseIfReadOnly, replaceLockedData, replaceUnreadableData, saveReplacementNow, saveRestoredWithLock,
  type DemoStore, type ReplaceLockedResult, type ReplaceUnreadableResult, type RestoreWithLockResult, type Row,
} from "./store.js";
import { asDate } from "./data.js";
import { isDemoData } from "./imports.js";
import { IS_HOSTED_DEMO } from "../lib/build.js";
import { DEMO_KEEPS_NOTHING } from "../lib/sampleDataCopy.js";
import { LOCKED_FILE_DAMAGED, LOCKED_FILE_NEWER } from "../lib/lockCopy.js";

export { LAST_EXPORT_KEY };

const byId = (rows: Row[]) => new Map(rows.map((r) => [r.id, r]));
const nameOf = (m: Map<number, Row>, id: unknown) => {
  const r = id == null ? undefined : m.get(id as number);
  return r ? { name: String(r.name) } : null;
};

/** Rows joined the way `buildExport` asks Prisma for them. */
export function rawSnapshot(store: DemoStore): RawSnapshot {
  const accounts = byId(store.account);
  const categories = byId(store.category);
  const merchants = byId(store.merchant);
  const imports = byId(store.import);
  const sortByName = (rows: Row[]) => [...rows].sort((a, b) => String(a.name).localeCompare(String(b.name)));

  return {
    accounts: sortByName(store.account).map((a) => ({
      name: String(a.name), type: String(a.type ?? "checking"), currency: String(a.currency ?? "USD"),
    })),
    categories: sortByName(store.category).map((c) => ({
      name: String(c.name), type: String(c.type), color: String(c.color ?? "#64748b"),
    })),
    merchants: sortByName(store.merchant).map((m) => ({
      name: String(m.name),
      aliases: store.merchantAlias.filter((a) => a.merchantId === m.id).map((a) => ({ alias: String(a.alias) })),
    })),
    tags: sortByName(store.tag).map((t) => ({ name: String(t.name) })),
    imports: [...store.import]
      .sort((a, b) => asDate(a.importedAt).getTime() - asDate(b.importedAt).getTime())
      .map((i) => ({
        filename: String(i.filename),
        fileType: String(i.fileType ?? "csv"),
        status: String(i.status ?? "completed"),
        transactionCount: Number(i.transactionCount ?? 0),
        duplicateCount: Number(i.duplicateCount ?? 0),
        importedAt: asDate(i.importedAt),
        account: nameOf(accounts, i.accountId),
      })),
    transactions: [...store.transaction]
      .sort((a, b) => asDate(a.date).getTime() - asDate(b.date).getTime() || a.id - b.id)
      .map((t) => {
        const imp = t.importId == null ? undefined : imports.get(t.importId as number);
        return {
          date: asDate(t.date),
          description: String(t.description),
          amount: Number(t.amount),
          balance: (t.balance as number | null) ?? null,
          type: String(t.type ?? (Number(t.amount) >= 0 ? "credit" : "debit")),
          refNumber: (t.refNumber as string | null) ?? null,
          notes: (t.notes as string | null) ?? null,
          hash: String(t.hash),
          isTransfer: Boolean(t.isTransfer),
          cleared: Boolean(t.cleared),
          category: nameOf(categories, t.categoryId),
          merchant: nameOf(merchants, t.merchantId),
          account: nameOf(accounts, t.accountId),
          import: imp ? { filename: String(imp.filename), importedAt: asDate(imp.importedAt) } : null,
          tags: [],
        };
      }),
    rules: [...store.rule]
      .sort((a, b) => String(a.keyword).localeCompare(String(b.keyword)))
      .filter((r) => categories.has(r.categoryId as number))
      .map((r) => ({
        keyword: String(r.keyword), priority: Number(r.priority ?? 0), source: String(r.source ?? "user"),
        category: { name: String(categories.get(r.categoryId as number)!.name) },
      })),
    budgets: store.budget
      .filter((b) => categories.has(b.categoryId as number))
      .map((b) => ({
        monthlyLimit: Number(b.monthlyLimit),
        category: { name: String(categories.get(b.categoryId as number)!.name) },
      })),
    goals: store.goal.map((g) => ({
      name: String(g.name), icon: String(g.icon ?? "🎯"), targetAmount: Number(g.targetAmount ?? 0),
      currentSaved: Number(g.currentSaved ?? 0), monthlyContribution: Number(g.monthlyContribution ?? 0),
      deadline: g.deadline ? asDate(g.deadline) : null,
    })),
    assets: sortByName(store.asset).map((a) => ({
      name: String(a.name), kind: String(a.kind), isLiability: Boolean(a.isLiability), icon: String(a.icon ?? "💰"),
      units: (a.units as number | null) ?? null, unitPrice: (a.unitPrice as number | null) ?? null,
      accountType: (a.accountType as string | null) ?? null,
      ratePct: (a.ratePct as number | null) ?? null, monthlyPayment: (a.monthlyPayment as number | null) ?? null,
      notes: (a.notes as string | null) ?? null,
      snapshots: store.assetSnapshot
        .filter((s) => s.assetId === a.id)
        .sort((x, y) => asDate(x.date).getTime() - asDate(y.date).getTime())
        .map((s) => ({ date: asDate(s.date), value: Number(s.value) })),
      quarters: store.investmentQuarter
        .filter((q) => q.assetId === a.id)
        .map((q) => ({
          quarter: String(q.quarter), beginning: Number(q.beginning), contributed: Number(q.contributed ?? 0),
          closing: Number(q.closing), unvested: (q.unvested as number | null) ?? null,
          notes: (q.notes as string | null) ?? null,
        })),
    })),
    settings: store.setting
      .filter((s) => s.key !== LAST_EXPORT_KEY)
      .map((s) => ({ key: String(s.key), value: String(s.value) })),
    savedCalculations: store.savedCalculation.map((c) => ({
      kind: String(c.kind), name: String(c.name), inputs: String(c.inputs ?? "{}"),
    })),
    conversations: store.conversation.map((c) => ({ title: String(c.title), messages: String(c.messages ?? "[]") })),
  };
}

function setSetting(key: string, value: string): void {
  const found = db().setting.find((s) => s.key === key);
  if (found) found.value = value;
  // Settings are keyed by `key`, not id — same as the seeding adapter.
  else db().setting.push({ key, value } as unknown as Row);
}

route("GET /api/settings/export.json", async () => {
  // Read-only shows an empty store in place of data it couldn't load; a
  // "backup" of that would be an empty file that looks like a real one.
  refuseIfReadOnly();
  const doc = toExportDocument(rawSnapshot(db()), {
    profile: isDemoData() ? "demo" : "browser",
    appVersion: "browser",
  });
  // A GET doesn't normally save; this one records that a backup now exists.
  // So it runs as a change (`saves: true`): it first picks up another tab's
  // newer save — the file then holds that tab's data too — and its own save
  // is checked like any other, instead of being dropped without a word.
  setSetting(LAST_EXPORT_KEY, doc.exportedAt);
  // With App lock on, the file is a locked backup (`ikid-export-locked`):
  // a backup in iCloud or Downloads is no more readable than Ikid itself.
  return backupFileFor(doc);
}, { saves: true });

// ---------------------------------------------------------------------------
// Restore — importExport, against the in-memory tables
// ---------------------------------------------------------------------------

type Mode = "merge" | "replace";

/**
 * Every table a restore writes, so a replace leaves nothing of what was there
 * (settings are handled separately: the last-backup time becomes the file's). Rows that
 * point at others come before what they point at, the same order as the
 * server, though here nothing enforces it. Typed as a record so adding a table
 * to the store without deciding about it fails to compile.
 */
const CLEARED_BY_REPLACE: Record<keyof DemoStore, boolean> = {
  transaction: true, assetSnapshot: true, investmentQuarter: true, asset: true, import: true,
  rule: true, budget: true, goal: true, tag: true, merchantAlias: true, merchant: true,
  category: true, account: true, savedCalculation: true, conversation: true,
  setting: false,
};
const TABLES_CLEARED_BY_REPLACE = (Object.keys(CLEARED_BY_REPLACE) as (keyof DemoStore)[])
  .filter((t) => CLEARED_BY_REPLACE[t]);

export function restore(input: unknown, mode: Mode): ImportSummary {
  const doc = parseExportDocument(input); // throws ImportFormatError
  const { data } = doc;
  const store = db();
  const summary = emptySummary();

  if (mode === "replace") {
    for (const t of TABLES_CLEARED_BY_REPLACE) store[t] = [];
    // Replace means "this file is the data now", including whether it's demo.
    store.setting = store.setting.filter((s) => s.key === LAST_EXPORT_KEY);
  }

  // The export carries no `createdAt` (see exportService). Restored
  // transactions are stamped with when the file was made, so they don't count
  // as "new since your last backup": they're in a backup file already.
  const fileMade = Date.parse(doc.exportedAt);
  const fileTime = Number.isNaN(fileMade) ? Date.now() : fileMade;
  const lastExport = Date.parse(
    (store.setting.find((s) => s.key === LAST_EXPORT_KEY)?.value as string | undefined) ?? "",
  );
  // A merge keeps this browser's last-backup time (what was already here isn't
  // in the file), so stamp no later than it; a replace takes the file's time.
  const restoredAt = new Date(
    mode === "merge" && !Number.isNaN(lastExport) ? Math.min(fileTime, lastExport) : fileTime,
  );

  const refs = referencedNames(data);
  const findOrCreate = (
    table: "account" | "category" | "merchant" | "tag",
    names: Set<string>,
    make: (name: string) => Record<string, unknown>,
    count: keyof ImportSummary,
  ) => {
    const ids = new Map<string, number>();
    for (const name of names) {
      const found = store[table].find((r) => r.name === name);
      if (found) { ids.set(name, found.id); continue; }
      ids.set(name, insert(table, make(name)).id);
      summary[count]++;
    }
    return ids;
  };

  const accountMeta = new Map(data.accounts.map((a) => [a.name, a]));
  const accountIds = findOrCreate("account", refs.accounts, (name) => ({
    name, type: accountMeta.get(name)?.type ?? "checking", currency: accountMeta.get(name)?.currency ?? "USD",
  }), "accounts");
  const categoryMeta = new Map(data.categories.map((c) => [c.name, c]));
  const categoryIds = findOrCreate("category", refs.categories, (name) => ({
    name, type: categoryMeta.get(name)?.type ?? "expense", color: categoryMeta.get(name)?.color ?? "#64748b",
  }), "categories");
  const merchantIds = findOrCreate("merchant", refs.merchants, (name) => ({ name }), "merchants");
  findOrCreate("tag", refs.tags, (name) => ({ name }), "tags");

  // Merges: an alias is unique, so one already here (pointing anywhere) wins.
  for (const m of data.merchants) {
    const merchantId = merchantIds.get(m.name);
    if (!merchantId) continue;
    for (const raw of m.aliases) {
      const alias = aliasKey(raw);
      if (!alias || store.merchantAlias.some((a) => a.alias === alias)) continue;
      insert("merchantAlias", { alias, merchantId });
      summary.merchantAliases++;
    }
  }

  const importIds = new Map<string, number>();
  for (const i of data.imports) {
    const importedAt = new Date(i.importedAt);
    const found = store.import.find(
      (r) => r.filename === i.filename && asDate(r.importedAt).getTime() === importedAt.getTime(),
    );
    if (found) { importIds.set(importKey(i), found.id); continue; }
    const row = insert("import", {
      filename: i.filename, fileType: i.fileType, status: i.status,
      transactionCount: i.transactionCount, duplicateCount: i.duplicateCount, importedAt,
      accountId: i.account ? accountIds.get(i.account) ?? null : null,
    });
    importIds.set(importKey(i), row.id);
    summary.imports++;
  }

  const hashFor = restoreHasher(store.transaction.map((t) => String(t.hash)), mayHoldLegacyHashes(doc));
  for (const t of data.transactions) {
    const accountId = t.account ? accountIds.get(t.account) ?? null : null;
    const hash = hashFor({
      date: t.date.slice(0, 10), amount: t.amount, description: t.description,
      merchant: t.merchant ?? null, accountId, hash: t.hash,
    });
    if (hash == null) { summary.duplicateTransactions++; continue; }
    insert("transaction", {
      date: new Date(t.date),
      description: t.description,
      amount: t.amount,
      balance: t.balance ?? null,
      type: t.type ?? (t.amount >= 0 ? "credit" : "debit"),
      refNumber: t.refNumber ?? null,
      notes: t.notes ?? null,
      hash,
      isTransfer: t.isTransfer ?? false,
      cleared: t.cleared ?? false,
      categoryId: t.category ? categoryIds.get(t.category) ?? null : null,
      merchantId: t.merchant ? merchantIds.get(t.merchant) ?? null : null,
      accountId,
      importId: t.import ? importIds.get(importKey(t.import)) ?? null : null,
      createdAt: restoredAt,
    });
    summary.transactions++;
  }

  for (const r of data.rules) {
    const categoryId = categoryIds.get(r.category);
    if (!categoryId) continue;
    const found = store.rule.find((x) => x.keyword === r.keyword && x.categoryId === categoryId);
    if (found) Object.assign(found, { priority: r.priority, source: r.source });
    else insert("rule", { keyword: r.keyword, categoryId, priority: r.priority, source: r.source });
    summary.rules++;
  }

  for (const b of data.budgets) {
    const categoryId = categoryIds.get(b.category);
    if (!categoryId) continue;
    const found = store.budget.find((x) => x.categoryId === categoryId);
    if (found) found.monthlyLimit = b.monthlyLimit;
    else insert("budget", { categoryId, monthlyLimit: b.monthlyLimit });
    summary.budgets++;
  }

  for (const g of data.goals) {
    if (store.goal.some((x) => x.name === g.name)) continue;
    insert("goal", {
      name: g.name, icon: g.icon ?? "🎯", targetAmount: g.targetAmount, currentSaved: g.currentSaved,
      monthlyContribution: g.monthlyContribution, deadline: g.deadline ? new Date(g.deadline) : null,
      createdAt: new Date(),
    });
    summary.goals++;
  }

  // An asset already here (by name) is left as it is, with its own value
  // history and quarters; the file's are only added with a new asset.
  for (const a of data.assets) {
    if (store.asset.some((x) => x.name === a.name)) continue;
    const row = insert("asset", {
      name: a.name, kind: a.kind, isLiability: a.isLiability, icon: a.icon ?? "💰",
      units: a.units ?? null, unitPrice: a.unitPrice ?? null, accountType: a.accountType ?? null,
      ratePct: a.ratePct ?? null, monthlyPayment: a.monthlyPayment ?? null, notes: a.notes ?? null,
      createdAt: new Date(),
    });
    for (const s of a.snapshots) insert("assetSnapshot", { assetId: row.id, date: new Date(s.date), value: s.value });
    // One row per quarter, as the server's unique key enforces; a repeat keeps the last.
    for (const q of new Map(a.quarters.map((x) => [x.quarter, x])).values()) {
      insert("investmentQuarter", {
        assetId: row.id, quarter: q.quarter, beginning: q.beginning, contributed: q.contributed,
        closing: q.closing, unvested: q.unvested ?? null, notes: q.notes ?? null,
      });
      summary.investmentQuarters++;
    }
    summary.assets++;
  }

  for (const [key, value] of Object.entries(data.settings)) {
    if (key === LAST_EXPORT_KEY) continue;
    setSetting(key, value);
    summary.settings++;
  }

  for (const c of data.savedCalculations) {
    if (store.savedCalculation.some((x) => x.name === c.name && x.kind === c.kind)) continue;
    insert("savedCalculation", { kind: c.kind, name: c.name, inputs: JSON.stringify(c.inputs), createdAt: new Date() });
    summary.savedCalculations++;
  }

  for (const c of data.conversations) {
    if (store.conversation.some((x) => x.title === c.title)) continue;
    insert("conversation", { title: c.title, messages: c.messages, createdAt: new Date(), updatedAt: new Date() });
    summary.conversations++;
  }

  // After a replace, everything here came from that file, so it is the last
  // backup. Still only a settings row, and still left out of the export.
  if (mode === "replace") setSetting(LAST_EXPORT_KEY, restoredAt.toISOString());

  return summary;
}

/** Why a locked backup file didn't open, in words for the person. */
export type LockedFileRefusal =
  /** Neither the phrase it was saved under nor its recovery code: ask again. */
  | { ok: false; reason: "wrongSecret" }
  /** The secret was right, but the file is damaged — or from a newer Ikid. */
  | { ok: false; reason: "damaged" | "newer"; message: string };


/** Open a locked backup file: its export document and key, or why not. Nothing is changed. */
async function openLockedFile(raw: unknown, secret: LockSecret) {
  const out = await unlockExport(raw, secret);
  if (out.ok) return out;
  if (out.reason === "wrongSecret") return { ok: false, reason: "wrongSecret" } as const;
  return { ok: false, reason: out.reason, message: out.reason === "newer" ? LOCKED_FILE_NEWER : LOCKED_FILE_DAMAGED } as const;
}

/**
 * "Forgot it?" → Restore from a backup file, while locked (phase3-spec §3
 * J5). Every request is refused while locked, so this isn't one: the lock
 * screen calls it directly. The file is checked before anything happens;
 * then the locked record is kept aside and the file's data replaces it,
 * exactly as Settings' replace restore would (see `replaceLockedData`).
 *
 * A locked backup file needs the phrase it was saved under or its recovery
 * code (`secret`); it is opened here, in the page, and Ikid is then locked
 * with the file's lock.
 */
export async function restoreOverLocked(
  input: unknown,
  secret?: LockSecret,
): Promise<
  | { ok: true; summary: ImportSummary; adopted: boolean; choosePhrase: boolean; lockOff: boolean }
  | { ok: false; reason: "notBackup"; message: string }
  | LockedFileRefusal
  | Exclude<ReplaceLockedResult, { ok: true }>
> {
  if (IS_HOSTED_DEMO) return { ok: false, reason: "notBackup", message: DEMO_KEEPS_NOTHING };
  let doc = input;
  let key = undefined as Parameters<typeof replaceLockedData>[1];
  if (secret && isLockedFile(input)) {
    const opened = await openLockedFile(input, secret);
    if (!opened.ok) return opened;
    doc = opened.payload;
    key = opened.key;
  }
  try {
    parseExportDocument(doc);
  } catch (e) {
    if (e instanceof ImportFormatError) return { ok: false, reason: "notBackup", message: e.message };
    throw e;
  }
  let summary: ImportSummary | null = null;
  const out = await replaceLockedData(() => {
    summary = restore(doc, "replace");
  }, key);
  if (!out.ok) return out;
  // A plain backup over locked data: the data is no longer locked.
  return { ok: true, summary: summary!, adopted: key != null, choosePhrase: key != null && choosesPhrase(secret), lockOff: key == null };
}

/**
 * Restore a backup file over saved data this page can't read (read-only,
 * `unreadable`): what the damaged wording's "Restore a backup file" leads
 * to. Replace only — there is nothing readable to add to — and never over
 * data from a newer build. The damaged record is kept aside first, exactly
 * as stored (see `replaceUnreadableData`).
 *
 * A locked backup file needs its phrase or recovery code (`secret`); Ikid
 * then holds the data unlocked, saved locked with the file's lock, as after
 * `restoreOverLocked`.
 */
export async function restoreOverUnreadable(
  input: unknown,
  secret?: LockSecret,
): Promise<
  | { ok: true; summary: ImportSummary; adopted: boolean; choosePhrase: boolean; lockOff: boolean }
  | { ok: false; reason: "notBackup"; message: string }
  | LockedFileRefusal
  | Exclude<ReplaceUnreadableResult, { ok: true }>
> {
  if (IS_HOSTED_DEMO) return { ok: false, reason: "notBackup", message: DEMO_KEEPS_NOTHING };
  let doc = input;
  let key = undefined as Parameters<typeof replaceUnreadableData>[1];
  if (isLockedFile(input)) {
    if (!secret) return { ok: false, reason: "notBackup", message: "This backup is locked: open it with its unlock phrase or recovery code." };
    const opened = await openLockedFile(input, secret);
    if (!opened.ok) return opened;
    doc = opened.payload;
    key = opened.key;
  }
  try {
    parseExportDocument(doc);
  } catch (e) {
    if (e instanceof ImportFormatError) return { ok: false, reason: "notBackup", message: e.message };
    throw e;
  }
  let summary: ImportSummary | null = null;
  const out = await replaceUnreadableData(() => {
    summary = restore(doc, "replace");
  }, key);
  if (!out.ok) return out;
  return { ok: true, summary: summary!, adopted: key != null, choosePhrase: key != null && choosesPhrase(secret), lockOff: key == null && out.wasLocked };
}

/**
 * Whether a restore that took on a locked file's lock was opened with the
 * recovery code. The page then holds the data unlocked, with the file's key,
 * and asks for a new unlock phrase before anything else — the same step as
 * "Use my recovery code" on the lock screen (spec §3 J4): someone who needed
 * the code may not know the phrase the file was saved under.
 */
const choosesPhrase = (secret: LockSecret | undefined): boolean => !!secret && "recoveryCode" in secret;

const isLockedFile = (raw: unknown): boolean =>
  !!raw && typeof raw === "object" && (raw as { format?: unknown }).format === LOCKED_EXPORT_FORMAT;

/**
 * Restore a locked backup file (phase3-spec §3 J9, J10): Welcome → "I have
 * a backup file", or Settings, once the person has typed the phrase it was
 * saved under or its recovery code. Not a request, for the same reason as
 * `restoreOverLocked`: the secret opens the file here, in the page, and
 * never travels with the data.
 *
 * Opened first — a wrong secret changes nothing — then restored with the
 * usual merge/replace, and saved locked (`saveRestoredWithLock`): with the
 * file's lock where the lock was off here (`adopted`), with this device's
 * where it was on. From the lock screen, use `restoreOverLocked`.
 *
 * Either way the page goes on holding the restored data unlocked, with the
 * key it was just saved under, exactly as after `unlock`: the screens open
 * it without a reload, so nobody is asked for the phrase a second time.
 * `choosePhrase`: the file's lock was taken on with its recovery code, so a
 * new unlock phrase comes first (see `choosesPhrase`).
 */
export async function restoreLockedBackup(
  raw: unknown,
  secret: LockSecret,
  mode: Mode,
): Promise<
  | { ok: true; summary: ImportSummary; adopted: boolean; choosePhrase: boolean }
  | LockedFileRefusal
  | { ok: false; reason: "refused"; message: string }
  | Exclude<RestoreWithLockResult, { ok: true }>
> {
  if (IS_HOSTED_DEMO) return { ok: false, reason: "refused", message: DEMO_KEEPS_NOTHING };
  // Over damaged data: replace only, with the damaged record kept aside.
  if (mode === "replace" && readOnlyState()?.reason === "unreadable") {
    const out = await restoreOverUnreadable(raw, secret);
    if (out.ok) return out;
    // Opened, but not a backup inside: the file is damaged.
    if (out.reason === "notBackup") return { ok: false, reason: "damaged", message: LOCKED_FILE_DAMAGED };
    if (out.reason === "notUnreadable") return { ok: false, reason: "refused", message: readOnlyState()?.message ?? "" };
    return out;
  }
  const opened = await openLockedFile(raw, secret);
  if (!opened.ok) return opened;
  const doc = opened.payload;
  try {
    parseExportDocument(doc);
  } catch (e) {
    if (e instanceof ImportFormatError) return { ok: false, reason: "damaged", message: LOCKED_FILE_DAMAGED };
    throw e;
  }
  if (mode === "merge" && isDemoData()) return { ok: false, reason: "refused", message: NO_MERGE_INTO_SAMPLE };
  let summary: ImportSummary | null = null;
  try {
    const out = await saveRestoredWithLock(opened.key, () => {
      summary = restore(doc, mode);
    });
    if (!out.ok) return out;
    return { ok: true, summary: summary!, adopted: out.adopted, choosePhrase: out.adopted && choosesPhrase(secret) };
  } catch (e) {
    if (e instanceof LockedError || e instanceof ReadOnlyError) return { ok: false, reason: "refused", message: e.message };
    throw e;
  }
}

const NO_MERGE_INTO_SAMPLE =
  "Ikid is showing sample data. Use “Restore from a backup file” to put your backup in its place.";

route("POST /api/settings/import.json", async ({ body, query, overDamaged }) => {
  const mode: Mode = query.get("mode") === "replace" ? "replace" : "merge";
  // Restoring puts someone's real data in; the demo keeps nothing and never
  // holds it. Refused here as well as never being offered.
  if (IS_HOSTED_DEMO) throw new DemoHttpError(400, DEMO_KEEPS_NOTHING);
  // Merging a real backup into the generated demo would mix invented and real
  // transactions — the one thing the browser version never does.
  if (mode === "merge" && isDemoData()) throw new DemoHttpError(400, NO_MERGE_INTO_SAMPLE);

  let payload: unknown;
  if (body instanceof FormData) {
    const file = body.get("file");
    if (!(file instanceof File)) throw new DemoHttpError(400, "No export file uploaded (field name: file).");
    try {
      payload = JSON.parse(await file.text());
    } catch {
      throw new DemoHttpError(400, "That file isn't valid JSON.");
    }
  } else if (body && typeof body === "object" && "format" in body) {
    payload = body;
  } else {
    throw new DemoHttpError(400, "No export file uploaded (field name: file).");
  }

  if (overDamaged) {
    // The saved data is damaged: the one change allowed is putting a backup
    // in its place, with the damaged record kept aside (see the router).
    const out = await restoreOverUnreadable(payload);
    if (out.ok) return { ok: true, mode, summary: out.summary, lockOff: out.lockOff };
    if (out.reason === "notBackup") throw new DemoHttpError(400, out.message);
    if (out.reason === "otherTab") throw new DemoHttpError(409, "Ikid was changed in another tab just now, so nothing was restored. Try again.");
    if (out.reason === "failed") throw new DemoHttpError(507, `${REPLACEMENT_NOT_SAVED_MESSAGE} (${out.error})`);
    // No longer damaged by the time it ran (another tab, or a reload): ask again.
    throw new DemoHttpError(409, readOnlyState()?.message ?? "Ikid's saved data changed just now, so nothing was restored. Try again.");
  }

  try {
    const summary = restore(payload, mode);
    if (mode === "replace") {
      // Restoring a backup file is one of the three ways to start: from here
      // on, the browser keeps what it holds. Saved before answering, because
      // the page reloads as soon as it hears back.
      endFirstRun();
      await saveReplacementNow();
    }
    return { ok: true, mode, summary };
  } catch (e) {
    if (e instanceof ImportFormatError) throw new DemoHttpError(400, e.message);
    throw e;
  }
}, { whileUnreadable: (query) => query.get("mode") === "replace" });
