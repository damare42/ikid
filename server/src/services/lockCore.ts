/**
 * App lock: the maths behind "Ikid is locked".
 *
 * Pure and browser-safe: only WebCrypto (`globalThis.crypto.subtle`), which
 * every supported browser has and Node ≥ 20 has too. No Node imports, no
 * dependencies, no network. The browser app reaches it through `@engine`; the
 * tests run it in Node.
 *
 * How the secrets fit together:
 *
 *  - One random 256-bit **data key** (AES-GCM) scrambles the stored snapshot.
 *    It never changes while the lock is on, so locked backups made at any
 *    point keep opening.
 *  - In memory the data key is non-extractable: it can seal and open, and
 *    nothing else. A phrase change unwraps a temporary extractable copy from
 *    a slot (which needs a secret) only to wrap it again.
 *  - The data key is stored twice, each copy wrapped (AES-KW) by a key derived
 *    with PBKDF2-SHA256 from a secret: one **slot** for the unlock phrase and
 *    one for the recovery code. Changing the phrase re-wraps the phrase slot
 *    only; the recovery code and older locked backups still open.
 *  - Each save encrypts the whole snapshot with a fresh random 96-bit IV, and
 *    passes the envelope's header (everything except the ciphertext) as
 *    additional authenticated data, so a changed header fails to decrypt.
 *
 * Why the two failures are told apart: AES-KW carries its own integrity
 * check, so an unwrap with the wrong secret fails. If the unwrap works but
 * the data then won't decrypt, the secret was right and the record is
 * damaged — which must never be reported as a wrong phrase (people would keep
 * guessing) nor treated as "no data" (it would be written over). The one
 * thing that can't be told apart: damage to the very slot being unlocked
 * reads as a wrong secret, because nothing proves the secret without that
 * slot. The other slot still works, and then reports the damage.
 *
 * A locked backup file (`ikid-export-locked`) is the same sealing of the
 * export document, with the same data key and slots: no `generation`, no
 * record `version` (see `sealExport`, `unlockExport`).
 *
 * The envelope keeps `version` and `generation` in plain text. `version` is
 * set far above any snapshot version, so a build from before the lock reads
 * the record as "saved by a newer version" and leaves it alone instead of
 * starting fresh over it. `generation` is what the cross-tab compare-and-set
 * (and the IndexedDB index) reads; it is in the authenticated header too.
 */

import { LOCKED_EXPORT_FORMAT } from "./backupFileCheck.js";

export { LOCKED_EXPORT_FORMAT };

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * The plain-text `version` of every locked record. Above any snapshot version
 * this project will reach (they count up from 1), so a pre-lock build's
 * classifier calls it `newer`: read-only, never written over.
 */
export const LOCKED_RECORD_VERSION = 1000;

/** Marks a record as a locked envelope rather than a snapshot. */
export const LOCKED_FORMAT = "ikid-locked";

/** The envelope layout this build writes and reads. A higher one is read-only. */
export const ENVELOPE_VERSION = 1;

/** PBKDF2-SHA256 iterations for every new slot (OWASP 2023 guidance). */
export const PBKDF2_ITERATIONS = 600_000;

/**
 * What a stored slot may claim, read back from the envelope rather than
 * assumed, so the count can be raised later. The floor keeps a nonsense value
 * out; the ceiling keeps a tampered one from hanging the page.
 */
export const MIN_READ_ITERATIONS = 1_000;
/** About 15 s of PBKDF2 on a slow phone: a tampered count can't hang the page for minutes. */
export const MAX_READ_ITERATIONS = 10_000_000;

export const MIN_PHRASE_LENGTH = 8;

const SALT_BYTES = 16;
const IV_BYTES = 12;
const DATA_KEY_BITS = 256;
/** AES-KW output for a 256-bit key: the key plus an 8-byte integrity block. */
const WRAPPED_KEY_BYTES = 40;
/** AES-GCM's tag is 16 bytes; even an empty payload has it. */
const MIN_CIPHERTEXT_BYTES = 16;
const KEY_ID_BYTES = 16;

