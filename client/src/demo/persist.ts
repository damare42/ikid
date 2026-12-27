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
 *  - **Never over another tab's save.** Every snapshot carries a `generation`
 *    that goes up by one per save. A save is a compare-and-set inside one
 *    IndexedDB readwrite transaction: if the stored generation isn't the one
 *    this tab loaded (or last wrote), another tab got there first and nothing
 *    is written — the caller reloads instead. A Web Lock serialises saves
 *    across tabs where the browser has one; the check alone is enough where
 *    it doesn't.
 *  - **Injectable.** The backend is an interface so tests (which run in Node,
 *    with no IndexedDB) can use an in-memory one with the same semantics.
 *
 *  - **Lockable.** With App lock on, `encryptedBackend` stores the snapshot
 *    as a locked envelope (see @engine/lockCore) instead: still one record,
 *    still with a plain `generation` for the compare-and-set, and a plain
 *    `version` above any snapshot version, so a build from before the lock
 *    sees "newer" and leaves it alone. Without the key it reads as `locked`:
 *    stored data that can't be shown, and must never be written over.
 *
 * Nothing here makes a network request. The data stays in this browser's
 * storage for this site, which is also its limit: clearing site data deletes
 * it, so export is the backup.
 */

import {
  inspectEnvelope, isLockedEnvelope, openWithKey, seal, toTaggedJson, unlock as unlockEnvelope,
  type LockedEnvelope, type LockKey, type LockSecret, type UnlockOutcome,
} from "@engine/lockCore.js";
import { STORAGE } from "../lib/build.js";
import { rehashTransactions } from "./rehash.js";
import { resetDefaultRulePriority } from "./rulePriority.js";

/**
 * Bump when the stored shape changes, and add the step from the old version to
 * `MIGRATIONS` in the same change — a version with no path forward is
 * treated as unreadable, which keeps the data safe but locks the person out.
 */
export const SNAPSHOT_VERSION = 3;

export interface Snapshot<S = unknown> {
  version: number;
  savedAt: string;
  nextId: number;
  /**
   * One more than the snapshot it replaced. Snapshots written before this
   * field existed have none, and count as 0 — no version bump needed, since
   * an older build reading a newer record simply ignores the extra field.
   */
  generation?: number;
  store: S;
}

/** Of a save: written, or refused because the stored generation had moved on. */
export type SaveOutcome = { ok: true } | { ok: false; storedGeneration: number | null };

/** What one stored record can be: a snapshot, or (with App lock on) an envelope holding one. */
export type StoredRecord = Snapshot | LockedEnvelope;

/**
 * A record kept aside before "Start over" or a restore replaced locked
 * data (phase3-spec §3 J5), exactly as it was stored. No screen opens it in
 * this version; it is kept so a later one can, if the phrase turns up.
 * Wrapped, so it has no `generation` of its own: it is never mistaken for
 * the current record, nor counted by the generation index.
 */
export interface KeptAside {
  keptAt: string;
  record: StoredRecord;
}

/**
 * How many copies are kept aside. A second "Start over" (or restore over
 * locked data) used to replace the first copy; now the last few are kept,
 * so locking afresh, forgetting again and starting over again doesn't lose
 * the first data for good.
 */
export const KEPT_ASIDE_COPIES = 3;

const isKeptAside = (v: unknown): v is KeptAside =>
  isObject(v) && typeof v.keptAt === "string" && "record" in v && v.record != null;

/**
 * The copies kept aside, newest first and at most `KEPT_ASIDE_COPIES`:
 * `list` as stored, plus `legacy` — the one copy a build from before the
 * list kept under its own key — merged in by when it was kept. Anything
 * that isn't a copy is dropped. Pure; both backends use it.
 */
