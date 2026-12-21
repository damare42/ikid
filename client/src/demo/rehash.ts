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
import { uniqueHash } from "@engine/dedupe.js";
import { MANUAL_HASH_PREFIX, recoverTransactionHash } from "@engine/hashRecovery.js";

// The recovery itself is shared with restore (a backup exported by the old
// build has the same stand-in hashes), so it lives in the engine.
export { legacyBrowserDigest, legacyTransactionHash } from "@engine/hashRecovery.js";

type Rows = Record<string, unknown>[];

// A bad date must not throw: a failed migration opens the data read-only.
const ymd = (d: unknown): string =>
  d instanceof Date
    ? (Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10))
    : String(d ?? "").slice(0, 10);

export function rehashTransactions(store: Record<string, unknown>): Record<string, unknown> {
  const txns = (store.transaction ?? []) as Rows;
  const merchants = (store.merchant ?? []) as Rows;
  const merchantName = new Map(merchants.map((m) => [m.id, String(m.name ?? "")]));

  const used = new Set<string>();
  for (const t of txns) {
    if (typeof t.hash === "string" && t.hash.startsWith(MANUAL_HASH_PREFIX)) used.add(t.hash);
  }

  const order = [...txns.keys()].sort((a, b) => Number(txns[a].id) - Number(txns[b].id));
  const next: Rows = [...txns];
  for (const i of order) {
    const t = txns[i];
    const old = typeof t.hash === "string" ? t.hash : "";
    if (old.startsWith(MANUAL_HASH_PREFIX)) continue;
    const fresh = recoverTransactionHash({
      date: ymd(t.date),
      amount: Number(t.amount),
      description: String(t.description ?? ""),
      merchant: t.merchantId != null ? merchantName.get(t.merchantId) ?? null : null,
      accountId: t.accountId == null ? null : Number(t.accountId),
      hash: old,
    });
    next[i] = { ...t, hash: uniqueHash(fresh, used) };
  }
  return { ...store, transaction: next };
}