/**
 * Crockford base32: digits and capitals without I, L, O and U, so a code read
 * off paper can't be mistyped as a look-alike (and those four are mapped back
 * on the way in).
 */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 24 characters × 5 bits = 120 bits, shown as six groups of four. */
const CODE_CHARS = 24;
const CODE_GROUP = 4;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** One wrapped copy of the data key. */
export interface KeySlot {
  kdf: "PBKDF2-SHA256";
  iterations: number;
  /** base64, 16 random bytes, new for every wrap. */
  salt: string;
  wrap: "AES-KW";
  /** base64, the data key wrapped by the key derived from this slot's secret. */
  wrappedKey: string;
}

export interface LockedEnvelope {
  /** Plain on purpose: above every snapshot version (see `LOCKED_RECORD_VERSION`). */
  version: number;
  format: typeof LOCKED_FORMAT;
  envVersion: number;
  /** Plain on purpose: the compare-and-set and the IndexedDB index read it. */
  generation: number;
  /**
   * base64, random, fixed for the life of the data key. Not a secret: it
   * lets a tab holding a key tell "another tab re-locked with a new key"
   * (ask again) from "this record is damaged" (read-only).
   */
  keyId: string;
  slots: { phrase: KeySlot; recovery: KeySlot };
  cipher: { alg: "AES-GCM"; iv: string };
  /** base64 of AES-GCM(tagged JSON of the payload), header as AAD. */
  ciphertext: string;
}

/**
 * A locked backup file (`ikid-export-locked`): the export document sealed
 * with the same data key and the same two slots as the locked record, so
 * the phrase it was saved under and the recovery code both open it. No
 * `generation` or record `version`: a file isn't in the compare-and-set,
 * and nothing that reads records ever sees one. See docs/EXPORT-FORMAT.md.
 */
export interface LockedExportFile {
  format: typeof LOCKED_EXPORT_FORMAT;
  envVersion: number;
  keyId: string;
  slots: { phrase: KeySlot; recovery: KeySlot };
  cipher: { alg: "AES-GCM"; iv: string };
  /** base64 of AES-GCM(tagged JSON of the export document), header as AAD. */
  ciphertext: string;
}

type Subtle = typeof globalThis.crypto.subtle;
/** `CryptoKey`, named without the DOM lib (the server typechecks this too). */
type CryptoKeyT = Awaited<ReturnType<Subtle["importKey"]>>;

/**
 * An unlocked data key and the slots that go with it. Held in memory only
 * while Ikid is unlocked; dropping it is what locking means.
 */
export interface LockKey {
  readonly dataKey: CryptoKeyT;
  readonly keyId: string;
  readonly slots: { phrase: KeySlot; recovery: KeySlot };
}

/** Which secret is being offered. */
export type LockSecret = { phrase: string } | { recoveryCode: string };

export type UnlockOutcome<T = unknown> =
  | { ok: true; key: LockKey; payload: T }
  /** The secret didn't open its slot. */
  | { ok: false; reason: "wrongSecret" }
  /** The secret was right (or the key was held), but the data won't decrypt. */
  | { ok: false; reason: "damaged"; error: string }
  /** Written by a newer envelope layout: don't ask for a secret, don't touch it. */
  | { ok: false; reason: "newer"; envVersion: number };

/** What a stored value is, before any secret is asked for. */
export type EnvelopeCheck =
  | { kind: "notLocked" }
  | { kind: "locked"; envelope: LockedEnvelope }
  | { kind: "newer"; envVersion: number }
  | { kind: "damaged"; error: string };

// ---------------------------------------------------------------------------
// Test hook
// ---------------------------------------------------------------------------

let testIterations: number | null = null;

/**
 * Whether this is the test runner. Read through `globalThis` so no bundler
 * substitutes it: in a browser there is no `process`, so a page can never
 * lower the count for the slots it writes.
 */
const inTestRunner = (): boolean => {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return Boolean(env?.VITEST) || env?.NODE_ENV === "test";
};

