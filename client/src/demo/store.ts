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
 * up where the visitor left off. A first visit saves nothing: it holds only
 * the default categories and rules in memory and reports `firstRun`, so the
 * welcome screen can ask what the person wants — sample data, their own, or
 * a backup file — and only that choice is saved (see `ASK_ON_FIRST_VISIT`).
 * Where IndexedDB is unavailable everything stays in memory until reload.
 * The hosted demo build saves nothing at all: it opens on sample data and a
 * reload regenerates it (see `EPHEMERAL`).
 *
 * Saved data this build can't use — written by a newer build, or unreadable —
 * is never replaced. The page opens read-only instead (see `readOnlyState`).
 *
 * Nor is another tab's save. Each save checks that what's stored is what this
 * tab last loaded or wrote; if not, this tab reloads the newer data and says
 * so (see `runChange` and `OtherTabNotice`).
 *
 * With App lock on, what's stored is locked (see persist.ts,
 * `encryptedBackend`). Until it is unlocked the page is `locked`: stored data,
 * so never a first run and never sample data; nothing is shown, every read
 * and change is refused, and nothing is written (see `lockState`, `unlock`,
 * `lockNow`).
 */
import { DEFAULT_CATEGORIES, DEFAULT_RULES } from "@engine/defaults.js";
import { loadDemoInto, type DemoDb } from "@engine/demoData.js";
import { IS_HOSTED_DEMO, STORAGE } from "../lib/build.js";
import { announceLocked } from "../lib/appEvents.js";
import { confirmsErase } from "../lib/lockCopy.js";
import {
  changePhrase, createLock, isLockedEnvelope, phraseProblem, recoveryCodeEndsWith, sealExport, secretOpens, toTaggedJson,
  type LockedEnvelope, type LockedExportFile, type LockKey, type LockSecret,
} from "@engine/lockCore.js";
import {
  CURRENT_SCHEMA, defaultBackend, encryptedBackend, generationOf, readSnapshot,
  type ChangeLockOutcome, type EncryptedBackend, type LockState, type PersistBackend, type Snapshot, type SnapshotSchema,
  type StoredRecord,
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
      // 0, as on the server. The categorizer already prefers the longer
      // keyword among equals; a priority here would rank built-ins above a
      // person's own corrections (priority 5). See rulePriority.ts.
      priority: 0,
      source: "default",
    });
  }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/**
 * The hosted demo keeps nothing, on purpose: it holds sample data in memory
 * and a reload starts it over. It shares an origin with the app, and a demo
 * that kept data would be a second, unmarked place for someone to put their
 * real finances — one that looks like the app but isn't it. The app is where
 * data is kept; the demo points there (see lib/build.ts).
 */
const EPHEMERAL = IS_HOSTED_DEMO;

const wrap = (b: PersistBackend | null): EncryptedBackend | null => (b ? encryptedBackend(b) : null);

let backend: EncryptedBackend | null = wrap(EPHEMERAL ? null : defaultBackend());
let lastSavedAt: string | null = null;
/** Why the last save failed, if it did — surfaced in the UI rather than lost. */
let saveError: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** The scheduled save on its way to disk, including any reload a conflict causes. */
let pendingSave: Promise<void> | null = null;
/**
 * Only the write itself, chained so two writes never overlap. A change waits
 * on this, never on `pendingSave`: a refused save queues its reload behind
 * the change in progress, so waiting on it from inside one would deadlock.
 */
let writing: Promise<WriteResult> | null = null;
/**
 * The generation this tab loaded or last wrote — what a save expects to find
 * stored. `null` while nothing is stored.
 */
let loadedGeneration: number | null = null;
/** Changes made in this tab since its last successful save. */
let unsavedChanges = 0;
/** Set when another tab announced a save this tab hasn't loaded. */
let staleFromOtherTab = false;
/**
 * A change this tab couldn't save when it locked, locked with the key it
 * held then, and the generation it was to replace. Kept so locking never
 * drops a change: it is tried again on the next flush and before unlocking.
 */
let pendingLockedSave: { envelope: LockedEnvelope; expected: number | null } | null = null;

/**
 * A lock made by `prepareLock` and not yet turned on: the key, and the
 * recovery code the person is shown and must confirm (spec §3 J1). Memory
 * only; nothing is written until `confirmLock`.
 */
let preparedLock: { key: LockKey; recoveryCode: string } | null = null;

const SAVE_DELAY_MS = 250;
/** Sent by Lock now to every other tab of this build: lock too. Nothing else is in it. */
export const LOCK_MESSAGE = "lock";
// Named per build: the demo and the app share an origin, and a channel is per
// origin. Nothing to announce in the demo, which never saves.
const channel: BroadcastChannel | null =
  !EPHEMERAL && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(STORAGE.channel) : null;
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

/**
 * Whether a first visit asks before anything is saved. When true, a browser
 * with nothing stored opens holding only the default categories and rules,
 * saves nothing, and reports `firstRun` until the person picks sample data,
 * their own data or a backup file. When false, a first visit generates the
 * sample data straight away (and saves it, where anything is saved) — what
 * the hosted demo wants: it is sample data and nothing else.
 */
const ASK_ON_FIRST_VISIT = !EPHEMERAL;
let askOnFirstVisit = ASK_ON_FIRST_VISIT;

/** Tests only: try the other first-visit behaviour. Takes effect on the next start. */
export function setAskOnFirstVisit(ask: boolean = ASK_ON_FIRST_VISIT): void {
  askOnFirstVisit = ask;
  setPersistBackend(backend?.inner ?? null);
}

/**
 * Nothing is stored and the person hasn't chosen how to start yet. While set,
 * nothing is saved — not even a change — so leaving the welcome screen
 * without choosing leaves this browser exactly as it was.
 */
let firstRun = false;

/** The person chose how to start: from here on, changes are saved. */
export function endFirstRun(): void {
  firstRun = false;
}

export const readOnlyState = (): ReadOnlyState | null => readOnly;

/**
 * Stored data is locked and this page has no key. Nothing is held in memory,
 * nothing is shown and nothing is written. Never set with `firstRun` or
 * `readOnly`.
 */
let locked = false;

/** Whether App lock is off, on and locked, or on and unlocked in this tab. */
export function lockState(): LockState {
  if (locked) return "locked";
  return backend?.lockState() === "unlocked" ? "unlocked" : "off";
}