export function keptAsideList(list: unknown, legacy?: unknown): KeptAside[] {
  const copies = (Array.isArray(list) ? list : []).filter(isKeptAside);
  if (isKeptAside(legacy)) copies.push(legacy);
  // ISO times sort as strings; the sort is stable, so equal times keep their order.
  return copies.sort((a, b) => (a.keptAt < b.keptAt ? 1 : a.keptAt > b.keptAt ? -1 : 0)).slice(0, KEPT_ASIDE_COPIES);
}

/** `record` kept aside now, in front of `copies` (newest first), the oldest past the limit dropped. */
export function withKeptAside(copies: KeptAside[], record: StoredRecord): KeptAside[] {
  return [{ keptAt: new Date().toISOString(), record }, ...copies].slice(0, KEPT_ASIDE_COPIES);
}

export interface PersistBackend {
  load(): Promise<StoredRecord | null>;
  /**
   * Compare-and-set. Writes `record` only if the generation stored right
   * now is `expectedGeneration` (`null`: nothing stored), checked and written
   * atomically. Otherwise writes nothing and reports what is stored.
   *
   * Also refused, the same way: a record whose own generation isn't above
   * the stored one. Generations only go up, so a record can never land at
   * the generation of the one it replaces — which is what keeps a stale
   * tab's plain save off a locked record written at the same generation.
   */
  save(record: StoredRecord, expectedGeneration: number | null): Promise<SaveOutcome>;
  /** The generation stored now, or `null` if nothing is. Cheap: never reads the store itself. */
  generation(): Promise<number | null>;
  clear(): Promise<void>;
  /**
   * The second record: put `record` aside, under its own key, in front of
   * the copies kept before; past `KEPT_ASIDE_COPIES`, the oldest goes. The
   * current record is untouched.
   */
  keepAside(record: StoredRecord): Promise<void>;
  /** The copies kept aside, newest first; empty when there are none. */
  keptAside(): Promise<KeptAside[]>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The generation of a stored record: `null` when there is none, 0 when it
 * predates generations (or holds something that isn't one).
 */
export function generationOf(raw: unknown): number | null {
  if (raw == null) return null;
  const g = isObject(raw) ? raw.generation : undefined;
  return typeof g === "number" && Number.isInteger(g) && g >= 0 ? g : 0;
}

/**
 * The compare-and-set both backends make, in one place: `record` may replace
 * what's stored (generation `stored`) only if that is what the caller expects
 * and the record's own generation is above it.
 */
export function mayReplace(stored: number | null, expectedGeneration: number | null, record: unknown): boolean {
  if (stored !== expectedGeneration) return false;
  return stored == null || (generationOf(record) ?? 0) > stored;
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
 *  2 → 3  built-in rules get priority 0, the server's, so a person's own
 *         correction beats them on the next import (see rulePriority.ts).
 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: rehashTransactions,
  2: resetDefaultRulePriority,
};

export interface SnapshotSchema {
  version: number;
  migrations: Readonly<Record<number, Migration>>;
}

export const CURRENT_SCHEMA: SnapshotSchema = { version: SNAPSHOT_VERSION, migrations: MIGRATIONS };

/**
 * What the backend holds, as far as it's safe to act on.
 *
 * `classifySnapshot` knows nothing of App lock, on purpose: it is what a
 * build from before the lock runs, and a locked envelope's `version` makes
 * it `newer` there. `readSnapshot` looks for an envelope first.
 *
 *  - `absent`     nothing stored: a first visit.
 *  - `ok`         current version; `migratedFrom` is set when it was older
 *                 and has been brought forward (it still needs saving).
 *  - `newer`      written by a newer build. Not loaded, never written over.
 *  - `unreadable` the read failed, the record is malformed, or a migration
 *                 failed. Not loaded, never written over. `lockDamaged`:
 *                 the key opened, but the locked data didn't decrypt.
 *  - `locked`     a locked envelope and no key for it. Stored data — never
 *                 a first visit — that can't be read or written until
 *                 unlocked.
 */
export type LoadResult<S> =
  | { kind: "absent" }
  | { kind: "ok"; snapshot: Snapshot<S>; migratedFrom?: number }
  | { kind: "newer"; version: number }
  | { kind: "unreadable"; error: string; lockDamaged?: boolean }
  | { kind: "locked" };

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
    generation: generationOf(raw) ?? 0,
    store,
  };
  return version < schema.version ? { kind: "ok", snapshot, migratedFrom: version } : { kind: "ok", snapshot };
}

