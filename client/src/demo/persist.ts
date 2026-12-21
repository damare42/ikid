// Browser storage APIs. Named explicitly because this file is also
// typechecked by the server workspace (its tests import the in-browser API),
// whose tsconfig has no DOM lib.
/// <reference lib="dom" />
/**
 * Keeps the in-browser store across reloads.
 *
 * The store used to live only in memory, so every reload regenerated it and
 * anything a visitor changed was gone. That made the browser build a demo and
 * nothing more. Persisting it is the first step to a browser build someone can
 * actually use: open a link, and what you entered yesterday is still there,
 * held by this browser and nowhere else.
 *
 * Shape of the design:
 *
 *  - **One snapshot, whole-store.** The entire store is written as one
 *    IndexedDB record. A few thousand rows clone in milliseconds, and a single
 *    record means a save is atomic — there is no half-written state where the
 *    transactions were saved and the categories they point at were not.
 *  - **IndexedDB, not localStorage.** IndexedDB stores via structured clone,
 *    so `Date` values come back as `Date`s instead of strings, and its quota is
 *    far above localStorage's ~5 MB.
 *  - **Versioned, and never overwritten blind.** A snapshot from an older
 *    build is migrated forward (`MIGRATIONS`). One from a newer build, or one
 *    that can't be read at all, is left exactly as it is: the caller opens
 *    read-only and saves nothing, because the alternative — treating it as
 *    "no data" and saving sample data over it — destroys someone's records
 *    on an update, a stale cached page or a transient storage error.
 *  - **Injectable.** The backend is an interface so tests (which run in Node,
 *    with no IndexedDB) can use an in-memory one with the same semantics.
 *
 * Nothing here makes a network request. The data stays in this browser's
 * storage for this site, which is also its limit: clearing site data deletes
 * it, so export is the backup.
 */

import { rehashTransactions } from "./rehash.js";

/**
 * Bump when the stored shape changes, and add the step from the old version to
 * `MIGRATIONS` in the same change — a version with no path forward is
 * treated as unreadable, which keeps the data safe but locks the person out.
 */
export const SNAPSHOT_VERSION = 2;

export interface Snapshot<S = unknown> {
  version: number;
  savedAt: string;
  nextId: number;
  store: S;
}