export const LOCKED_MESSAGE = "Ikid is locked. Unlock it to see or change your data.";

/** Thrown by any read or change while the page is locked. */
export class LockedError extends Error {
  constructor(message: string = LOCKED_MESSAGE) {
    super(message);
  }
}

/**
 * Set when this tab dropped what it held for newer data another tab saved.
 * `lostChange` says whether a change made here went with it — which happens
 * only when both tabs changed something at the same moment.
 */
export interface OtherTabNotice {
  at: string;
  lostChange: boolean;
  message: string;
}

let otherTab: OtherTabNotice | null = null;

const OTHER_TAB_MESSAGE =
  "Ikid is open in another tab, and changes were made there. This tab now shows the latest data.";
const OTHER_TAB_LOST_MESSAGE =
  "Ikid is open in another tab, and changes were saved there at the same moment as your last change here. " +
  "This tab now shows the latest data, but your last change in this tab couldn't be kept — please make it again.";
/** A change here was lost to another tab while this one locked (or was locked from there). */
const LOCKED_LOST_MESSAGE =
  "Your last change in this tab couldn't be kept: Ikid was changed in another tab before it was saved. " +
  "Unlock Ikid and make it again.";
const CONFLICT_REFUSED_MESSAGE =
  "Nothing was changed: Ikid is open in another tab, which saved changes just now. " +
  "This tab now shows the latest data — try again.";

/**
 * Swap the storage backend. Tests use this; `null` turns persistence off.
 * Like a fresh page, it holds no App lock key.
 */
export function setPersistBackend(b: PersistBackend | null): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  writing = null;
  backend = wrap(b);
  locked = false;
  seeded = null;
  lastSavedAt = null;
  saveError = null;
  readOnly = null;
  firstRun = false;
  loadedGeneration = null;
  unsavedChanges = 0;
  staleFromOtherTab = false;
  otherTab = null;
  pendingLockedSave = null;
  preparedLock = null;
}

/** Tests only: pretend this build is at another snapshot version. */
export function setSnapshotSchema(s: SnapshotSchema = CURRENT_SCHEMA): void {
  schema = s;
  setPersistBackend(backend?.inner ?? null);
}

/** Tests only: what an announcement from another tab's save would do. */
export function noteOtherTabSaved(): void {
  staleFromOtherTab = true;
}

export interface PersistStatus {
  enabled: boolean;
  /** The hosted demo: nothing is kept, by design rather than for want of storage. */
  ephemeral: boolean;
  lastSavedAt: string | null;
  error: string | null;
  lastExportAt: string | null;
  readOnly: ReadOnlyState | null;
  otherTab: OtherTabNotice | null;
  /** Nothing stored and no choice made yet: show the welcome screen. */
  firstRun: boolean;
  /** Transactions added since the last backup file, or all of them if there's none. */
  newSinceBackup: number;
  /** App lock: off, locked (nothing loaded), or unlocked in this tab. */
  lock: LockState;
}

/**
 * When this browser last produced a backup. A settings row so it's kept with
 * the data; left out of the export file itself (see backup.ts).
 */
export const LAST_EXPORT_KEY = "browserLastExportAt";

/**
 * How many transactions a backup made at `lastExportAt` doesn't hold: those
 * created after it, or every one if there has never been a backup. Derived
 * from each row's `createdAt`, so nothing new is stored. A row with no usable
 * `createdAt` (from an older build) counts as new only when there's no backup.
 */
export function countNewSinceBackup(rows: readonly Row[], lastExportAt: string | null): number {
  if (lastExportAt == null) return rows.length;
  const since = Date.parse(lastExportAt);
  if (Number.isNaN(since)) return rows.length;
  let n = 0;
  for (const r of rows) {
    const c = r.createdAt;
    const t = c instanceof Date ? c.getTime() : typeof c === "string" ? Date.parse(c) : NaN;
    if (!Number.isNaN(t) && t > since) n++;
  }
  return n;
}

export const persistStatus = (): PersistStatus => {
  const lastExportAt = (store.setting.find((s) => s.key === LAST_EXPORT_KEY)?.value as string) ?? null;
  return {
    enabled: backend != null,
    ephemeral: EPHEMERAL,
    lastSavedAt,
    error: saveError,
    lastExportAt,
    readOnly,
    otherTab,
    firstRun,
    newSinceBackup: countNewSinceBackup(store.transaction, lastExportAt),
    lock: lockState(),
  };
};

type WriteResult = "saved" | "conflict" | "failed" | "skipped";

/** What this tab holds, as the snapshot that would replace the stored one. */
function currentSnapshot(): Snapshot<DemoStore> {
  return {
    version: schema.version,
    savedAt: new Date().toISOString(),
    nextId,
    generation: (loadedGeneration ?? 0) + 1,
    store,
  };
}

async function writeOnce(): Promise<WriteResult> {
  // Read-only means the record on disk is something this page can't use;
  // writing anything would replace it. This is the guarantee, not the router.
  // Before the first choice nothing is saved, by design (see `firstRun`).
  // Locked, nothing is held to save; the backend would refuse anyway.
  if (!backend || readOnly || firstRun || locked) return "skipped";
  const carrying = unsavedChanges;
  const snapshot = currentSnapshot();
  try {
    // Written only if what's stored is still what this tab loaded or last
    // wrote. If another tab saved in between, writing would erase its
    // changes, so nothing is written and the caller reloads instead.
    const outcome = await backend.save(snapshot, loadedGeneration);
    if (!outcome.ok) return "conflict";
    loadedGeneration = snapshot.generation!;
    unsavedChanges -= carrying;
    lastSavedAt = snapshot.savedAt;
    saveError = null;
    channel?.postMessage({ type: "saved", from: TAB_ID, generation: snapshot.generation });
    // No request to keep the data here: that is asked only from "Save a
    // backup file", a click (see lib/durableStorage.ts).
    return "saved";
  } catch (e) {
    // Quota exceeded, storage cleared mid-session, private mode… The session
    // keeps working in memory; the UI says the changes aren't being kept.
    saveError = (e as Error)?.message || "Couldn't save to browser storage.";
    return "failed";
  }
}

/** Write the store now, after any write already under way. */
function writeNow(): Promise<WriteResult> {
  const before = writing;
  const write = (async () => {
    if (before) await before;
    return writeOnce();
  })();
  writing = write;
  void write.finally(() => {
    if (writing === write) writing = null;
  });
  return write;
}

