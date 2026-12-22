import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * Deterministic duplicate-detection hash (format v2).
 *
 * Two transactions are duplicates only when ALL of these match exactly:
 *   date · amount · normalized description · normalized merchant · account.
 *
 * Reference numbers are deliberately NOT part of the key — banks fill them
 * inconsistently (running IDs, balances, blanks), which caused both missed and
 * false duplicates. Description and merchant together define what the charge
 * is; date + amount + account define when and where. That's the identity.
 *
 * The digest is SHA-256 of the UTF-8 text, from `@noble/hashes` rather than
 * `node:crypto`, so the server and the browser version run this exact module
 * and get the same answer — the same statement is a duplicate in both, and a
 * backup moved between them still recognises what it already holds. It stays
 * synchronous, which `crypto.subtle` would not.
 */
export const HASH_VERSION = "2";

/** Upper-case, single-spaced, trimmed: how descriptions and merchants are compared. */
export function normalizeText(s: string | null | undefined): string {
  return (s ?? "").toUpperCase().replace(/\s+/g, " ").trim();
}
const norm = normalizeText;

export function transactionHash(input: {
  date: string; // YYYY-MM-DD
  amount: number;
  description: string;
  merchant?: string | null;
  accountId?: number | null;
}): string {
  const parts = [
    input.date,
    input.amount.toFixed(2),
    norm(input.description),
    norm(input.merchant),
    input.accountId != null ? String(input.accountId) : "",
  ];
  return bytesToHex(sha256(utf8ToBytes(parts.join("|"))));
}

/**
 * `hash`, or `hash:dup-<n>` if it's already in `used` — then records it.
 * For re-hashing stored rows: two rows the new key can't tell apart are both
 * kept, and the suffix uses the same `:dup-` marker as "import anyway", so
 * "Find possible duplicates" shows them together.
 */
export function uniqueHash(hash: string, used: Set<string>): string {
  let h = hash;
  if (used.has(h)) {
    let n = 2;
    while (used.has(`${hash}:dup-${n}`)) n++;
    h = `${hash}:dup-${n}`;
  }
  used.add(h);
  return h;
}