/**
 * Read and classify. A backend that throws is `unreadable`, not `absent`.
 * A locked envelope is judged before any snapshot rule: a newer layout is
 * `newer` and a malformed one `unreadable`, both before a secret is asked
 * for; otherwise it is `locked`. (Through `encryptedBackend` holding the
 * key, `load` has already decrypted it, and the snapshot inside is
 * classified — and migrated — like any other.)
 */
export async function readSnapshot(
  backend: PersistBackend,
  schema: SnapshotSchema = CURRENT_SCHEMA,
): Promise<LoadResult<Record<string, unknown>>> {
  let raw: unknown;
  try {
    raw = await backend.load();
  } catch (e) {
    return {
      kind: "unreadable",
      error: (e as Error)?.message || "Couldn't read browser storage.",
      ...(e instanceof LockedDataDamagedError ? { lockDamaged: true } : {}),
    };
  }
  const check = inspectEnvelope(raw);
  switch (check.kind) {
    case "locked":
      return { kind: "locked" };
    case "newer":
      return { kind: "newer", version: check.envVersion };
    case "damaged":
      return { kind: "unreadable", error: check.error };
    case "notLocked":
      return classifySnapshot(raw, schema);
  }
}

// ---------------------------------------------------------------------------
// App lock: the encrypting wrapper
// ---------------------------------------------------------------------------

/** Thrown by a save while locked: there's no key, and plaintext is never written instead. */
export class LockedSaveError extends Error {}

/** Thrown by `load` when the held key opens nothing but damage. */
export class LockedDataDamagedError extends Error {}

/**
 *  - `off`       what's stored is a plain snapshot (or nothing).
 *  - `locked`    what's stored is locked, and this page has no key.
 *  - `unlocked`  this page holds the key; every save is locked with it.
 */
export type LockState = "off" | "locked" | "unlocked";

/**
 * Of turning the lock on or off, or re-keying it (`turnOn`, `turnOff`,
 * `rekey`):
 *
 *  - `ok`        written, read back and checked; `generation` is stored now.
 *  - `conflict`  another tab saved first: nothing was written.
 *  - `failed`    something went wrong, and what was stored before is
 *                stored again. `generation` is the one holding this page's
 *                data now (the one it had, or the restored copy's), `null`
 *                when that can't be said (another tab wrote meanwhile, or
 *                the restore failed too). After `null`, what's stored is
 *                checked on the next `load` before anything is written
 *                over it: see `encryptedBackend`.
 */
export type ChangeLockOutcome =
  | { ok: true; generation: number }
  | { ok: false; reason: "conflict"; storedGeneration: number | null }
  | { ok: false; reason: "failed"; error: string; generation: number | null };