/** A save, plus the reload that follows if another tab had saved first. */
function startSave(): Promise<void> {
  const save = (async () => {
    if ((await writeNow()) === "conflict") await serially(syncWithStorage);
  })();
  pendingSave = save;
  void save.finally(() => {
    if (pendingSave === save) pendingSave = null;
  });
  return save;
}

/**
 * Save soon. Called after every request that can change data; a burst of
 * changes (a bulk edit, a merge) collapses into one write.
 */
export function scheduleSave(): void {
  if (!backend || readOnly || firstRun || locked) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void startSave();
  }, SAVE_DELAY_MS);
}

/**
 * Write any scheduled save immediately — on page hide, and in tests. Not for
 * use from inside a change (see `writing`).
 */
export async function flush(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    void startSave();
  }
  await pendingSave;
  // Locked with a change it couldn't save: try that again too.
  if (pendingLockedSave) await serially(retryLockedSave);
}

// ---------------------------------------------------------------------------
// Other tabs
// ---------------------------------------------------------------------------

/**
 * Changes run one at a time, and so does replacing the store with another
 * tab's newer save — so a reload can never land halfway through a change.
 */
let queue: Promise<unknown> = Promise.resolve();
function serially<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/**
 * If another tab has saved since this one loaded or last wrote, load that.
 * Runs inside `serially`.
 *
 * The check reads only the stored generation, so it is cheap enough to make
 * before every change — which is what catches a stale tab where there's no
 * BroadcastChannel to announce other tabs' saves (Safari before 15.4).
 */
async function syncWithStorage(): Promise<void> {
  staleFromOtherTab = false;
  // Locked: nothing is held to go stale; unlocking reads what's stored then.
  if (!backend || readOnly || locked) return;
  // A write under way settles first: it either moves this tab's generation
  // on, or finds the conflict this would.
  if (writing) await writing;
  let stored: number | null;
  try {
    stored = await backend.generation();
  } catch {
    // Can't tell. The save's own check still keeps another tab's data safe.
    return;
  }
  if (stored !== loadedGeneration) await reloadFromStorage();
}

/** Replace what this tab holds with what's stored, and say so. */
async function reloadFromStorage(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const lostChange = unsavedChanges > 0;
  unsavedChanges = 0;
  const loaded = await loadSnapshot();
  if (loaded.kind === "absent") {
    // Cleared from under this tab: there's nothing newer to show, so keep
    // what this tab has and save it.
    loadedGeneration = null;
    scheduleSave();
    return;
  }
  applyLoaded(loaded);
  if (!locked) {
    otherTab = {
      at: new Date().toISOString(),
      lostChange,
      message: lostChange ? OTHER_TAB_LOST_MESSAGE : OTHER_TAB_MESSAGE,
    };
  } else if (lostChange) {
    // Locked afresh in another tab (a new key) as a change here waited to be
    // saved. Nothing else here changed, but that did: the lock screen says so.
    otherTab = { at: new Date().toISOString(), lostChange: true, message: LOCKED_LOST_MESSAGE };
  }
  // Lets the banner (and anything else listening) fetch the new state.
  if (typeof window !== "undefined") window.dispatchEvent(new Event("ikid:data-changed"));
}

/**
 * Run one request that can change data: first catch up with any other tab's
 * save, then change, then schedule the save. One at a time.
 */
export function runChange<T>(change: () => T | Promise<T>): Promise<T> {
  return serially(async () => {
    await syncWithStorage();
    // The data just loaded may be from a newer build: then nothing changes.
    refuseIfReadOnly();
    try {
      return await change();
    } finally {
      // Counted and saved even if the change threw: it may have changed the
      // store before throwing, and the store should be saved as it is.
      unsavedChanges++;
      scheduleSave();
    }
  });
}

/** Before a read: pick up another tab's save if one was announced. */
export async function catchUpWithOtherTabs(): Promise<void> {
  if (staleFromOtherTab) await serially(syncWithStorage);
}

/** Thrown when a whole-store replacement lost the race with another tab. */
export class OtherTabConflictError extends Error {}

if (channel) {
  channel.onmessage = (ev: MessageEvent) => {
    const msg = ev.data as { type?: string; from?: string; generation?: unknown } | null;
    if (msg?.from === TAB_ID) return;
    if (msg?.type === "saved" && msg.generation !== loadedGeneration) {
      staleFromOtherTab = true;
    }
    // Lock now in another tab locks this one too (spec §3 J8). The message
    // carries no secret, only that it happened; each tab saves its own last
    // change first, exactly as its own Lock now would, and says nothing back.
    if (msg?.type === LOCK_MESSAGE && lockState() === "unlocked") void lockNow({ thisTabOnly: true });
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
// Loading
// ---------------------------------------------------------------------------

const NEWER_MESSAGE =
  "This data was saved by a newer version of Ikid. Reload the page to get the update — nothing has been changed.";
/**
 * The §4 wording: the key opened, so the secret was right; the data inside
 * isn't. Either secret may have opened it, so it names both.
 */
const DAMAGED_MESSAGE =
  "Your unlock phrase or recovery code is right, but the saved data is damaged. Ikid hasn't changed it. " +
  "Restore a backup file, or try again after reloading.";
const UNREADABLE_MESSAGE =
  "Ikid couldn't read the data saved in this browser, so it hasn't touched it. Reload the page to try again. " +
  "If this keeps happening, open Ikid in the browser where you last used it, or restore a backup there.";

type Loaded =
  | { kind: "absent" }
  | { kind: "ok"; snapshot: Snapshot<DemoStore>; migrated: boolean }
  | { kind: "readOnly"; state: ReadOnlyState }
  | { kind: "locked" };

/**
 * What to start from. `absent` and `ok` are safe to use and save over; the
 * other two put the page in read-only mode so the stored record is kept.
 */
async function loadSnapshot(): Promise<Loaded> {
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
      return {
        kind: "readOnly",
        state: { reason: "unreadable", message: result.lockDamaged ? DAMAGED_MESSAGE : UNREADABLE_MESSAGE, detail: result.error },
      };
    case "locked":
      return result;
  }
}

/** Make a loaded snapshot (or a read-only verdict) what this tab holds. */
function applyLoaded(loaded: Exclude<Loaded, { kind: "absent" }>): void {
  readOnly = null;
  // Something is stored — this one's, or another tab's choice — so this is
  // no longer a first visit.
  firstRun = false;
  locked = false;
  if (loaded.kind === "locked") {
    holdNothingLocked();
    return;
  }
  if (loaded.kind === "ok") {
    store = loaded.snapshot.store;
    nextId = loaded.snapshot.nextId;
    lastSavedAt = loaded.snapshot.savedAt;
    loadedGeneration = loaded.snapshot.generation ?? 0;
    // Brought forward from an older build: store it in the new shape.
    if (loaded.migrated) scheduleSave();
    return;
  }
  // Show nothing rather than guess at a shape this build doesn't know, and
  // write nothing so the record is there when the page can read it.
  store = EMPTY();
  nextId = 0;
  readOnly = loaded.state;
}

/**
 * Locked: drop the key and everything held in memory. Called only once any
 * change has been saved (see `lockNow`) or when what's stored is locked.
 */
function holdNothingLocked(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  backend?.lock();
  locked = true;
  readOnly = null;
  firstRun = false;
  store = EMPTY();
  nextId = 0;
  unsavedChanges = 0;
  lastSavedAt = null;
  saveError = null;
  otherTab = null;
  // The screens drop what they fetched and the lock screen takes over.
  announceLocked();
}

// ---------------------------------------------------------------------------
// App lock
// ---------------------------------------------------------------------------

export type UnlockResult =
  | { ok: true }
  /** The phrase or code didn't open it: say so, keep the field. */
  | { ok: false; reason: "wrongSecret" }
  /** The secret was right but the data is damaged, or it's from a newer build: now read-only. */
  | { ok: false; reason: "damaged" | "newer" }
  /**
   * What's stored changed in another tab — the lock turned off, the data
   * cleared or replaced — and the page now holds that instead: see
   * `lockState()` and the status. No secret was judged.
   */
  | { ok: false; reason: "changed" }
  /** Nothing to unlock: the page isn't locked. */
  | { ok: false; reason: "notLocked" };

const announceDataChanged = (): void => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("ikid:data-changed"));
};