/**
 * Tests only: write new slots with fewer iterations, so a suite of unlocks
 * runs in milliseconds. `null` restores the production count. Reading always
 * uses whatever the envelope stores. Outside the test runner, nothing below
 * the production count is accepted.
 */
export function setIterationsForTests(n: number | null): void {
  if (n != null && (!Number.isInteger(n) || n < MIN_READ_ITERATIONS || n > MAX_READ_ITERATIONS)) {
    throw new Error(`Test iterations must be an integer from ${MIN_READ_ITERATIONS} to ${MAX_READ_ITERATIONS}.`);
  }
  if (n != null && n < PBKDF2_ITERATIONS && !inTestRunner()) {
    throw new Error(`Fewer than ${PBKDF2_ITERATIONS} iterations are only for tests.`);
  }
  testIterations = n;
}

const newSlotIterations = (): number => testIterations ?? PBKDF2_ITERATIONS;

// ---------------------------------------------------------------------------
// Bytes
// ---------------------------------------------------------------------------

const subtle = (): Subtle => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("This browser can't lock Ikid: it has no Web Crypto.");
  return s;
};

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  // Chunked: spreading a multi-megabyte array into one call overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Strict: anything that isn't padded base64 is `null`, never a guess. */
export function fromBase64(s: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof s !== "string" || s.length % 4 !== 0 || !BASE64.test(s)) return null;
  let bin: string;
  try {
    bin = atob(s);
  } catch {
    return null;
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const utf8 = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;

// ---------------------------------------------------------------------------
// JSON with tagged values
// ---------------------------------------------------------------------------

/**
 * The stored snapshot is a structured clone in IndexedDB, where `Date`s stay
 * `Date`s. Encryption needs bytes, so the snapshot goes through JSON, and
 * values JSON would silently change are tagged instead:
 *
 *   Date              → { "$": "date", "v": ISO string, or null if invalid }
 *   undefined         → { "$": "undefined" }   (kept as an own property)
 *   NaN, ±Infinity, -0 → { "$": "number", "v": "NaN" | "Infinity" | "-Infinity" | "-0" }
 *   an array hole     → { "$": "hole" }        (kept a hole, not `null`)
 *   an object with an own "$" key → { "$": "object", "v": { …its entries } }
 *
 * Objects are rebuilt with `defineProperty`, so an own `__proto__` key comes
 * back as a key rather than setting the prototype.
 *
 * Anything else that isn't plain JSON (a Map, a function, a typed array…) is
 * refused rather than saved in a shape that comes back different.
 */
export function toTaggedJson(value: unknown): string {
  return JSON.stringify(encodeTagged(value, new Set()));
}

export function fromTaggedJson(text: string): unknown {
  return decodeTagged(JSON.parse(text));
}

function encodeTagged(v: unknown, seen: Set<object>): unknown {
  if (v === undefined) return { $: "undefined" };
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") {
    if (Object.is(v, -0)) return { $: "number", v: "-0" };
    return Number.isFinite(v) ? v : { $: "number", v: Number.isNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity" };
  }
  if (v instanceof Date) {
    const t = v.getTime();
    return { $: "date", v: Number.isNaN(t) ? null : v.toISOString() };
  }
  if (typeof v !== "object") throw new TypeError(`Can't save a value of type ${typeof v}.`);
  if (seen.has(v)) throw new TypeError("Can't save a value that refers to itself.");
  seen.add(v);
  try {
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      for (let i = 0; i < v.length; i++) out.push(i in v ? encodeTagged(v[i], seen) : { $: "hole" });
      return out;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(`Can't save a ${(v as object).constructor?.name ?? "non-plain"} object.`);
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) defineEntry(out, k, encodeTagged(x, seen));
    return Object.prototype.hasOwnProperty.call(v, "$") ? { $: "object", v: out } : out;
  } finally {
    seen.delete(v);
  }
}

/** Set an own, ordinary property — `__proto__` included, which `out[k] = x` would not. */
function defineEntry(out: Record<string, unknown>, k: string, x: unknown): void {
  Object.defineProperty(out, k, { value: x, enumerable: true, writable: true, configurable: true });
}