export interface EncryptedBackend extends PersistBackend {
  readonly inner: PersistBackend;
  lockState(): LockState;
  /**
   * Open what's stored with a phrase or the recovery code, and keep the key.
   * The payload isn't returned: the caller reads it through `load`, so it is
   * classified and migrated like any snapshot.
   */
  unlock(secret: LockSecret): Promise<Exclude<UnlockOutcome, { ok: true }> | { ok: true } | { ok: false; reason: "changed" }>;
  /** Drop the key. What's stored stays locked; saves are refused until unlocked. */
  lock(): void;
  /**
   * Give up on what's stored being locked: drop the key and stop refusing
   * plain saves, so the next save can replace the locked record (still
   * through the compare-and-set). Only for "Start over" and a restore over
   * locked data, or a restore over data that can't be read, once the
   * record is safely kept aside. A read that finds it still locked turns
   * the lock back on.
   */
  forget(): void;
  /**
   * Take on a lock this page didn't make: a locked backup file's, opened
   * with its phrase or code and restored where the lock is off (or once a
   * locked record is kept aside and `forget` has run). Nothing is written:
   * from here every save is sealed with `key`, so the restored data's first
   * save is already locked — plaintext of it is never written.
   */
  adopt(key: LockKey): void;
  /**
   * Lock a snapshot with the key held, without saving it: what a page that
   * is locking keeps of a change it couldn't save, to try again later.
   */
  sealHeld(snapshot: Snapshot): Promise<LockedEnvelope>;
  /** Open a locked envelope with the key held: the snapshot inside, or `null`. */
  openHeld(envelope: LockedEnvelope): Promise<Snapshot | null>;
  /** The key held, for checking a secret or re-wrapping it; `null` unless unlocked. */
  heldKey(): LockKey | null;
  /**
   * The three changes of lock, each the spec's verified migration (§5.4):
   * `snapshot` is sealed (or not) one generation on, checked in memory,
   * written through the compare-and-set over `expectedGeneration`, then read
   * back and checked again. If anything after the write fails, the previous
   * form — plain, or locked with the previous key — is written back from
   * `snapshot` in memory, one generation further on. Only on `ok` does the
   * key held change.
   *
   *  - `turnOn(key)`  plain → locked with `key`. Only while `off`.
   *  - `rekey(key)`   locked → locked with `key` (a changed phrase: new slots,
   *                   the payload sealed again). Only while `unlocked`.
   *  - `turnOff()`    locked → plain. Only while `unlocked`.
   */
  turnOn(key: LockKey, snapshot: Snapshot, expectedGeneration: number | null): Promise<ChangeLockOutcome>;
  rekey(key: LockKey, snapshot: Snapshot, expectedGeneration: number | null): Promise<ChangeLockOutcome>;
  turnOff(snapshot: Snapshot, expectedGeneration: number | null): Promise<ChangeLockOutcome>;
}

/**
 * The backend, with App lock in front of it. When the stored record is a
 * plain snapshot, everything passes straight through. When it is locked:
 *
 *  - `load` with the key decrypts it and returns the snapshot inside (with
 *    the envelope's generation); without one — or with a key from before
 *    another tab locked afresh — it returns the envelope as it is, which
 *    `readSnapshot` calls `locked`.
 *  - `save` locks the snapshot with the key and passes the envelope to the
 *    inner backend's compare-and-set (and its Web Lock). Without the key it
 *    refuses: it never writes plaintext over a locked record, nor an
 *    envelope it can't make.
 *  - `generation` reads the envelope's plain generation, so another tab's
 *    save is caught exactly as before.
 *
 * Which mode it is in follows what it last read: a locked record turns it
 * on, a plain snapshot (another tab turned the lock off) turns it off.
 *
 * After a change of lock that couldn't be vouched for (`failed` with
 * `generation: null`: the new form was written, or may have been, and
 * putting the old one back failed too), nothing stored is trusted until
 * it is checked. Until the next `load` succeeds, saves are refused; that
 * `load` takes the record only if it round-trips — the new form or the old
 * one, exactly this page's data at its generation; or a record of another
 * tab's, plain or opening with either key. Anything else throws
 * `LockedDataDamagedError`: the page goes read-only and the record is
 * never written over.
 */