/** Hold whatever is stored now, as a fresh page would. Inside `serially`. */
async function holdWhatsStored(): Promise<void> {
  const loaded = await loadSnapshot();
  if (loaded.kind === "absent") {
    locked = false;
    await startFirstVisit();
  } else {
    applyLoaded(loaded);
  }
  announceDataChanged();
}

/**
 * Unlock with the phrase or the recovery code. On success the stored
 * snapshot loads exactly as an unlocked one would — migrated forward if it
 * is older — and from then on every save is locked with the same key.
 */
export async function unlock(secret: LockSecret): Promise<UnlockResult> {
  await ready();
  return serially(async () => {
    if (!locked || !backend) return { ok: false, reason: "notLocked" } as const;
    // A change kept from locking goes to storage first, if it can.
    await retryLockedSave();
    const out = await backend.unlock(secret);
    if (!out.ok && out.reason === "changed") {
      await holdWhatsStored();
      return { ok: false, reason: "changed" } as const;
    }
    if (!out.ok && out.reason === "wrongSecret") return { ok: false, reason: "wrongSecret" } as const;
    if (!out.ok) {
      applyLoaded({
        kind: "readOnly",
        state: out.reason === "newer"
          ? { reason: "newer", message: NEWER_MESSAGE, detail: null }
          : { reason: "unreadable", message: DAMAGED_MESSAGE, detail: out.error },
      });
      return { ok: false, reason: out.reason } as const;
    }
    await holdWhatsStored();
    // Another tab may have written between the unlock and this read.
    if (readOnly) return { ok: false, reason: readOnly.reason === "newer" ? "newer" : "damaged" } as const;
    if (lockState() !== "unlocked") return { ok: false, reason: "changed" } as const;
    await adoptLockedSave();
    return { ok: true } as const;
  });
}

/**
 * Try again to save the change kept when this tab locked. Inside `serially`.
 * Written only over the record it was made from; if another tab saved
 * since, the change is gone and the lock screen says so.
 */
async function retryLockedSave(): Promise<void> {
  const kept = pendingLockedSave;
  if (!kept || !backend) return;
  try {
    const out = await backend.save(kept.envelope, kept.expected);
    pendingLockedSave = null;
    if (out.ok) {
      saveError = null;
      channel?.postMessage({ type: "saved", from: TAB_ID, generation: kept.envelope.generation });
    } else {
      otherTab = { at: new Date().toISOString(), lostChange: true, message: LOCKED_LOST_MESSAGE };
    }
  } catch (e) {
    // Still can't save: keep it, locked, for the next try.
    saveError = (e as Error)?.message || "Couldn't save to browser storage.";
  }
}

/**
 * Just unlocked, with a kept change that still couldn't be saved: if what's
 * stored is still the record it was made from, hold the change again (and
 * save it as usual); otherwise it's lost to another tab's save, and said so.
 */
async function adoptLockedSave(): Promise<void> {
  const kept = pendingLockedSave;
  if (!kept || !backend) return;
  pendingLockedSave = null;
  const snap = loadedGeneration === kept.expected ? await backend.openHeld(kept.envelope) : null;
  if (!snap || !snap.store || typeof snap.store !== "object") {
    otherTab = { at: new Date().toISOString(), lostChange: true, message: LOCKED_LOST_MESSAGE };
    return;
  }
  store = { ...EMPTY(), ...(snap.store as DemoStore) };
  nextId = snap.nextId;
  unsavedChanges = 1;
  scheduleSave();
  announceDataChanged();
}

export type LockNowResult =
  /** Locked. `pendingSave`: the last change couldn't be saved yet; it is kept locked and tried again. */
  | { ok: true; pendingSave?: true }
  /** The last change couldn't even be locked in memory (see `error`); still unlocked. */
  | { ok: false; reason: "unsaved"; error: string | null }
  /** App lock is off, or this page is already locked. */
  | { ok: false; reason: "off" | "alreadyLocked" };

/**
 * Lock this tab: save any change waiting to be saved — locked, with the key
 * still held — then drop the key and everything in memory. If that save
 * failed, the change is locked with the key before it is dropped and kept,
 * to be saved on the next flush or unlock: locking never drops a change, so
 * auto-lock can call this as it is.
 *
 * Then every other tab is told to lock too (`LOCK_MESSAGE`), unless
 * `thisTabOnly`: what auto-lock asks for, since one tab sitting idle says
 * nothing about a tab someone is using.
 */