export interface PersistBackend {
  load(): Promise<Snapshot | null>;
  save(snapshot: Snapshot): Promise<void>;
  clear(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Reading a snapshot safely
// ---------------------------------------------------------------------------

/** One step forward: the store as written by version `v`, reshaped for `v + 1`. */
export type Migration = (store: Record<string, unknown>) => Record<string, unknown>;

/**
 * Keyed by the version a step starts from: `MIGRATIONS[1]` turns a version-1
 * store into a version-2 one.
 *
 *  1 → 2  transaction hashes become real SHA-256, the same as the server's
 *         (see rehash.ts).
 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: rehashTransactions,
};

export interface SnapshotSchema {
  version: number;
  migrations: Readonly<Record<number, Migration>>;
}

export const CURRENT_SCHEMA: SnapshotSchema = { version: SNAPSHOT_VERSION, migrations: MIGRATIONS };

/**
 * What the backend holds, as far as it's safe to act on.
 *
 *  - `absent`     nothing stored: a first visit.
 *  - `ok`         current version; `migratedFrom` is set when it was older
 *                 and has been brought forward (it still needs saving).
 *  - `newer`      written by a newer build. Not loaded, never written over.
 *  - `unreadable` the read failed, the record is malformed, or a migration
 *                 failed. Not loaded, never written over.
 */
export type LoadResult<S> =
  | { kind: "absent" }
  | { kind: "ok"; snapshot: Snapshot<S>; migratedFrom?: number }
  | { kind: "newer"; version: number }
  | { kind: "unreadable"; error: string };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Decide what a stored value is, migrating an older one forward. Pure apart
 * from calling the migrations; never throws.
 */
export function classifySnapshot(
  raw: unknown,
  schema: SnapshotSchema = CURRENT_SCHEMA,
): LoadResult<Record<string, unknown>> {
  if (raw == null) return { kind: "absent" };
  if (!isObject(raw)) return { kind: "unreadable", error: "The saved data isn't in a shape Ikid recognises." };
  const { version } = raw;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    return { kind: "unreadable", error: "The saved data has no version Ikid recognises." };
  }
  if (version > schema.version) return { kind: "newer", version };
  if (!isObject(raw.store) || typeof raw.nextId !== "number" || !Number.isFinite(raw.nextId)) {
    return { kind: "unreadable", error: "The saved data is incomplete." };
  }

  let store: Record<string, unknown> = raw.store;
  for (let v = version; v < schema.version; v++) {
    const step = schema.migrations[v];
    if (!step) return { kind: "unreadable", error: `No way to update data saved by version ${v}.` };
    try {
      store = step(store);
    } catch (e) {
      return { kind: "unreadable", error: `Updating the saved data failed: ${(e as Error)?.message ?? e}` };
    }
    if (!isObject(store)) return { kind: "unreadable", error: `Updating the saved data from version ${v} failed.` };
  }
  for (const rows of Object.values(store)) {
    if (!Array.isArray(rows)) return { kind: "unreadable", error: "The saved data is incomplete." };
  }

  const snapshot: Snapshot<Record<string, unknown>> = {
    version: schema.version,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date().toISOString(),
    nextId: raw.nextId,
    store,
  };
  return version < schema.version ? { kind: "ok", snapshot, migratedFrom: version } : { kind: "ok", snapshot };
}

/** Read and classify. A backend that throws is `unreadable`, not `absent`. */
export async function readSnapshot(
  backend: PersistBackend,
  schema: SnapshotSchema = CURRENT_SCHEMA,
): Promise<LoadResult<Record<string, unknown>>> {
  let raw: unknown;
  try {
    raw = await backend.load();
  } catch (e) {
    return { kind: "unreadable", error: (e as Error)?.message || "Couldn't read browser storage." };
  }
  return classifySnapshot(raw, schema);
}

// ---------------------------------------------------------------------------
// IndexedDB backend
// ---------------------------------------------------------------------------

const DB_NAME = "ikid";
const OBJECT_STORE = "snapshots";
const KEY = "current";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(OBJECT_STORE)) {
        req.result.createObjectStore(OBJECT_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    // Another tab holds an older version open. Nothing to do but fail; the
    // caller falls back to an unsaved session rather than hanging forever.
    req.onblocked = () => reject(new Error("Browser storage is blocked by another open tab."));
  });
}

function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(OBJECT_STORE, mode);
        const req = run(t.objectStore(OBJECT_STORE));
        // Resolve on transaction completion, not request success: only then is
        // a write actually durable.
        t.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        t.onerror = () => {
          db.close();
          reject(t.error ?? req.error);
        };
        t.onabort = () => {
          db.close();
          reject(t.error ?? new Error("Browser storage write was aborted."));
        };
      }),
  );
}

export const indexedDbBackend: PersistBackend = {
  load: () => tx<Snapshot | undefined>("readonly", (s) => s.get(KEY)).then((v) => v ?? null),
  save: (snapshot) => tx("readwrite", (s) => s.put(snapshot, KEY)).then(() => undefined),
  clear: () => tx("readwrite", (s) => s.delete(KEY)).then(() => undefined),
};

/**
 * Same contract as IndexedDB, including the structured clone on the way in
 * and out — so a test can't pass by accidentally sharing object references
 * between the live store and the "saved" one.
 */
export function memoryBackend(): PersistBackend & { saves: number } {
  let saved: Snapshot | null = null;
  return {
    saves: 0,
    async load() {
      return saved ? structuredClone(saved) : null;
    },
    async save(snapshot) {
      saved = structuredClone(snapshot);
      this.saves++;
    },
    async clear() {
      saved = null;
    },
  };
}

/** IndexedDB when the environment has it, otherwise nothing (Node, very old
 *  browsers, some private modes). */
export function defaultBackend(): PersistBackend | null {
  try {
    return typeof indexedDB !== "undefined" ? indexedDbBackend : null;
  } catch {
    // Some privacy modes throw on merely touching `indexedDB`.
    return null;
  }
}

/**
 * Ask the browser not to evict this site's storage under disk pressure.
 * Best-effort: browsers may decline silently, and it's only asked once a
 * visitor has actually saved something.
 */
export async function requestDurableStorage(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
