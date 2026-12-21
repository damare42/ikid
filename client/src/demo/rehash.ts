/**
 * Snapshot migration 1 → 2: give every stored transaction its real SHA-256
 * duplicate hash.
 *
 * Until version 2 the browser build hashed with a stand-in for `node:crypto`
 * (an FNV/xorshift mix written for generated demo rows), so a transaction
 * saved here had a different hash from the same transaction on the server.
 * Re-importing a statement then missed every duplicate, and a backup moved
 * between the browser and the installed app didn't recognise rows it already
 * held. `dedupe.ts` now computes real SHA-256 in both places; this brings the
 * stored rows in line.
 *
 * The hash covers the merchant name as it was at import time, which the store
 * doesn't keep: merchants are renamed by brand aliases and merges afterwards.
 * Rehashing from today's merchant name would quietly break duplicate detection
 * for exactly those rows. So the old hash is used to recover the original
 * input: each plausible merchant name is run through the old function, and the
 * one that reproduces the stored hash is the one that was used. The same input
 * then goes through SHA-256.
 *
 * Kept as they are: anything after the first `:` (the `:dup-…` mark on a row
 * the user chose to "import anyway", or the server's `:manual-…`), and manual
 * entries' `demo-manual-…` keys, which are unique ids rather than
 * fingerprints. Hashes stay unique across the table — import and restore both
 * treat a known hash as "already have it".
 */
import { extractMerchant } from "@engine/categorization.js";
import { transactionHash, uniqueHash } from "@engine/dedupe.js";

type Rows = Record<string, unknown>[];

/**
 * The digest the browser build used before version 2, frozen here only to
 * recognise hashes it wrote. Not SHA-256 and not for anything else.
 */
export function legacyBrowserDigest(input: string): string {
  const OFFSET = 0xcbf29ce4n;
  const PRIME = 0x01000193n;
  const MASK = (1n << 64n) - 1n;
  const lanes: string[] = [];
  for (let seed = 0; seed < 4; seed++) {
    let h = (OFFSET + BigInt(seed) * 0x9e3779b97f4a7c15n) & MASK;
    for (let i = 0; i < input.length; i++) {
      h ^= BigInt(input.charCodeAt(i));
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

// A bad date must not throw: a failed migration opens the data read-only.
const ymd = (d: unknown): string =>
  d instanceof Date
    ? (Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10))
    : String(d ?? "").slice(0, 10);

const MANUAL_PREFIX = "demo-manual-";

export function rehashTransactions(store: Record<string, unknown>): Record<string, unknown> {
  const txns = (store.transaction ?? []) as Rows;
  const merchants = (store.merchant ?? []) as Rows;
  const merchantName = new Map(merchants.map((m) => [m.id, String(m.name ?? "")]));

  const used = new Set<string>();
  for (const t of txns) {
    if (typeof t.hash === "string" && t.hash.startsWith(MANUAL_PREFIX)) used.add(t.hash);
  }

  const order = [...txns.keys()].sort((a, b) => Number(txns[a].id) - Number(txns[b].id));
  const next: Rows = [...txns];
  for (const i of order) {
    const t = txns[i];
    const old = typeof t.hash === "string" ? t.hash : "";
    if (old.startsWith(MANUAL_PREFIX)) continue;

    const colon = old.indexOf(":");
    const base = colon < 0 ? old : old.slice(0, colon);
    const suffix = colon < 0 ? "" : old.slice(colon);

    const description = String(t.description ?? "");
    const fields = {
      date: ymd(t.date),
      amount: Number(t.amount),
      description,
      accountId: t.accountId == null ? null : Number(t.accountId),
    };
    const extracted = extractMerchant(description);
    const stored = t.merchantId != null ? merchantName.get(t.merchantId) : undefined;
    const candidates = [extracted, ...(stored != null ? [stored] : []), null];

    let fresh: string | null = null;
    for (const merchant of candidates) {
      const h = transactionHash({ ...fields, merchant });
      // Already SHA-256 (say, restored from an installed app's backup).
      if (h === base || legacyTransactionHash({ ...fields, merchant }) === base) {
        fresh = h;
        break;
      }
    }
    // Not recognisable (edited since import, or written by something else):
    // hash it the way an import preview will, so a re-import still matches.
    fresh ??= transactionHash({ ...fields, merchant: extracted });

    next[i] = { ...t, hash: uniqueHash(fresh + suffix, used) };
  }
  return { ...store, transaction: next };
}