export async function lockNow(opts: { thisTabOnly?: boolean } = {}): Promise<LockNowResult> {
  await ready();
  // Outside `serially`: a refused save queues its reload there.
  await flush();
  return serially(async () => {
    if (locked) return { ok: false, reason: "alreadyLocked" } as const;
    // A change that finished while the flush was running.
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      if ((await writeNow()) === "conflict") await syncWithStorage();
    }
    if (writing) await writing;
    if (lockState() !== "unlocked") return { ok: false, reason: locked ? "alreadyLocked" : "off" } as const;
    let kept: typeof pendingLockedSave = null;
    if (unsavedChanges > 0) {
      try {
        kept = { envelope: await backend!.sealHeld(currentSnapshot()), expected: loadedGeneration };
      } catch (e) {
        // Can't happen for a store that saves; if it does, keeping the data
        // beats locking.
        return { ok: false, reason: "unsaved", error: (e as Error)?.message ?? saveError } as const;
      }
    }
    const error = saveError;
    holdNothingLocked();
    if (kept) {
      pendingLockedSave = kept;
      saveError = error;
    }
    if (!opts.thisTabOnly) channel?.postMessage({ type: LOCK_MESSAGE, from: TAB_ID });
    announceDataChanged();
    return kept ? ({ ok: true, pendingSave: true } as const) : ({ ok: true } as const);
  });
}

// ---------------------------------------------------------------------------
// Turning App lock on and off, and changing the phrase
// ---------------------------------------------------------------------------

/** Why the lock can't be turned on (or changed) from this page right now. */
export type LockUnavailable =
  /** Nothing is kept here (no browser storage, or the hosted demo). */
  | "noStorage"
  /** Saved data this page can't use: nothing is written. */
  | "readOnly"
  /** Nothing stored yet: the lock is offered once there is data. */
  | "firstRun"
  /** This page is locked. */
  | "locked";

export type PrepareLockResult =
  | { ok: true; recoveryCode: string }
  | { ok: false; reason: "phrase"; message: string }
  | { ok: false; reason: LockUnavailable | "alreadyOn" };

export type ChangeLockResult =
  | { ok: true }
  /** Another tab saved first; this tab now shows its data. Nothing was changed: try again. */
  | { ok: false; reason: "otherTab" }
  /**
   * Writing or checking failed; what was stored before is stored again. If
   * even that couldn't be checked, the page holds what's stored only once it
   * checks out, and is read-only (damaged) if it doesn't.
   */
  | { ok: false; reason: "failed"; error: string };

export type ConfirmLockResult =
  | ChangeLockResult
  /** No lock prepared (or it was cancelled, or this page reloaded). */
  | { ok: false; reason: "notPrepared" }
  /** Not the end of the code shown: §4 "That's not the end of your code." */
  | { ok: false; reason: "codeMismatch" }
  | { ok: false; reason: LockUnavailable | "alreadyOn" };

export type DisableLockResult =
  | ChangeLockResult
  | { ok: false; reason: "wrongSecret" | "notOn" | "readOnly" };

export type ChangePhraseResult =
  | DisableLockResult
  | { ok: false; reason: "phrase"; message: string };

function lockUnavailable(): LockUnavailable | null {
  if (!backend) return "noStorage";
  if (locked) return "locked";
  if (readOnly) return "readOnly";
  if (firstRun) return "firstRun";
  return null;
}

/**
 * Step one of turning the lock on: make the key and the recovery code, and
 * hold them in memory. Nothing is written — the lock turns on only once the
 * person has saved the code and typed its end back (`confirmLock`). Calling
 * it again replaces the prepared lock (and its code).
 */
export async function prepareLock(phrase: string): Promise<PrepareLockResult> {
  await ready();
  const unavailable = lockUnavailable();
  if (unavailable) return { ok: false, reason: unavailable };
  if (lockState() === "unlocked") return { ok: false, reason: "alreadyOn" };
  const problem = phraseProblem(phrase);
  if (problem) return { ok: false, reason: "phrase", message: problem };
  const { key, recoveryCode } = await createLock(phrase);
  preparedLock = { key, recoveryCode };
  return { ok: true, recoveryCode };
}

/** "Not now": forget the prepared lock and its code. */
export function cancelPreparedLock(): void {
  preparedLock = null;
}

/**
 * Write what this tab holds in another lock form (see `ChangeLockOutcome`),
 * after catching up with any other tab. Inside `serially`, with no save
 * waiting: the change writes the whole store, unsaved changes included.
 */
async function changeLockForm(
  run: (snapshot: Snapshot<DemoStore>, expected: number | null) => Promise<ChangeLockOutcome>,
): Promise<ChangeLockResult> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (writing) await writing;
  const carrying = unsavedChanges;
  const snapshot = currentSnapshot();
  const out = await run(snapshot, loadedGeneration);
  if (!out.ok && out.reason === "conflict") {
    // Another tab saved first: nothing was written; show its data.
    await reloadFromStorage();
    return { ok: false, reason: "otherTab" };
  }
  if (!out.ok && out.generation == null) return holdCheckedAfterFailure(out.error, snapshot, carrying);
  // Where this tab's data is stored now: the new form, or the old one written back.
  const at = out.generation;
  if (at != null && at !== loadedGeneration) {
    loadedGeneration = at;
    unsavedChanges -= carrying;
    lastSavedAt = snapshot.savedAt;
    channel?.postMessage({ type: "saved", from: TAB_ID, generation: at });
  }
  if (at != null && unsavedChanges > 0) scheduleSave();
  announceDataChanged();
  if (!out.ok) return { ok: false, reason: "failed", error: out.error };
  saveError = null;
  return { ok: true };
}

/**
 * A change of lock that failed, and neither landed nor was undone as far as
 * the backend could tell: the new form may be stored, intact or not. Read
 * what's stored now, checked by the backend (see `encryptedBackend`), before
 * anything else happens — never carry on over it unseen, nor save over it.
 *
 *  - The new form, intact (it can only be taken at the generation after
 *    the one this tab had): the change happened after all.
 *  - The old form put back, or another tab's record: held, and the change
 *    failed.
 *  - Anything that doesn't check out: read-only, with the damaged wording
 *    and "Restore a backup file"; the record is left as it is.
 *  - Nothing stored: nothing to write over. What this tab holds is saved.
 */
