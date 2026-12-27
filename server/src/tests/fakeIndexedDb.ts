/**
 * Just enough of IndexedDB for `indexedDbBackend` (client/src/demo/persist.ts)
 * to run in Node: open with an upgrade, one object store with out-of-line
 * keys, an index on a key path read with `openKeyCursor`, and get / put /
 * delete / count inside transactions that complete once their requests (and
 * the requests those started) are done. Values are structured-cloned in and
 * out, as a browser does.
 *
 * What it models faithfully, because the tests depend on it: a record is in
 * an index only when its value has a valid key at the key path (a number or
 * a string here), and the cursor starts at the lowest key — so a record kept
 * aside with a top-level `generation` would show up in the generation index,
 * ahead of the current record.
 */

type Key = string | number;
type Rows = Map<Key, unknown>;

interface FakeDb {
  version: number;
  stores: Map<string, { rows: Rows; indexes: Map<string, string> }>;
}

type Req = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void };

const validKey = (v: unknown): v is Key => (typeof v === "number" && !Number.isNaN(v)) || typeof v === "string";
const keyOrder = (a: Key, b: Key) =>
  typeof a === typeof b ? (a < b ? -1 : a > b ? 1 : 0) : typeof a === "number" ? -1 : 1;

export interface FakeIndexedDb {
  /** The raw value stored under `key` in `store` of database `db`, as a browser would hold it. */
  raw(db: string, store: string, key: Key): unknown;
  /** Write `value` under `key` directly, the way an older build would. */
  putRaw(db: string, store: string, key: Key, value: unknown): void;
  uninstall(): void;
}

export function installFakeIndexedDb(): FakeIndexedDb {
  const dbs = new Map<string, FakeDb>();
  const g = globalThis as { indexedDB?: unknown };
  const before = g.indexedDB;

  function transaction(db: FakeDb) {
    let pending = 0;
    let finished = false;
    const t: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; error: unknown; objectStore(n: string): unknown } = {
      error: null,
      objectStore: (name: string) => objectStore(db, name, schedule),
    };
    function settle() {
      setTimeout(() => {
        if (pending === 0 && !finished) {
          finished = true;
          t.oncomplete?.();
        }
      });
    }
    function schedule(req: Req, run: () => unknown) {
      pending++;
      setTimeout(() => {
        req.result = run();
        req.onsuccess?.();
        pending--;
        if (pending === 0) settle();
      });
    }
    settle();
    return t;
  }

  function objectStore(db: FakeDb, name: string, schedule: (req: Req, run: () => unknown) => void) {
    const s = db.stores.get(name);
    if (!s) throw new Error(`NotFoundError: no object store ${name}`);
    const request = (run: () => unknown) => {
      const req: Req = {};
      schedule(req, run);
      return req;
    };
    return {
      indexNames: { contains: (n: string) => s.indexes.has(n) },
      createIndex: (n: string, keyPath: string) => void s.indexes.set(n, keyPath),
      get: (key: Key) => request(() => structuredClone(s.rows.get(key))),
      put: (value: unknown, key: Key) => request(() => (s.rows.set(key, structuredClone(value)), key)),
      delete: (key: Key) => request(() => void s.rows.delete(key)),
      count: (key: Key) => request(() => (s.rows.has(key) ? 1 : 0)),
      index: (n: string) => {
        const keyPath = s.indexes.get(n);
        if (!keyPath) throw new Error(`NotFoundError: no index ${n}`);
        return {
          openKeyCursor: () =>
            request(() => {
              const entries = [...s.rows]
                .map(([primaryKey, v]) => ({ primaryKey, key: (v as Record<string, unknown> | null)?.[keyPath] }))
                .filter((e): e is { primaryKey: Key; key: Key } => validKey(e.key))
                .sort((a, b) => keyOrder(a.key, b.key) || keyOrder(a.primaryKey, b.primaryKey));
              return entries[0] ?? null;
            }),
        };
      },
    };
  }

  function handle(db: FakeDb) {
    return {
      objectStoreNames: { contains: (n: string) => db.stores.has(n) },
      createObjectStore: (n: string) => {
        db.stores.set(n, { rows: new Map(), indexes: new Map() });
        return objectStore(db, n, (req, run) => { req.result = run(); });
      },
      transaction: (_name: string, _mode: string) => transaction(db),
      close: () => {},
    };
  }

  g.indexedDB = {
    open(name: string, version: number) {
      const req: Req & { transaction?: unknown; onupgradeneeded?: () => void; onblocked?: () => void } = {};
      setTimeout(() => {
        let db = dbs.get(name);
        if (db && db.version > version) {
          req.error = new Error("VersionError");
          req.onerror?.();
          return;
        }
        if (!db) dbs.set(name, (db = { version: 0, stores: new Map() }));
        req.result = handle(db);
        if (db.version < version) {
          const upgrading = db;
          req.transaction = { objectStore: (n: string) => objectStore(upgrading, n, (r, run) => { r.result = run(); }) };
          req.onupgradeneeded?.();
          db.version = version;
        }
        req.onsuccess?.();
      });
      return req;
    },
  };

  const rows = (db: string, store: string) => {
    const s = dbs.get(db)?.stores.get(store);
    if (!s) throw new Error(`no store ${db}/${store}`);
    return s.rows;
  };
  return {
    raw: (db, store, key) => structuredClone(rows(db, store).get(key)),
    putRaw: (db, store, key, value) => void rows(db, store).set(key, structuredClone(value)),
    uninstall() {
      g.indexedDB = before;
    },
  };
}
