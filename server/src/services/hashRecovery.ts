/**
 * Recovering real duplicate hashes from ones the old browser build wrote.
 *
 * Until snapshot version 2 the browser build hashed with a stand-in for
 * `node:crypto` (an FNV/xorshift mix written for generated demo rows), so a
 * transaction saved there had a different hash from the same transaction on
 * the server. Those hashes live on in two places: browser storage that hasn't
 * been opened since (fixed by the snapshot migration, client/src/demo/rehash.ts)
 * and JSON backups exported by that build (fixed on restore, in both the
 * browser and the installed app). Both use this module, so they agree.
 *
 * The hash covers the merchant name as it was at import time, which isn't
 * kept: merchants are renamed by brand aliases and merges afterwards.
 * Rehashing from today's merchant name would quietly break duplicate detection
 * for exactly those rows. So the old hash is used to recover the original
 * input: each plausible merchant name is run through the old function, and the
 * one that reproduces the stored hash is the one that was used. The same input
 * then goes through SHA-256.
 *
 * Kept as they are: anything after the first `:` (the `:dup-…` mark on a row
 * the user chose to "import anyway", or the server's `:manual-…`), and manual
 * entries' `demo-manual-…` keys, which are unique ids rather than
 * fingerprints.
 *
 * Pure: no I/O, runs in the browser and on the server.
 */
import { extractMerchant } from "./categorization.js";
import { transactionHash, uniqueHash } from "./dedupe.js";

/** Manual entries in the browser version: a unique id, not a fingerprint. */
export const MANUAL_HASH_PREFIX = "demo-manual-";

/**
 * The digest the browser build used before version 2, frozen here only to
 * recognise hashes it wrote. Not SHA-256 and not for anything else.
 */
export function legacyBrowserDigest(input: string): string {
  // Fed from backup files: work on the UTF-16 code units of a real string
  // (split("") yields code units, as charCodeAt does), whatever the file held.
  const codes = String(input).split("").map((c) => BigInt(c.charCodeAt(0)));
  const OFFSET = 0xcbf29ce4n;
  const PRIME = 0x01000193n;
  const MASK = (1n << 64n) - 1n;
  const lanes: string[] = [];
  for (let seed = 0; seed < 4; seed++) {
    let h = (OFFSET + BigInt(seed) * 0x9e3779b97f4a7c15n) & MASK;
    for (const code of codes) {
      h ^= code;
      h = (h * PRIME) & MASK;
      h ^= h >> 29n;
    }
    lanes.push(h.toString(16).padStart(16, "0"));
  }
  return lanes.join("");
}

/** dedupe.ts's key, fed to the old digest. Mirrors `transactionHash` exactly. */
export function legacyTransactionHash(input: Parameters<typeof transactionHash>[0]): string {
  const norm = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  return legacyBrowserDigest(
    [
      input.date,
      input.amount.toFixed(2),
      norm(input.description),
      norm(input.merchant),
      input.accountId != null ? String(input.accountId) : "",
    ].join("|"),
  );
}

export interface StoredTransaction {
  /** YYYY-MM-DD; "" when the stored date is unusable. */
  date: string;
  amount: number;
  description: string;
  /** The merchant's name as stored now, which may differ from import time. */
  merchant: string | null;
  accountId: number | null;
  hash: string;
}

/**
 * The SHA-256 hash (with the original suffix) this row should have. Recovers
 * the import-time merchant from an old browser hash when it can; otherwise
 * hashes the way an import preview will, so a re-import still matches. Manual
 * keys come back unchanged. Doesn't make the result unique — see
 * `uniqueHash`.
 */
export function recoverTransactionHash(t: StoredTransaction): string {
  const old = t.hash;
  if (old.startsWith(MANUAL_HASH_PREFIX)) return old;

  const colon = old.indexOf(":");
  const base = colon < 0 ? old : old.slice(0, colon);
  const suffix = colon < 0 ? "" : old.slice(colon);

  const fields = { date: t.date, amount: t.amount, description: t.description, accountId: t.accountId };
  const extracted = extractMerchant(t.description);
  const candidates = [extracted, ...(t.merchant != null ? [t.merchant] : []), null];

  for (const merchant of candidates) {
    const h = transactionHash({ ...fields, merchant });
    // Already SHA-256 (say, restored from an installed app's backup).
    if (h === base || legacyTransactionHash({ ...fields, merchant }) === base) return h + suffix;
  }
  // Not recognisable (edited since import, or written by something else).
  return transactionHash({ ...fields, merchant: extracted }) + suffix;
}

/**
 * Whether a backup may hold the old browser build's hashes: a version-1 file
 * written by the browser version. Both digests are 64 hex characters, so the
 * file's origin is the only reliable tell. Files from version 2 on, and every
 * file from the installed app, have SHA-256 hashes.
 */
export function mayHoldLegacyHashes(doc: { version: number; appVersion?: string }): boolean {
  return doc.version < 2 && doc.appVersion === "browser";
}

/**
 * Decides the hash each transaction in a backup is restored under, or `null`
 * when the store already holds it (a duplicate, skipped).
 *
 * Normally that's the hash in the file, as it always was. A file from the old
 * browser build (`legacy`) is different: its hashes aren't SHA-256, and kept
 * as they are they'd never match the same statement imported again, so every
 * row would be added twice. Those rows go through `recoverTransactionHash`
 * against the account they are restored into, since that's what an import
 * into this store hashes with. Two rows of one file that recover to the same
 * hash are both kept (the second gets a `:dup-` mark, as in the snapshot
 * migration); a recovered hash the store held before the restore is a
 * duplicate.
 */
export function restoreHasher(existing: Iterable<string>, legacy: boolean) {
  const held = new Set(existing);
  const used = new Set(held);
  return (t: StoredTransaction): string | null => {
    if (!legacy || t.hash.startsWith(MANUAL_HASH_PREFIX)) {
      if (used.has(t.hash)) return null;
      used.add(t.hash);
      return t.hash;
    }
    const fresh = recoverTransactionHash(t);
    if (held.has(fresh)) return null;
    return uniqueHash(fresh, used);
  };
}