async function holdCheckedAfterFailure(
  error: string, snapshot: Snapshot<DemoStore>, carrying: number,
): Promise<ChangeLockResult> {
  const loaded = await loadSnapshot();
  if (loaded.kind === "absent") {
    loadedGeneration = null;
    unsavedChanges = Math.max(unsavedChanges, 1);
    scheduleSave();
    announceDataChanged();
    return { ok: false, reason: "failed", error };
  }
  // `snapshot` carries the generation the new form was written at.
  const landed = loaded.kind === "ok" && loaded.snapshot.generation === snapshot.generation;
  unsavedChanges = landed ? Math.max(0, unsavedChanges - carrying) : 0;
  applyLoaded(loaded);
  announceDataChanged();
  if (!landed) return { ok: false, reason: "failed", error };
  if (unsavedChanges > 0) scheduleSave();
  channel?.postMessage({ type: "saved", from: TAB_ID, generation: loadedGeneration });
  saveError = null;
  return { ok: true };
}

/**
 * Step two: the person typed the last four characters of the code (and, in
 * the UI, ticked that it's saved elsewhere). Locks what this tab holds —
 * sealed and checked in memory, written through the compare-and-set, read
 * back and checked — or, if any step fails, leaves it as it was. If another
 * tab saved first, nothing is written, this tab shows that data, and the
 * same prepared lock (and code) can be confirmed again.
 */
export async function confirmLock(lastFour: string): Promise<ConfirmLockResult> {
  await ready();
  // Outside `serially`: a refused save queues its reload there.
  await flush();
  return serially(async (): Promise<ConfirmLockResult> => {
    const prepared = preparedLock;
    if (!prepared) return { ok: false, reason: "notPrepared" };
    if (!recoveryCodeEndsWith(prepared.recoveryCode, lastFour)) return { ok: false, reason: "codeMismatch" };
    await syncWithStorage();
    const unavailable = lockUnavailable();
    if (unavailable || lockState() === "unlocked") {
      // Locked, or turned on, from another tab meanwhile: this prepared lock is moot.
      if (locked || lockState() === "unlocked") preparedLock = null;
      return { ok: false, reason: unavailable ?? "alreadyOn" };
    }
    const out = await changeLockForm((snap, expected) => backend!.turnOn(prepared.key, snap, expected));
    if (out.ok) preparedLock = null;
    return out;
  });
}

/** Checks shared by turning the lock off and changing the phrase. Inside `serially`. */
async function whileUnlocked(): Promise<{ ok: false; reason: "notOn" | "readOnly" } | null> {
  await syncWithStorage();
  if (readOnly) return { ok: false, reason: "readOnly" };
  if (lockState() !== "unlocked") return { ok: false, reason: "notOn" };
  return null;
}

/**
 * Turn App lock off: asks for the phrase (or the recovery code). Writes the
 * data unlocked again through the same verified migration, or leaves it
 * locked if anything fails. Locked backups saved earlier stay locked.
 */
export async function disableLock(secret: LockSecret): Promise<DisableLockResult> {
  await ready();
  await flush();
  return serially(async (): Promise<DisableLockResult> => {
    const refused = await whileUnlocked();
    if (refused) return refused;
    if (!(await secretOpens(backend!.heldKey()!, secret))) return { ok: false, reason: "wrongSecret" };
    return changeLockForm((snap, expected) => backend!.turnOff(snap, expected));
  });
}

/**
 * A new unlock phrase, given the current phrase (or the recovery code). Only
 * the phrase slot changes, so the recovery code keeps working and locked
 * backups saved earlier open with the old phrase or the code. The data is
 * sealed again with the new slots, through the verified migration.
 */
export async function changeLockPhrase(currentSecret: LockSecret, newPhrase: string): Promise<ChangePhraseResult> {
  const problem = phraseProblem(newPhrase);
  if (problem) return { ok: false, reason: "phrase", message: problem };
  await ready();
  await flush();
  return serially(async (): Promise<ChangePhraseResult> => {
    const refused = await whileUnlocked();
    if (refused) return refused;
    const next = await changePhrase(backend!.heldKey()!, currentSecret, newPhrase);
    if (!next) return { ok: false, reason: "wrongSecret" };
    return changeLockForm((snap, expected) => backend!.rekey(next, snap, expected));
  });
}

// ---------------------------------------------------------------------------
// Locked backups (phase3-spec §3 J9, J10)
// ---------------------------------------------------------------------------

/**
 * The backup file to hand out for `doc`: locked with the key held while the
 * lock is on, the export itself while it's off. Every "Save a backup file"
 * goes through the export route, so Settings, "Keep it safe" and the
 * reminder strip all get a locked file. The key held carries the slots of
 * the last record it opened (see `openWithKey`), so the file opens with
 * today's phrase and with the recovery code.
 */
export async function backupFileFor<T>(doc: T): Promise<T | LockedExportFile> {
  const key = lockState() === "unlocked" ? backend?.heldKey() : null;
  return key ? sealExport(key, doc) : doc;
}

export type RestoreWithLockResult =
  /** Saved. `adopted`: the lock was off here, and is now on with the file's phrase and code. */
  | { ok: true; adopted: boolean }
  /** Another tab saved first: nothing was restored; the page holds what's stored now. */
  | { ok: false; reason: "otherTab" }
  /** Saving failed: nothing was restored; what was stored before still is. */
  | { ok: false; reason: "failed"; error: string };

/**
 * Restore an opened locked backup file (`fill` writes its document into the
 * store) and save it — locked. Where the lock is off, the page takes on the
 * file's lock first (`adopt`), so the first save of the restored data is
 * already sealed with the file's key: Ikid is locked with the same phrase
 * and recovery code as the backup (spec §3 J9: Safari and an iPhone's Home
 * Screen app keep separate data). Where the lock is already on, this
 * device's lock stays as it is: its phrase keeps working.
 *
 * Saved straight away, through the compare-and-set. If that fails, nothing
 * of the file is kept, and the page goes back to what's stored — never a
 * plaintext save of what was in a locked file.
 *
 * Throws `LockedError` / `ReadOnlyError` like any change (a locked page
 * restores through `replaceLockedData`).
 */
