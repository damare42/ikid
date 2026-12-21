/**
 * The demo's in-browser database.
 *
 * This exists so a stranger can use the *real* application — every screen,
 * every filter, every chart — without installing anything and without a server
 * holding their data. Describing a finance app is weak; letting someone drive
 * it is the whole argument.
 *
 * The trick that makes it honest rather than a mock-up: the dataset is built
 * by `loadDemoInto()`, the same function the installed app uses for demo mode,
 * against an in-memory object that satisfies the same `DemoDb` interface it
 * normally gets from Prisma. So the demo can't drift from the product — if the
 * generator changes, this changes with it.
 *
 * The store lives in memory while the page is open and is saved to this
 * browser's IndexedDB after every change (see persist.ts), so a reload picks
 * up where the visitor left off. Only the first visit — or a reset — runs the
 * generator. Where IndexedDB is unavailable it degrades to the old behaviour:
 * in memory, regenerated on reload.
 *
 * Saved data this build can't use — written by a newer build, or unreadable —
 * is never replaced. The page opens read-only instead (see `readOnlyState`).
 */
import { DEFAULT_CATEGORIES, DEFAULT_RULES } from "@engine/defaults.js";
import { loadDemoInto, type DemoDb } from "@engine/demoData.js";
import {
  CURRENT_SCHEMA, defaultBackend, readSnapshot, requestDurableStorage,
  type PersistBackend, type Snapshot, type SnapshotSchema,
} from "./persist.js";

export interface Row {
  id: number;
  [k: string]: unknown;
}

/** Every table the app reads, keyed exactly as Prisma names its models. */
export interface DemoStore {
  account: Row[];
  category: Row[];
  merchant: Row[];
  /** Names merged into a merchant, so the next import lands on it (see merchantRepo.upsertByName). */
  merchantAlias: Row[];
  tag: Row[];
  transaction: Row[];
  rule: Row[];
  budget: Row[];
  goal: Row[];
  asset: Row[];
  assetSnapshot: Row[];
  investmentQuarter: Row[];
  import: Row[];
  setting: Row[];
  savedCalculation: Row[];
  conversation: Row[];
}

const EMPTY = (): DemoStore => ({
  account: [], category: [], merchant: [], merchantAlias: [], tag: [], transaction: [], rule: [],
  budget: [], goal: [], asset: [], assetSnapshot: [], investmentQuarter: [], import: [], setting: [],
  savedCalculation: [], conversation: [],
});

export type TableName = keyof DemoStore;

let store: DemoStore = EMPTY();
let nextId = 0;

export const db = (): DemoStore => store;

/** Autoincrement, shared across tables exactly like the fake db in the tests. */
export const newId = (): number => ++nextId;

export function insert<T extends Record<string, unknown>>(table: TableName, row: T): Row {
  const created = { id: newId(), ...row } as Row;
  store[table].push(created);
  return created;
}

export function find(table: TableName, id: number): Row | undefined {
  return store[table].find((r) => r.id === id);
}

export function remove(table: TableName, id: number): boolean {
  const i = store[table].findIndex((r) => r.id === id);
  if (i < 0) return false;
  store[table].splice(i, 1);
  return true;
}

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

/**
 * The subset of Prisma's surface `loadDemoInto` actually calls. Written out
 * rather than reached for generically, so a change in the generator's calls
 * fails here loudly instead of silently returning undefined.
 */
/**
 * Columns the Prisma schema fills with `@default(now())`. The generator relies
 * on that and never sets them, so an in-memory store has to supply them or
 * every date-formatting call downstream gets `undefined` and throws
 * "Invalid time value" — which is precisely how this was found.
 */
function withDefaults(row: Record<string, unknown>): Record<string, unknown> {
  const out = { ...row };
  if (!("importedAt" in out)) delete out.importedAt;
  return {
    ...out,
    ...(row.importedAt === undefined && "filename" in row ? { importedAt: new Date() } : {}),
    ...(row.createdAt === undefined ? { createdAt: new Date() } : {}),
  };
}

function demoDbAdapter(): DemoDb {
  const model = (name: TableName) => ({
    count: async () => store[name].length,
    findMany: async () => store[name],
    create: async ({ data }: { data: Record<string, unknown> }) => insert(name, withDefaults(data)),
    createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
      for (const row of data) insert(name, withDefaults(row));
      return { count: data.length };
    },
    deleteMany: async () => {
      const count = store[name].length;
      store[name] = [];
      return { count };
    },
    upsert: async ({ where, create, update }: {
      where: { key?: string };
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    }) => {
      const found = store[name].find((r) => r.key === where.key);
      if (found) return Object.assign(found, update);
      // Settings are keyed by `key`, not by id — no autoincrement here.
      const created = { ...create } as Row;
      store[name].push(created);
      return created;
    },
  });

  return {
    account: model("account"),
    category: model("category"),
    merchant: model("merchant"),
    transaction: model("transaction"),
    budget: model("budget"),
    goal: model("goal"),
    asset: model("asset"),
    assetSnapshot: model("assetSnapshot"),
    investmentQuarter: model("investmentQuarter"),
    import: model("import"),
    setting: model("setting"),
  } as unknown as DemoDb;
}