export function encryptedBackend(inner: PersistBackend): EncryptedBackend {
  let key: LockKey | null = null;
  /** The stored record is locked (as of the last read or the last unlock). */
  let lockOn = false;
  /** A change of lock neither landed nor was undone, as far as it could tell: check what's stored before using it. */
  let unverified: { snapshot: Snapshot; g: number; from: LockKey | null; to: LockKey | null } | null = null;

  /** `snapshot` at generation `g`, as stored with `k` (plain when `null`). */
  const recordFor = async (k: LockKey | null, snapshot: Snapshot, g: number): Promise<StoredRecord> =>
    k ? seal(k, { ...snapshot, generation: g }, g) : { ...snapshot, generation: g };

  /** Whether `raw` is `snapshot` at generation `g`, stored with `k` — opened with it when locked. */
  async function holds(raw: unknown, k: LockKey | null, snapshot: Snapshot, g: number): Promise<boolean> {
    if (generationOf(raw) !== g) return false;
    let inside: unknown = raw;
    if (k) {
      if (!isLockedEnvelope(raw)) return false;
      const out = await openWithKey(k, raw);
      if (!out.ok) return false;
      inside = out.payload;
    } else if (raw == null || isLockedEnvelope(raw)) {
      return false;
    }
    return toTaggedJson(inside) === toTaggedJson({ ...snapshot, generation: g });
  }

  const message = (e: unknown, fallback: string): string => (e as Error)?.message || fallback;

  /** The verified migration behind `turnOn`, `rekey` and `turnOff`: from the key held to `to`. */
  async function changeLock(to: LockKey | null, snapshot: Snapshot, expected: number | null): Promise<ChangeLockOutcome> {
    if (unverified) {
      return { ok: false, reason: "failed", error: "The saved data hasn't been checked yet.", generation: null };
    }
    const from = key;
    const g = (expected ?? 0) + 1;
    let record: StoredRecord;
    try {
      record = await recordFor(to, snapshot, g);
      // Round trip in memory before anything is written.
      if (!(await holds(structuredClone(record), to, snapshot, g))) throw new Error("The locked copy didn't match.");
    } catch (e) {
      return { ok: false, reason: "failed", error: message(e, "Couldn't prepare the change."), generation: expected };
    }
    let error = "The saved copy didn't match.";
    try {
      const out = await inner.save(record, expected);
      if (!out.ok) return { ok: false, reason: "conflict", storedGeneration: out.storedGeneration };
      if (await holds(await inner.load(), to, snapshot, g)) {
        key = to;
        lockOn = to != null;
        return { ok: true, generation: g };
      }
    } catch (e) {
      error = message(e, "Couldn't save to browser storage.");
    }
    // Put back what was there, from memory: plain, or locked with the old key.
    const unknown = (): ChangeLockOutcome => {
      unverified = { snapshot, g, from, to };
      return { ok: false, reason: "failed", error, generation: null };
    };
    let stored: number | null;
    try {
      stored = await inner.generation();
    } catch {
      return unknown();
    }
    if (stored === expected) return { ok: false, reason: "failed", error, generation: expected };
    if (stored !== g) return unknown();
    try {
      const back = await recordFor(from, snapshot, g + 1);
      const out = await inner.save(back, g);
      if (out.ok && (await holds(await inner.load(), from, snapshot, g + 1))) {
        return { ok: false, reason: "failed", error, generation: g + 1 };
      }
    } catch {
      // Fall through: what's stored now can't be vouched for.
    }
    return unknown();
  }

  /**
   * After `unknown()` above: whether `raw` can be used, and with which key.
   * This page's own generations must be exactly its data in the form
   * written there — the new form at `g`, the old one at `g + 1`. Any other
   * generation is another tab's: plain, or opening with one of the two keys
   * (the envelope's header is authenticated, so its slots are checked too).
   * Throws rather than say what the record holds.
   */
  async function checkUnverified(raw: unknown): Promise<void> {
    const u = unverified!;
    const take = (k: LockKey | null) => {
      unverified = null;
      key = k;
      lockOn = k != null;
    };
    if (raw == null) return take(u.from);
    const at = generationOf(raw);
    if (at === u.g) {
      if (await holds(raw, u.to, u.snapshot, u.g)) return take(u.to);
    } else if (at === u.g + 1) {
      if (await holds(raw, u.from, u.snapshot, u.g + 1)) return take(u.from);
    } else if (!isLockedEnvelope(raw)) {
      return take(null);
    } else {
      for (const k of [u.to, u.from]) {
        if (k && (raw as LockedEnvelope).keyId === k.keyId && (await openWithKey(k, raw)).ok) return take(k);
      }
    }
    throw new LockedDataDamagedError("Changing App lock failed, and the saved data couldn't be checked afterwards.");
  }

  return {
    inner,
    lockState: () => (key ? "unlocked" : lockOn ? "locked" : "off"),
    lock() {
      key = null;
    },
    forget() {
      key = null;
      lockOn = false;
      // Given up on, so nothing left to check either (see `checkUnverified`).
      unverified = null;
    },
    adopt(next) {
      if (key || lockOn) throw new Error("App lock is already on.");
      key = next;
      lockOn = true;
    },
    async unlock(secret) {
      const raw = await inner.load();
      // No longer a usable locked record (turned off or cleared in another
      // tab, or changed into something this build can't open): say it
      // changed, never "damaged" — no secret was proved — so the caller
      // reads what's stored now.
      if (inspectEnvelope(raw).kind !== "locked") {
        if (!isLockedEnvelope(raw)) lockOn = false;
        return { ok: false, reason: "changed" };
      }
      const out = await unlockEnvelope(raw, secret);
      if (!out.ok) return out;
      key = out.key;
      lockOn = true;
      return { ok: true };
    },
    async load() {
      const raw = await inner.load();
      if (unverified) await checkUnverified(raw);
      if (raw == null) return null;
      if (!isLockedEnvelope(raw)) {
        // A plain snapshot: the lock is off (turned off in another tab, if
        // this one had a key), and the key has nothing left to open.
        lockOn = false;
        key = null;
        return raw;
      }
      lockOn = true;
      const check = inspectEnvelope(raw);
      if (check.kind !== "locked" || !key) return raw;
      if (check.envelope.keyId !== key.keyId) {
        // Locked afresh elsewhere (off and on again: a new data key). Ask
        // again rather than call it damaged.
        key = null;
        return raw;
      }
      const out = await openWithKey<Snapshot>(key, check.envelope);
      if (out.ok) {
        // Carries the envelope's slots, so a phrase changed in another tab
        // isn't undone by this tab's next save.
        key = out.key;
        return isObject(out.payload) ? { ...out.payload, generation: check.envelope.generation } : out.payload;
      }
      if (out.reason === "newer") return raw;
      throw new LockedDataDamagedError("error" in out ? out.error : "The locked data is damaged.");
    },
    async save(record, expectedGeneration) {
      // Nothing goes over a record that hasn't been checked (see `checkUnverified`).
      if (unverified) throw new LockedSaveError("Ikid is checking the saved data, so nothing was saved.");
      if (isLockedEnvelope(record)) return inner.save(record, expectedGeneration);
      if (!key) {
        if (lockOn) throw new LockedSaveError("Ikid is locked, so nothing was saved.");
        return inner.save(record, expectedGeneration);
      }
      const snapshot = record as Snapshot;
      const envelope = await seal(key, snapshot, generationOf(snapshot) ?? 0);
      return inner.save(envelope, expectedGeneration);
    },
    async sealHeld(snapshot) {
      if (!key) throw new LockedSaveError("Ikid is locked, so nothing was saved.");
      return seal(key, snapshot, generationOf(snapshot) ?? 0);
    },
    heldKey: () => key,
    async turnOn(next, snapshot, expected) {
      if (key || lockOn) throw new Error("App lock is already on.");
      return changeLock(next, snapshot, expected);
    },
    async rekey(next, snapshot, expected) {
      if (!key) throw new LockedSaveError("Ikid is locked, so nothing was saved.");
      return changeLock(next, snapshot, expected);
    },
    async turnOff(snapshot, expected) {
      if (!key) throw new LockedSaveError("Ikid is locked, so nothing was saved.");
      return changeLock(null, snapshot, expected);
    },
    async openHeld(envelope) {
      if (!key) return null;
      const out = await openWithKey<Snapshot>(key, envelope);
      return out.ok && isObject(out.payload) ? { ...out.payload, generation: envelope.generation } : null;
    },
    generation: () => inner.generation(),
    // Nothing stored: nothing locked, and no key for it.
    async clear() {
      await inner.clear();
      key = null;
      lockOn = false;
      unverified = null;
    },
    keepAside: (record) => inner.keepAside(record),
    keptAside: () => inner.keptAside(),
  };
}