export async function saveRestoredWithLock(key: LockKey, fill: () => void): Promise<RestoreWithLockResult> {
  await ready();
  await flush();
  return serially(async (): Promise<RestoreWithLockResult> => {
    await syncWithStorage();
    refuseIfReadOnly();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (writing) await writing;
    try {
      fill();
    } catch (e) {
      // Half a restore is never kept: back to what's stored.
      await holdWhatsStored();
      throw e;
    }
    // Restoring a backup is one of the ways to start.
    firstRun = false;
    unsavedChanges++;
    if (!backend) {
      // Nothing is kept here (a private window): nothing to lock either.
      announceDataChanged();
      return { ok: true, adopted: false };
    }
    const adopted = backend.lockState() === "off";
    if (adopted) backend.adopt(key);
    const written = await writeNow();
    if (written === "saved") {
      announceDataChanged();
      return { ok: true, adopted };
    }
    const error = saveError ?? "Couldn't save to browser storage.";
    if (adopted) backend.forget();
    unsavedChanges = 0;
    await holdWhatsStored();
    return written === "conflict" ? { ok: false, reason: "otherTab" } : { ok: false, reason: "failed", error };
  });
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

/** Nothing stored: hold the defaults and ask (or generate, where nothing asks). */
async function startFirstVisit(): Promise<void> {
  readOnly = null;
  loadedGeneration = null;
  if (askOnFirstVisit) {
    store = EMPTY();
    nextId = 0;
    seedCategoriesAndRules();
    firstRun = true;
    return;
  }
  await generate();
  scheduleSave();
}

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
 * build can't use leaves the page read-only (see `ReadOnlyState`). When
 * nothing is saved at all, the page holds the default categories and rules,
 * saves nothing and reports `firstRun` (see `ASK_ON_FIRST_VISIT`). With that
 * switch off, the world is generated and saved straight away instead, so the
 * second visit opens on the same data as the first rather than on a
 * regeneration anchored to a different day.
 *
 * The generator's anchor is today, deliberately. A demo whose newest
 * transaction is from two years ago looks abandoned, and the bills
 * projections would have nothing to project.
 *
 * Another tab's later saves are picked up by `runChange` and
 * `catchUpWithOtherTabs`, not here.
 */
export function ready(): Promise<void> {
  if (!seeded) {
    seeded = (async () => {
      const loaded = await loadSnapshot();
      if (loaded.kind !== "absent") {
        applyLoaded(loaded);
        return;
      }
      await startFirstVisit();
    })();
  }
  return seeded;
}

/** Thrown when something tries to change data while the page is read-only. */
export class ReadOnlyError extends Error {}

export function refuseIfReadOnly(): void {
  if (locked) throw new LockedError();
  if (readOnly) throw new ReadOnlyError(readOnly.message);
}

/**
 * Save a store this tab has just replaced wholesale. If another tab saved
 * first, the replacement is dropped for that tab's data and the caller told —
 * a reset or a fresh start is never written over changes this tab never saw.
 */
async function commitReplacement(): Promise<void> {
  if ((await writeNow()) !== "conflict") return;
  await reloadFromStorage();
  throw new OtherTabConflictError(CONFLICT_REFUSED_MESSAGE);
}

/**
 * Save a store just replaced from a backup file now, rather than after the
 * usual short delay: the page reloads straight after a restore, and a
 * delayed save could be lost with it. Refused, like a reset, if another tab
 * saved first. Call only from inside a change.
 */
export async function saveReplacementNow(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const written = await writeNow();
  if (written === "conflict") {
    await reloadFromStorage();
    throw new OtherTabConflictError(CONFLICT_REFUSED_MESSAGE);
  }
  if (written === "failed") {
    // The page reloads straight after a restore: without this it would come
    // back on the old data while having said "Restored". Go back to what is
    // stored, and say so.
    const why = saveError;
    await reloadFromStorage();
    throw new ReplacementNotSavedError(
      `${REPLACEMENT_NOT_SAVED_MESSAGE}${why ? ` (${why})` : ""}`,
    );
  }
}

/** A restore this browser couldn't save. Nothing was replaced. */
export const REPLACEMENT_NOT_SAVED_MESSAGE =
  "Ikid couldn't save the restored data in this browser, so nothing was replaced. Your data is as it was. Free up some space on this device and try again.";
export class ReplacementNotSavedError extends Error {}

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
  await writing;
  seeded = (async () => fillEmpty())();
  await seeded;
  // Cleared even with no storage (a private window), or the welcome screen
  // would come back forever.
  firstRun = false;
  await commitReplacement();
}

/** The default categories and rules and nothing else: an empty Ikid of one's own. */
function fillEmpty(): void {
  store = EMPTY();
  nextId = 0;
  seedCategoriesAndRules();
}

// ---------------------------------------------------------------------------
// Forgot the phrase and the code (phase3-spec §3 J5)
// ---------------------------------------------------------------------------

export type ReplaceLockedResult =
  | { ok: true }
  /** "Start over" without `erase` typed: nothing done. */
  | { ok: false; reason: "notConfirmed" }
  /** The page isn't locked (unlocked, off, or read-only): use the usual ways. */
  | { ok: false; reason: "notLocked" }
  /** What's stored changed in another tab first: nothing replaced; the page shows what's there now. */
  | { ok: false; reason: "otherTab" }
  /** Keeping the old record aside, or saving the new data, failed: the locked data is still in place. */
  | { ok: false; reason: "failed"; error: string };

/**
 * Replace locked data this page can't open — "Start over" or a restore from
 * a backup file — keeping the locked record aside first.
 *
 *  1. Any change kept from locking is saved first, so what's kept aside is
 *     the latest.
 *  2. The locked record, exactly as stored, goes in front of the copies kept
 *     aside (the last three are kept; see `KEPT_ASIDE_COPIES`),
 *     and is read back and compared. If that fails, nothing else happens.
 *  3. The page lets go of the lock (`forget`): no key, nothing locked held.
 *     `fill` builds the new store in memory.
 *     With `adoptKey` (a locked backup file's, opened with its phrase or
 *     code), the page takes on that lock, so the new data is saved locked.
 *  4. It is saved through the compare-and-set over the locked record's
 *     generation: if another tab wrote meanwhile, nothing is replaced and
 *     the page goes back to what's stored. If the save fails, likewise —
 *     the locked record is still the current one, and the page is locked.
 *
 * This is the one way to write over locked data, and why `startEmpty`
 * still refuses while locked: it is the same fresh start, but only here
 * does it come with the record kept aside.
 */
