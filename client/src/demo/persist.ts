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
 *  - **Versioned.** A snapshot written by a build with a different shape is
 *    not loaded; the caller starts fresh rather than feeding old rows to code
 *    that no longer understands them.
 *  - **Injectable.** The backend is an interface so tests (which run in Node,
 *    with no IndexedDB) can use an in-memory one with the same semantics.
 *
 * Nothing here makes a network request. The data stays in this browser's
 * storage for this site, which is also its limit: clearing site data deletes
 * it, so export is the backup.
 */

/** Bump when the stored shape changes incompatibly. */
export const SNAPSHOT_VERSION = 1;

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