const isHole = (x: unknown): boolean =>
  typeof x === "object" && x !== null && !Array.isArray(x) && (x as Record<string, unknown>).$ === "hole" &&
  Object.keys(x).length === 1;

function decodeTagged(v: unknown): unknown {
  if (Array.isArray(v)) {
    const out: unknown[] = new Array(v.length);
    for (let i = 0; i < v.length; i++) if (!isHole(v[i])) out[i] = decodeTagged(v[i]);
    return out;
  }
  if (v === null || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(o, "$")) return decodeEntries(o);
  switch (o.$) {
    case "date":
      if (o.v === null) return new Date(NaN);
      if (typeof o.v !== "string") throw new TypeError("A saved date is malformed.");
      return new Date(o.v);
    case "undefined":
      return undefined;
    case "hole":
      // Only meaningful as an array element (handled above).
      throw new TypeError("A saved array hole is out of place.");
    case "number":
      if (o.v === "NaN") return NaN;
      if (o.v === "Infinity") return Infinity;
      if (o.v === "-Infinity") return -Infinity;
      if (o.v === "-0") return -0;
      throw new TypeError("A saved number is malformed.");
    case "object":
      if (o.v === null || typeof o.v !== "object" || Array.isArray(o.v)) {
        throw new TypeError("A saved object is malformed.");
      }
      return decodeEntries(o.v as Record<string, unknown>);
    default:
      throw new TypeError(`Unknown saved value tag ${JSON.stringify(o.$)}.`);
  }
}

function decodeEntries(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) defineEntry(out, k, decodeTagged(x));
  return out;
}

// ---------------------------------------------------------------------------
// Phrase and recovery code
// ---------------------------------------------------------------------------

/** The same phrase typed on two keyboards can differ in Unicode form; NFC makes it one. */
const normalizePhrase = (phrase: string): string => phrase.normalize("NFC");

/** `null` if the phrase is acceptable, otherwise what to tell the person. */
export function phraseProblem(phrase: string): string | null {
  return [...normalizePhrase(phrase)].length >= MIN_PHRASE_LENGTH ? null : `At least ${MIN_PHRASE_LENGTH} characters.`;
}

/** A new recovery code: 120 random bits, `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`. */
export function newRecoveryCode(): string {
  // 15 bytes = 120 bits = 24 five-bit characters, no modulo bias.
  const bytes = randomBytes(15);
  let bits = 0;
  let acc = 0;
  let raw = "";
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      raw += CODE_ALPHABET[(acc >> bits) & 31];
    }
    acc &= (1 << bits) - 1;
  }
  return formatRecoveryCode(raw)!;
}

/**
 * What was typed, as the 24 characters the code is: case, spaces, dashes and
 * dots ignored; O read as 0, I and L as 1. `null` if it can't be a code.
 */