export async function replaceLockedData(fill: () => void, adoptKey?: LockKey): Promise<ReplaceLockedResult> {
  await ready();
  await flush();
  return serially(async (): Promise<ReplaceLockedResult> => {
    if (!locked || !backend) return { ok: false, reason: "notLocked" };
    await retryLockedSave();
    let raw: unknown;
    try {
      raw = await backend.inner.load();
    } catch (e) {
      return { ok: false, reason: "failed", error: (e as Error)?.message || "Couldn't read browser storage." };
    }
    if (!isLockedEnvelope(raw)) {
      // Turned off, cleared or replaced in another tab: show that instead.
      await holdWhatsStored();
      return { ok: false, reason: "otherTab" };
    }
    try {
      await backend.keepAside(raw as LockedEnvelope);
      const [kept] = await backend.keptAside();
      if (!kept || toTaggedJson(kept.record) !== toTaggedJson(raw)) throw new Error("The copy kept aside didn't match.");
    } catch (e) {
      return { ok: false, reason: "failed", error: (e as Error)?.message || "Couldn't keep the locked data aside." };
    }

    backend.forget();
    // A locked backup file's lock comes with its data: the save below is
    // sealed with it (see `saveRestoredWithLock`).
    if (adoptKey) backend.adopt(adoptKey);
    locked = false;
    readOnly = null;
    pendingLockedSave = null;
    otherTab = null;
    saveError = null;
    loadedGeneration = generationOf(raw);
    store = EMPTY();
    nextId = 0;
    try {
      fill();
    } catch (e) {
      await holdWhatsStored();
      return { ok: false, reason: "failed", error: (e as Error)?.message || "Couldn't make the new data." };
    }
    firstRun = false;
    unsavedChanges = 1;
    const written = await writeNow();
    if (written === "saved") {
      announceDataChanged();
      return { ok: true };
    }
    const error = saveError ?? "Couldn't save to browser storage.";
    // Back to what's stored — the locked record, unless another tab wrote —
    // without the file's key, even if it is the same lock: this page was
    // never unlocked.
    backend.lock();
    unsavedChanges = 0;
    await holdWhatsStored();
    return written === "conflict" ? { ok: false, reason: "otherTab" } : { ok: false, reason: "failed", error };
  });
}

export type ReplaceUnreadableResult =
  /** `wasLocked`: the damaged record was locked; with no key adopted, App lock is now off. */
  | { ok: true; wasLocked: boolean }
  /** Not read-only with damaged data: use the usual ways (and data from a newer build is never replaced). */
  | { ok: false; reason: "notUnreadable" }
  /** Another tab saved first: nothing replaced; the page shows what's stored now. */
  | { ok: false; reason: "otherTab" }
  /** Keeping the damaged record aside, or saving the new data, failed: it is still in place, and the page still read-only. */
  | { ok: false; reason: "failed"; error: string };

/**
 * Replace saved data this page can't read — read-only, `unreadable` — with
 * a backup file's (`fill` writes it into the store). The one write allowed
 * while read-only, because the damaged wording tells people to do exactly
 * this. Never for `newer`: that data is fine, this page is just too old.
 *
 *  1. The stored record's generation is read first, then the record. It is
 *     kept aside exactly as stored, in front of the other copies, and read
 *     back and compared. If that fails, nothing else happens.
 *  2. The page lets go of the record: no lock held and nothing to check
 *     (`forget`), and a locked file's lock taken on (`adoptKey`).
 *  3. The new data is saved through the compare-and-set over that
 *     generation, one above it. Another tab's save meanwhile: nothing is
 *     replaced, and the page holds what's stored now.
 */
export async function replaceUnreadableData(fill: () => void, adoptKey?: LockKey): Promise<ReplaceUnreadableResult> {
  await ready();
  return serially(async (): Promise<ReplaceUnreadableResult> => {
    const before = readOnly;
    if (!backend || before?.reason !== "unreadable") return { ok: false, reason: "notUnreadable" };
    let raw: unknown;
    let stored: number | null;
    try {
      // Generation first: a save landing after it is caught by the compare-and-set.
      stored = await backend.inner.generation();
      raw = await backend.inner.load();
    } catch (e) {
      return { ok: false, reason: "failed", error: (e as Error)?.message || "Couldn't read browser storage." };
    }
    if (raw != null) {
      try {
        await backend.keepAside(raw as StoredRecord);
        const [kept] = await backend.keptAside();
        if (!kept || toTaggedJson(kept.record) !== toTaggedJson(raw)) throw new Error("The copy kept aside didn't match.");
      } catch (e) {
        return { ok: false, reason: "failed", error: (e as Error)?.message || "Couldn't keep the saved data aside." };
      }
    }

    backend.forget();
    if (adoptKey) backend.adopt(adoptKey);
    locked = false;
    readOnly = null;
    pendingLockedSave = null;
    otherTab = null;
    saveError = null;
    loadedGeneration = stored;
    store = EMPTY();
    nextId = 0;
    const backToReadOnly = () => {
      // Still the damaged record: the same read-only state, holding nothing.
      backend!.forget();
      readOnly = before;
      store = EMPTY();
      nextId = 0;
      unsavedChanges = 0;
    };
    try {
      fill();
    } catch (e) {
      backToReadOnly();
      return { ok: false, reason: "failed", error: (e as Error)?.message || "Couldn't make the new data." };
    }
    firstRun = false;
    unsavedChanges = 1;
    const written = await writeNow();
    if (written === "saved") {
      announceDataChanged();
      return { ok: true, wasLocked: isLockedEnvelope(raw) };
    }
    const error = saveError ?? "Couldn't save to browser storage.";
    if (written === "conflict") {
      backend.forget();
      unsavedChanges = 0;
      await holdWhatsStored();
      return { ok: false, reason: "otherTab" };
    }
    backToReadOnly();
    announceDataChanged();
    return { ok: false, reason: "failed", error };
  });
}

/**
 * "Start over on this device": only with `erase` typed. Keeps the locked
 * record aside, then starts empty with the default categories and rules —
 * what `startEmpty` gives, from the locked state.
 */
export async function startOver(typed: string): Promise<ReplaceLockedResult> {
  if (!confirmsErase(typed)) return { ok: false, reason: "notConfirmed" };
  return replaceLockedData(fillEmpty);
}

/** Throw the world away and rebuild it — what the "Reset demo" button does. */
export async function reset(): Promise<void> {
  await ready();
  refuseIfReadOnly();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  await writing;
  seeded = generate();
  await seeded;
  firstRun = false;
  await commitReplacement();
}