/** Categories and rules, mirroring seedDefaults() — the generator needs them
 *  to exist before it can attach transactions to them. */
function seedCategoriesAndRules(): void {
  for (const c of DEFAULT_CATEGORIES) insert("category", { ...c });
  const byName = new Map(store.category.map((c) => [c.name as string, c.id]));
  for (const [keyword, categoryName] of DEFAULT_RULES) {
    const categoryId = byName.get(categoryName);
    if (categoryId == null) continue;
    insert("rule", {
      keyword,
      categoryId,
      // Longer keywords are more specific, so they win — same rule the real
      // categorizer applies.
      priority: keyword.length,
      source: "default",
    });
  }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

let backend: PersistBackend | null = defaultBackend();
let lastSavedAt: string | null = null;
/** Why the last save failed, if it did — surfaced in the UI rather than lost. */
let saveError: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave: Promise<void> | null = null;
/** Set when another tab saved; the next request reloads before reading. */
let staleFromOtherTab = false;

const SAVE_DELAY_MS = 250;
const channel: BroadcastChannel | null =
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("ikid-store") : null;
const TAB_ID = Math.random().toString(36).slice(2);
// Node (where the tests run) has BroadcastChannel too, and an open one keeps
// the process alive. Browsers have no unref and don't need one.
(channel as unknown as { unref?: () => void } | null)?.unref?.();

/**
 * The stored-shape version and migrations this build uses. Only tests change
 * it, to exercise a version bump without making one.
 */
let schema: SnapshotSchema = CURRENT_SCHEMA;

/**
 * Why this page won't change anything, if it won't. Set when the saved record
 * is from a newer build or can't be read: the page then shows an empty,
 * read-only Ikid and never writes, so the record survives untouched for a
 * reload (or the right build) to pick up.
 */
export interface ReadOnlyState {
  reason: "newer" | "unreadable";
  /** Plain-words explanation, shown in the banner and on any refused change. */
  message: string;
  /** The technical cause, for unreadable — kept out of the main sentence. */
  detail: string | null;
}

let readOnly: ReadOnlyState | null = null;

export const readOnlyState = (): ReadOnlyState | null => readOnly;

/** Swap the storage backend. Tests use this; `null` turns persistence off. */
export function setPersistBackend(b: PersistBackend | null): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  backend = b;
  seeded = null;
  lastSavedAt = null;
  saveError = null;
  readOnly = null;
}

/** Tests only: pretend this build is at another snapshot version. */
export function setSnapshotSchema(s: SnapshotSchema = CURRENT_SCHEMA): void {
  schema = s;
  setPersistBackend(backend);
}

export interface PersistStatus {
  enabled: boolean;
  lastSavedAt: string | null;
  error: string | null;
  lastExportAt: string | null;
  readOnly: ReadOnlyState | null;
}

/**
 * When this browser last produced a backup. A settings row so it's kept with
 * the data; left out of the export file itself (see backup.ts).
 */
export const LAST_EXPORT_KEY = "browserLastExportAt";

export const persistStatus = (): PersistStatus => ({
  enabled: backend != null,
  lastSavedAt,
  error: saveError,
  lastExportAt: (store.setting.find((s) => s.key === LAST_EXPORT_KEY)?.value as string) ?? null,
  readOnly,
});

async function writeNow(): Promise<void> {
  // Read-only means the record on disk is something this page can't use;
  // writing anything would replace it. This is the guarantee, not the router.
  if (!backend || readOnly) return;
  const snapshot: Snapshot<DemoStore> = {
    version: schema.version,
    savedAt: new Date().toISOString(),
    nextId,
    store,
  };
  try {
    await backend.save(snapshot);
    const first = lastSavedAt == null;
    lastSavedAt = snapshot.savedAt;
    saveError = null;
    channel?.postMessage({ type: "saved", from: TAB_ID, savedAt: snapshot.savedAt });
    if (first) void requestDurableStorage();
  } catch (e) {
    // Quota exceeded, storage cleared mid-session, private mode… The session
    // keeps working in memory; the UI says the changes aren't being kept.
    saveError = (e as Error)?.message || "Couldn't save to browser storage.";
  }
}

/**
 * Save soon. Called after every request that can change data; a burst of
 * changes (a bulk edit, a merge) collapses into one write.
 */
export function scheduleSave(): void {
  if (!backend || readOnly) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    pendingSave = writeNow().finally(() => {
      pendingSave = null;
    });
  }, SAVE_DELAY_MS);
}

/** Write any scheduled save immediately — on page hide, and in tests. */
export async function flush(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    pendingSave = writeNow().finally(() => {
      pendingSave = null;
    });
  }
  await pendingSave;
}