/** Typed code characters as the code's own: upper case, separators gone, look-alikes mapped. */
const codeChars = (input: string): string =>
  input
    .toUpperCase()
    .replace(/[\s\-_.\u2010-\u2015\u2212]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");

export function normalizeRecoveryCode(input: string): string | null {
  const s = codeChars(input);
  if (s.length !== CODE_CHARS) return null;
  for (const c of s) if (!CODE_ALPHABET.includes(c)) return null;
  return s;
}

/** The friendly, grouped form of a code (normalising it first). */
export function formatRecoveryCode(input: string): string | null {
  const s = normalizeRecoveryCode(input);
  if (!s) return null;
  const groups: string[] = [];
  for (let i = 0; i < s.length; i += CODE_GROUP) groups.push(s.slice(i, i + CODE_GROUP));
  return groups.join("-");
}

// ---------------------------------------------------------------------------
// Keys and slots
// ---------------------------------------------------------------------------

async function deriveWrappingKey(secret: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKeyT> {
  const s = subtle();
  const base = await s.importKey("raw", utf8(secret), "PBKDF2", false, ["deriveKey"]);
  return s.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base,
    { name: "AES-KW", length: 256 },
    false,
    ["wrapKey", "unwrapKey"],
  ) as Promise<CryptoKeyT>;
}

/** Wrap an (extractable) data key for a secret. Also returns the wrapping key, for `createLock`. */
async function makeSlot(dataKey: CryptoKeyT, secret: string): Promise<{ slot: KeySlot; kek: CryptoKeyT }> {
  const salt = randomBytes(SALT_BYTES);
  const iterations = newSlotIterations();
  const kek = await deriveWrappingKey(secret, salt, iterations);
  const wrapped = new Uint8Array(await subtle().wrapKey("raw", dataKey, kek, "AES-KW"));
  return { slot: { kdf: "PBKDF2-SHA256", iterations, salt: toBase64(salt), wrap: "AES-KW", wrappedKey: toBase64(wrapped) }, kek };
}

function unwrapDataKey(wrapped: Uint8Array<ArrayBuffer>, kek: CryptoKeyT, extractable: boolean): Promise<CryptoKeyT> {
  return subtle().unwrapKey(
    "raw", wrapped, kek, "AES-KW", { name: "AES-GCM", length: DATA_KEY_BITS }, extractable, ["encrypt", "decrypt"],
  ) as Promise<CryptoKeyT>;
}

/**
 * The data key from a slot, or `null` when the secret doesn't open it.
 * Non-extractable unless `extractable` — only a phrase change asks, to wrap
 * it again, and drops that copy straight after.
 */
async function openSlot(slot: KeySlot, secret: string, extractable = false): Promise<CryptoKeyT | null> {
  const salt = fromBase64(slot.salt)!;
  const wrapped = fromBase64(slot.wrappedKey)!;
  const kek = await deriveWrappingKey(secret, salt, slot.iterations);
  try {
    return await unwrapDataKey(wrapped, kek, extractable);
  } catch {
    // AES-KW's integrity check failed: this secret didn't wrap this key.
    return null;
  }
}

function secretFor(secret: LockSecret): { slot: "phrase" | "recovery"; value: string } | null {
  if ("phrase" in secret) return { slot: "phrase", value: normalizePhrase(secret.phrase) };
  const code = normalizeRecoveryCode(secret.recoveryCode);
  return code ? { slot: "recovery", value: code } : null;
}

/**
 * Turn the lock on: a new data key, its two slots, and the recovery code to
 * show once. Throws if the phrase is too short.
 */
export async function createLock(phrase: string): Promise<{ key: LockKey; recoveryCode: string }> {
  const problem = phraseProblem(phrase);
  if (problem) throw new Error(problem);
  // Extractable only long enough to be wrapped into its two slots; the key
  // kept is unwrapped from the phrase slot, non-extractable. No exportKey.
  const fresh = (await subtle().generateKey(
    { name: "AES-GCM", length: DATA_KEY_BITS }, true, ["encrypt", "decrypt"],
  )) as CryptoKeyT;
  const recoveryCode = newRecoveryCode();
  const [phraseSlot, recoverySlot] = await Promise.all([
    makeSlot(fresh, normalizePhrase(phrase)),
    makeSlot(fresh, normalizeRecoveryCode(recoveryCode)!),
  ]);
  const dataKey = await unwrapDataKey(fromBase64(phraseSlot.slot.wrappedKey)!, phraseSlot.kek, false);
  return {
    key: { dataKey, keyId: toBase64(randomBytes(KEY_ID_BYTES)), slots: { phrase: phraseSlot.slot, recovery: recoverySlot.slot } },
    recoveryCode,
  };
}

/**
 * A new unlock phrase for the same data key: only the phrase slot changes.
 * The recovery code keeps working, and so do locked backups made earlier
 * (with the phrase they were made under, or the code).
 *
 * Needs the current phrase or the recovery code: the held key can't be
 * wrapped (it is non-extractable), so a temporary extractable copy is
 * unwrapped from that secret's slot, wrapped for the new phrase, and
 * dropped. `null` when the secret doesn't open its slot. Throws if the new
 * phrase is too short. Re-seal the payload with the key returned: the slots
 * are part of what each save authenticates.
 */
export async function changePhrase(key: LockKey, currentSecret: LockSecret, newPhrase: string): Promise<LockKey | null> {
  const problem = phraseProblem(newPhrase);
  if (problem) throw new Error(problem);
  const s = secretFor(currentSecret);
  if (!s) return null;
  const copy = await openSlot(key.slots[s.slot], s.value, true);
  if (!copy) return null;
  const { slot: phrase } = await makeSlot(copy, normalizePhrase(newPhrase));
  return { ...key, slots: { ...key.slots, phrase } };
}

/**
 * Whether `typed` is the last four characters of `code`, read as leniently
 * as a whole code is (case, spaces, dashes and look-alikes ignored) — the
 * "type the last 4 characters" check before the lock turns on.
 */
export function recoveryCodeEndsWith(code: string, typed: string): boolean {
  const full = normalizeRecoveryCode(code);
  const end = codeChars(typed);
  return full != null && end.length === CODE_GROUP && full.endsWith(end);
}

/** Whether a secret opens this key's slot — for "type your current phrase" checks. */
export async function secretOpens(key: LockKey, secret: LockSecret): Promise<boolean> {
  const s = secretFor(secret);
  if (!s) return false;
  return (await openSlot(key.slots[s.slot], s.value)) != null;
}

// ---------------------------------------------------------------------------
// Envelope
// ---------------------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Cheap: does this stored value claim to be a locked envelope? */
export function isLockedEnvelope(raw: unknown): boolean {
  return isObject(raw) && raw.format === LOCKED_FORMAT;
}

function slotProblem(v: unknown): string | null {
  if (!isObject(v)) return "a key slot is missing";
  if (v.kdf !== "PBKDF2-SHA256" || v.wrap !== "AES-KW") return "a key slot uses an unknown method";
  const it = v.iterations;
  if (typeof it !== "number" || !Number.isInteger(it) || it < MIN_READ_ITERATIONS || it > MAX_READ_ITERATIONS) {
    return "a key slot has an impossible iteration count";
  }
  if (fromBase64(v.salt)?.length !== SALT_BYTES) return "a key slot's salt is malformed";
  if (fromBase64(v.wrappedKey)?.length !== WRAPPED_KEY_BYTES) return "a key slot's wrapped key is malformed";
  return null;
}

/** What every sealed value (a record or a file) must have; `null` when it has it. */
function sealedProblem(e: Record<string, unknown>): string | null {
  if (fromBase64(e.keyId)?.length !== KEY_ID_BYTES) return "no key id";
  if (!isObject(e.slots)) return "no key slots";
  const p = slotProblem(e.slots.phrase) ?? slotProblem(e.slots.recovery);
  if (p) return p;
  if (!isObject(e.cipher) || e.cipher.alg !== "AES-GCM" || fromBase64(e.cipher.iv)?.length !== IV_BYTES) {
    return "no usable IV";
  }
  const ct = fromBase64(e.ciphertext);
  if (!ct || ct.length < MIN_CIPHERTEXT_BYTES) return "no ciphertext";
  return null;
}

/** The layout version, checked first: a newer one is never judged, a missing one is damage. */
function layoutCheck(e: Record<string, unknown>, what: string): { kind: "newer"; envVersion: number } | { kind: "damaged"; error: string } | null {
  const envVersion = e.envVersion;
  if (typeof envVersion !== "number" || !Number.isInteger(envVersion) || envVersion < 1) {
    return { kind: "damaged", error: `The ${what} has no layout version.` };
  }
  if (envVersion > ENVELOPE_VERSION) return { kind: "newer", envVersion };
  return null;
}

/**
 * What a stored value is, without any secret. A newer layout is reported
 * before anything else is checked — this build can't judge it — and a
 * malformed one is `damaged`, so neither is ever asked for a phrase.
 */
export function inspectEnvelope(raw: unknown): EnvelopeCheck {
  if (!isLockedEnvelope(raw)) return { kind: "notLocked" };
  const e = raw as Record<string, unknown>;
  const layout = layoutCheck(e, "locked data");
  if (layout) return layout;
  const damaged = (why: string): EnvelopeCheck => ({ kind: "damaged", error: `The locked data is malformed: ${why}.` });
  if (typeof e.version !== "number") return damaged("no record version");
  const g = e.generation;
  if (typeof g !== "number" || !Number.isInteger(g) || g < 0) return damaged("no generation");
  const p = sealedProblem(e);
  if (p) return damaged(p);
  return { kind: "locked", envelope: raw as unknown as LockedEnvelope };
}

/**
 * The bytes authenticated alongside the ciphertext: every field but the
 * ciphertext itself, keys sorted at every level, so the same header always
 * gives the same bytes and any change — an added field included — fails.
 */
function headerBytes(envelope: Record<string, unknown>): Uint8Array<ArrayBuffer> {
  const { ciphertext: _omit, ...header } = envelope;
  void _omit;
  return utf8(canonicalJson(header));
}

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (isObject(v)) {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** Seal `payload` with the key, after `header` (which gains the key id, slots and a fresh IV). */
async function sealWith<H extends Record<string, unknown>>(
  key: LockKey, payload: unknown, header: H,
): Promise<H & Pick<LockedEnvelope, "keyId" | "slots" | "cipher" | "ciphertext">> {
  const plain = utf8(toTaggedJson(payload));
  const iv = randomBytes(IV_BYTES);
  const full = { ...header, keyId: key.keyId, slots: key.slots, cipher: { alg: "AES-GCM" as const, iv: toBase64(iv) } };
  const ct = await subtle().encrypt(
    { name: "AES-GCM", iv, additionalData: headerBytes(full) },
    key.dataKey,
    plain,
  );
  return { ...full, ciphertext: toBase64(new Uint8Array(ct)) };
}

/**
 * Encrypt a payload (the snapshot) under the key, as the record to store.
 * A fresh IV every time: AES-GCM with a repeated IV under one key leaks.
 */
export async function seal(key: LockKey, payload: unknown, generation: number): Promise<LockedEnvelope> {
  return sealWith(key, payload, {
    version: LOCKED_RECORD_VERSION,
    format: LOCKED_FORMAT as typeof LOCKED_FORMAT,
    envVersion: ENVELOPE_VERSION,
    generation,
  });
}

/** Decrypt a checked sealed value with a key; `damaged` for anything but success. */
async function openSealed<T>(
  key: LockKey, env: { keyId: string; slots: LockKey["slots"]; cipher: { iv: string }; ciphertext: string },
): Promise<UnlockOutcome<T>> {
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt(
      {
        name: "AES-GCM",
        iv: fromBase64(env.cipher.iv)!,
        additionalData: headerBytes(env as unknown as Record<string, unknown>),
      },
      key.dataKey,
      fromBase64(env.ciphertext)!,
    );
  } catch {
    return { ok: false, reason: "damaged", error: "The locked data doesn't match its check." };
  }
  let payload: T;
  try {
    payload = fromTaggedJson(new TextDecoder("utf-8", { fatal: true }).decode(plain)) as T;
  } catch (e) {
    return { ok: false, reason: "damaged", error: `The unlocked data isn't readable: ${(e as Error)?.message ?? e}` };
  }
  return { ok: true, key: { ...key, keyId: env.keyId, slots: env.slots }, payload };
}

/**
 * Decrypt with a key already held. `damaged` covers both a changed header and
 * changed ciphertext. On success the key comes back carrying the envelope's
 * slots — authenticated by the decrypt — so a phrase changed in another tab
 * is kept rather than undone by this tab's next save.
 */
export async function openWithKey<T = unknown>(key: LockKey, raw: unknown): Promise<UnlockOutcome<T>> {
  const check = inspectEnvelope(raw);
  if (check.kind === "notLocked") return { ok: false, reason: "damaged", error: "This isn't locked data." };
  if (check.kind === "newer") return { ok: false, reason: "newer", envVersion: check.envVersion };
  if (check.kind === "damaged") return { ok: false, reason: "damaged", error: check.error };
  return openSealed<T>(key, check.envelope);
}

/** Open a slot of a checked sealed value with a secret, then the value: `wrongSecret` only when the slot won't open. */
async function unlockSealed<T>(
  env: { keyId: string; slots: LockKey["slots"]; cipher: { iv: string }; ciphertext: string }, secret: LockSecret,
): Promise<UnlockOutcome<T>> {
  const s = secretFor(secret);
  // A code that can't be a code (wrong length, a letter not in the alphabet)
  // is simply wrong; no need to run the KDF on it.
  if (!s) return { ok: false, reason: "wrongSecret" };
  const dataKey = await openSlot(env.slots[s.slot], s.value);
  if (!dataKey) return { ok: false, reason: "wrongSecret" };
  return openSealed<T>({ dataKey, keyId: env.keyId, slots: env.slots }, env);
}

/**
 * Unlock with a phrase or a recovery code. `wrongSecret` only when the slot
 * won't open; everything after that is `damaged`.
 */
export async function unlock<T = unknown>(raw: unknown, secret: LockSecret): Promise<UnlockOutcome<T>> {
  const check = inspectEnvelope(raw);
  if (check.kind === "notLocked") return { ok: false, reason: "damaged", error: "This isn't locked data." };
  if (check.kind === "newer") return { ok: false, reason: "newer", envVersion: check.envVersion };
  if (check.kind === "damaged") return { ok: false, reason: "damaged", error: check.error };
  return unlockSealed<T>(check.envelope, secret);
}

// ---------------------------------------------------------------------------
// Locked backup files
// ---------------------------------------------------------------------------

/** Cheap: does this value claim to be a locked backup file? */
export function isLockedExportFile(raw: unknown): boolean {
  return isObject(raw) && raw.format === LOCKED_EXPORT_FORMAT;
}

export type LockedExportCheck =
  | { kind: "notLocked" }
  | { kind: "locked"; file: LockedExportFile }
  | { kind: "newer"; envVersion: number }
  | { kind: "damaged"; error: string };

/** What a backup file is, without any secret: as `inspectEnvelope`, for files. */
export function inspectLockedExport(raw: unknown): LockedExportCheck {
  if (!isLockedExportFile(raw)) return { kind: "notLocked" };
  const e = raw as Record<string, unknown>;
  const layout = layoutCheck(e, "locked backup");
  if (layout) return layout;
  const p = sealedProblem(e);
  if (p) return { kind: "damaged", error: `The locked backup is malformed: ${p}.` };
  return { kind: "locked", file: raw as unknown as LockedExportFile };
}

/**
 * A locked backup file of `doc` (the export document), with the key held
 * while unlocked. Same data key, same slots as the locked record — the
 * slots this page last opened and authenticated — so whatever opens Ikid
 * now opens the file, and the recovery code always does.
 */
export async function sealExport(key: LockKey, doc: unknown): Promise<LockedExportFile> {
  return sealWith(key, doc, { format: LOCKED_EXPORT_FORMAT as typeof LOCKED_EXPORT_FORMAT, envVersion: ENVELOPE_VERSION });
}

/**
 * Open a locked backup file with the phrase it was saved under or the
 * recovery code. On success: the export document inside, and the file's
 * key — what a browser with no lock of its own adopts, so the restored data
 * is locked the same way. `wrongSecret` only when the slot won't open.
 */
export async function unlockExport<T = unknown>(raw: unknown, secret: LockSecret): Promise<UnlockOutcome<T>> {
  const check = inspectLockedExport(raw);
  if (check.kind === "notLocked") return { ok: false, reason: "damaged", error: "This isn't a locked backup." };
  if (check.kind === "newer") return { ok: false, reason: "newer", envVersion: check.envVersion };
  if (check.kind === "damaged") return { ok: false, reason: "damaged", error: check.error };
  return unlockSealed<T>(check.file, secret);
}