// ---------------------------------------------------------------------------
// IndexedDB backend
// ---------------------------------------------------------------------------

/**
 * Per build (see lib/build.ts): the app and the demo share an origin, and an
 * IndexedDB database is per origin, so the same name would be the same data.
 */
const DB_NAME = STORAGE.database;
const OBJECT_STORE = "snapshots";
const KEY = "current";
/**
 * The second record: the copies "Start over" or a restore kept aside, as a
 * list (see `KeptAside`). An array, so it has no `generation` and is never
 * in the generation index.
 */
const ASIDE_KEY = "keptAsideCopies";
/**
 * Where a build from before the list kept its one copy. Read into the list,
 * and deleted once the list is written; an older cached page that writes it
 * again is merged in the same way next time.
 */
const LEGACY_ASIDE_KEY = "keptAside";
/**
 * Index on the snapshot's `generation`, so the cheap check before a change —
 * and the check inside a save — reads one number rather than structured-
 * cloning the whole store. A record from before generations isn't in it.
 */
const GENERATION_INDEX = "generation";
/** Web Lock held around every save, across all tabs of this build. */
const WRITE_LOCK = STORAGE.writeLock;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Version 2 adds the generation index. An older cached page asking for
    // version 1 now fails to open, which it treats as unreadable: it goes
    // read-only rather than writing over newer data without the check.
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      const store = db.objectStoreNames.contains(OBJECT_STORE)
        ? req.transaction!.objectStore(OBJECT_STORE)
        : db.createObjectStore(OBJECT_STORE);
      if (!store.indexNames.contains(GENERATION_INDEX)) store.createIndex(GENERATION_INDEX, "generation");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    // Another tab holds an older version open. Nothing to do but fail; the
    // caller falls back to an unsaved session rather than hanging forever.
    req.onblocked = () => reject(new Error("Browser storage is blocked by another open tab."));
  });
}