const hasUnsavedChanges = (): boolean => saveTimer != null || pendingSave != null;

const NEWER_MESSAGE =
  "This data was saved by a newer version of Ikid. Reload the page to get the update — nothing has been changed.";
const UNREADABLE_MESSAGE =
  "Ikid couldn't read the data saved in this browser, so it hasn't touched it. Reload the page to try again. " +
  "If this keeps happening, open Ikid in the browser where you last used it, or restore a backup there.";

/**
 * What to start from. `absent` and `ok` are safe to use and save over; the
 * other two put the page in read-only mode so the stored record is kept.
 */
async function loadSnapshot(): Promise<
  | { kind: "absent" }
  | { kind: "ok"; snapshot: Snapshot<DemoStore>; migrated: boolean }
  | { kind: "readOnly"; state: ReadOnlyState }
> {
  if (!backend) return { kind: "absent" };
  const result = await readSnapshot(backend, schema);
  switch (result.kind) {
    case "absent":
      return result;
    case "ok":
      return {
        kind: "ok",
        // Tolerate a snapshot missing a table added since it was written.
        snapshot: { ...result.snapshot, store: { ...EMPTY(), ...result.snapshot.store } as DemoStore },
        migrated: result.migratedFrom != null,
      };
    case "newer":
      return { kind: "readOnly", state: { reason: "newer", message: NEWER_MESSAGE, detail: null } };
    case "unreadable":
      return { kind: "readOnly", state: { reason: "unreadable", message: UNREADABLE_MESSAGE, detail: result.error } };
  }
}

if (channel) {
  channel.onmessage = (ev: MessageEvent) => {
    const msg = ev.data as { type?: string; from?: string } | null;
    if (msg?.type === "saved" && msg.from !== TAB_ID) staleFromOtherTab = true;
  };
}

if (typeof window !== "undefined") {
  // The debounce would otherwise lose the last change when a tab is closed
  // within SAVE_DELAY_MS of making it. IndexedDB writes started during
  // pagehide generally complete.
  window.addEventListener("pagehide", () => void flush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flush();
  });
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

let seeded: Promise<void> | null = null;

async function generate(): Promise<void> {
  store = EMPTY();
  nextId = 0;
  seedCategoriesAndRules();
  await loadDemoInto(demoDbAdapter(), { anchor: new Date() });
}

/**
 * Make the store ready. Idempotent and cached: every handler awaits this, so
 * whichever screen loads first pays the cost and the rest are instant.
 *
 * A saved snapshot wins; an older one is migrated and saved back. One this
 * build can't use leaves the page read-only (see `ReadOnlyState`). Only when
 * nothing is saved at all is the world generated and saved straight away, so the second visit opens on the same data as the first
 * rather than on a regeneration anchored to a different day.
 *
 * The generator's anchor is today, deliberately. A demo whose newest
 * transaction is from two years ago looks abandoned, and the bills
 * projections would have nothing to project.
 */
export function ready(): Promise<void> {
  // Another tab saved since we last read. Pick its version up — unless this
  // tab has its own changes still on the way to disk, in which case those
  // are newer and win (last writer wins, at whole-store granularity).
  if (staleFromOtherTab && seeded && !hasUnsavedChanges()) {
    staleFromOtherTab = false;
    seeded = null;
  }
  if (!seeded) {
    seeded = (async () => {
      const loaded = await loadSnapshot();
      readOnly = null;
      if (loaded.kind === "ok") {
        store = loaded.snapshot.store;
        nextId = loaded.snapshot.nextId;
        lastSavedAt = loaded.snapshot.savedAt;
        // Brought forward from an older build: store it in the new shape.
        if (loaded.migrated) scheduleSave();
        return;
      }
      if (loaded.kind === "readOnly") {
        // Show nothing rather than guess at a shape this build doesn't know,
        // and write nothing so the record is there when the page can read it.
        store = EMPTY();
        nextId = 0;
        readOnly = loaded.state;
        return;
      }
      await generate();
      scheduleSave();
    })();
  }
  return seeded;
}

/** Thrown when something tries to change data while the page is read-only. */
export class ReadOnlyError extends Error {}

export function refuseIfReadOnly(): void {
  if (readOnly) throw new ReadOnlyError(readOnly.message);
}

/**
 * Clear everything and keep only the default categories and rules — the same
 * starting point `npm start` gives a fresh install. This is "start with my
 * own data": the generated world is gone, and nothing in the store is marked
 * as demo, so the banner disappears.
 */
export async function startEmpty(): Promise<void> {
  await ready();
  refuseIfReadOnly();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  await pendingSave;
  seeded = (async () => {
    store = EMPTY();
    nextId = 0;
    seedCategoriesAndRules();
  })();
  await seeded;
  await writeNow();
}

/** Throw the world away and rebuild it — what the "Reset demo" button does. */
export async function reset(): Promise<void> {
  await ready();
  refuseIfReadOnly();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  await pendingSave;
  seeded = generate();
  await seeded;
  await writeNow();
}