/**
 * Run `body` in one transaction and resolve with what it reported, once the
 * transaction has completed — only then is a write actually durable.
 */
function tx<T>(mode: IDBTransactionMode, body: (s: IDBObjectStore, done: (v: T) => void) => void): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(OBJECT_STORE, mode);
        let result: T;
        body(t.objectStore(OBJECT_STORE), (v) => {
          result = v;
        });
        t.oncomplete = () => {
          db.close();
          resolve(result);
        };
        t.onerror = () => {
          db.close();
          reject(t.error);
        };
        t.onabort = () => {
          db.close();
          reject(t.error ?? new Error("Browser storage write was aborted."));
        };
      }),
  );
}

/** The stored generation, read inside an open transaction (see `generationOf`). */
function readGeneration(s: IDBObjectStore, done: (g: number | null) => void): void {
  const cursor = s.index(GENERATION_INDEX).openKeyCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (c && c.primaryKey === KEY) {
      const g = c.key;
      done(typeof g === "number" && Number.isInteger(g) && g >= 0 ? g : 0);
      return;
    }
    // Not in the index: nothing stored, or a record from before generations.
    // (The record kept aside is never in it: it has no generation of its own.)
    const count = s.count(KEY);
    count.onsuccess = () => done(count.result > 0 ? 0 : null);
  };
}

/** The copies kept aside, read inside an open transaction: the list and any single copy from an older build. */
function readKeptAside(s: IDBObjectStore, done: (copies: KeptAside[]) => void): void {
  const list = s.get(ASIDE_KEY);
  list.onsuccess = () => {
    const legacy = s.get(LEGACY_ASIDE_KEY);
    legacy.onsuccess = () => done(keptAsideList(list.result, legacy.result));
  };
}

/**
 * Hold the cross-tab write lock while `run` does its work, where the browser
 * has Web Locks. Where it doesn't, run anyway: the compare-and-set inside the
 * transaction is what keeps a save from landing on another tab's.
 */
function withWriteLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks?.request ? (locks.request(WRITE_LOCK, run) as Promise<T>) : run();
}

export const indexedDbBackend: PersistBackend = {
  load: () =>
    tx<StoredRecord | null>("readonly", (s, done) => {
      const req = s.get(KEY);
      req.onsuccess = () => done((req.result as StoredRecord | undefined) ?? null);
    }),
  save: (snapshot, expectedGeneration) =>
    withWriteLock(() =>
      tx<SaveOutcome>("readwrite", (s, done) => {
        // Check and write in the same readwrite transaction: no other tab's
        // write can land between the two.
        readGeneration(s, (stored) => {
          if (!mayReplace(stored, expectedGeneration, snapshot)) {
            done({ ok: false, storedGeneration: stored });
            return;
          }
          s.put(snapshot, KEY);
          done({ ok: true });
        });
      }),
    ),
  generation: () => tx<number | null>("readonly", readGeneration),
  clear: () => tx<void>("readwrite", (s) => void s.delete(KEY)),
  keepAside: (record) =>
    withWriteLock(() =>
      tx<void>("readwrite", (s) =>
        readKeptAside(s, (copies) => {
          s.put(withKeptAside(copies, record), ASIDE_KEY);
          s.delete(LEGACY_ASIDE_KEY);
        }),
      ),
    ),
  keptAside: () => tx<KeptAside[]>("readonly", readKeptAside),
};

/**
 * Same contract as IndexedDB, including the structured clone on the way in
 * and out — so a test can't pass by accidentally sharing object references
 * between the live store and the "saved" one — and the compare-and-set on
 * save. `put` writes unconditionally, the way another tab or an older build
 * would; tests use it to change what's stored behind a page's back.
 */
export function memoryBackend(): Omit<PersistBackend, "load"> & {
  saves: number;
  put(record: StoredRecord): Promise<void>;
  /**
   * Typed as a snapshot for the many tests that read one back; a test that
   * stores a locked envelope reads it with `as unknown as LockedEnvelope`.
   */
  load(): Promise<Snapshot | null>;
} {
  let saved: StoredRecord | null = null;
  let aside: KeptAside[] = [];
  return {
    saves: 0,
    async load() {
      return saved ? (structuredClone(saved) as Snapshot) : null;
    },
    async save(snapshot, expectedGeneration) {
      const stored = generationOf(saved);
      if (!mayReplace(stored, expectedGeneration, snapshot)) return { ok: false, storedGeneration: stored };
      saved = structuredClone(snapshot);
      this.saves++;
      return { ok: true };
    },
    async generation() {
      return generationOf(saved);
    },
    async put(record) {
      saved = structuredClone(record);
    },
    async clear() {
      saved = null;
    },
    async keepAside(record) {
      aside = withKeptAside(aside, structuredClone(record));
    },
    async keptAside() {
      return structuredClone(aside);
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
 * Asking the browser to keep the data lives in lib/durableStorage.ts, so the
 * UI can call it from a click without loading this module. It is never asked
 * automatically: only "Save a backup file" asks (see that file for why).
 */
export { requestDurableStorage, storagePersisted } from "../lib/durableStorage.js";
