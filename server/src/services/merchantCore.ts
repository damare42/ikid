/**
 * Merchant normalization — the pure half.
 *
 * Collapses variants of one merchant ("IPIC", "Ipic Atlanta" → "IPIC";
 * "WM Supercenter"/"Wal-Mart" → "Walmart"; "Maleda Market"/"Maleda" → the
 * spelling you see most) using a brand table plus a generic word-prefix rule.
 *
 * Split out of merchantService.ts so the hosted demo can run it: that module
 * imports Prisma, and the demo build fails outright if server database code
 * reaches the bundle. Same `*Core` pattern as healthCore and duplicateCore.
 */
/**
 * The key a remembered merge is stored and looked up under.
 *
 * Shared by the writer (mergeMerchants) and the reader (upsertByName) on
 * purpose. If those two ever disagreed about case or whitespace, nothing would
 * error — the lookup would simply miss, the merchant would be recreated, and
 * the merge would appear to come undone on the next import. Which is exactly
 * the bug this whole mechanism exists to fix, so it is not left to two
 * independent `.trim().toUpperCase()` calls staying in sync by luck.
 */
export function aliasKey(name: string): string {
  return name.trim().toUpperCase().replace(/\s+/g, " ");
}

const BRAND_ALIASES: [RegExp, string][] = [
  [/^(WM SUPERCENTER|WAL-?MART)/i, "Walmart"],
  [/^(SAMS? ?CLUB|SAM'S)/i, "Sam's Club"],
  [/^PUBLIX/i, "Publix"],
  [/^KROGER/i, "Kroger"],
  [/^ZARA/i, "Zara"],
  [/^IPIC/i, "IPIC"],
  [/^STARBUCKS/i, "Starbucks"],
  [/^DUNKIN/i, "Dunkin"],
  [/^CHEVRON/i, "Chevron"],
  [/^SHELL( OIL)?\b/i, "Shell"],
  [/^EXXON/i, "Exxon"],
  [/^TARGET/i, "Target"],
  [/^(AMAZON|AMZN)/i, "Amazon"],
  [/^COSTCO/i, "Costco"],
  [/^CVS/i, "CVS"],
  [/^WALGREENS/i, "Walgreens"],
  [/^T-?MOBILE/i, "T-Mobile"],
  [/^NETFLIX/i, "Netflix"],
  [/^SPOTIFY/i, "Spotify"],
  [/^APPLE\.?COM/i, "Apple"],
  [/^GEORGIA POWER/i, "Georgia Power"],
  [/^STATE FARM/i, "State Farm"],
  [/^MALEDA MARKET/i, "Maleda Market"],
  [/^ALDI/i, "Aldi"],
  [/^(DOORDASH|DD \*)/i, "DoorDash"],
  [/^UBER EATS/i, "Uber Eats"],
  [/^CHIPOTLE/i, "Chipotle"],
  [/^CHICK-?FIL-?A/i, "Chick-fil-A"],
  [/^HOME DEPOT/i, "Home Depot"],
  [/^(XFINITY|COMCAST)/i, "Xfinity"],
  [/^ROSS (STORES|DRESS)/i, "Ross"],
  [/^T\.?J\.? ?MAXX/i, "TJ Maxx"],
];

/** Map a merchant name to its canonical brand name (or itself). */
export function canonicalMerchantName(name: string): string {
  const trimmed = name.trim();
  for (const [re, canon] of BRAND_ALIASES) if (re.test(trimmed)) return canon;
  return trimmed;
}

export interface MerchantRow {
  id: number;
  name: string;
  /** How many transactions carry this name. Drives which spelling wins. */
  transactionCount?: number;
}

/**
 * Pure grouping: returns target-name -> merchant ids to merge into it.
 * Pass 1: brand aliases. Pass 2: word-prefix rule — "Publix Decatur" merges
 * into "Publix" when a merchant with that shorter name (≥4 chars) exists.
 * Only groups that actually change something are returned.
 *
 * The group's *name* is then the spelling that appears on the most
 * transactions, not the shortest one. Shortest is what the prefix rule uses to
 * decide things belong together, which is a different question from what to
 * call the result: "Maleda Market" on ninety receipts and "Maleda" on three is
 * one shop, and the name worth keeping is the one you would recognise. Ties
 * fall back to the shorter name, so the outcome never depends on row order.
 */
export function computeMerchantGroups(merchants: MerchantRow[]): Map<string, number[]> {
  const canonical = new Map<number, string>();
  for (const m of merchants) canonical.set(m.id, canonicalMerchantName(m.name));

  // Word-prefix pass against the set of canonical names
  const names = [...new Set(canonical.values())].sort((a, b) => a.length - b.length);
  const finalName = new Map<number, string>();
  for (const m of merchants) {
    const cur = canonical.get(m.id)!;
    let target = cur;
    for (const candidate of names) {
      if (candidate.length >= 4 && candidate.length < target.length &&
          target.toUpperCase().startsWith(candidate.toUpperCase() + " ")) {
        target = candidate;
        break; // names sorted shortest-first, so first hit is the shortest
      }
    }
    finalName.set(m.id, target);
  }

  const byKey = new Map<string, number[]>();
  for (const m of merchants) {
    const key = finalName.get(m.id)!;
    const list = byKey.get(key) ?? [];
    list.push(m.id);
    byKey.set(key, list);
  }

  const groups = new Map<string, number[]>();
  for (const [key, ids] of byKey) {
    const members = ids.map((id) => merchants.find((m) => m.id === id)!);

    // A brand rule fired, so the key is a real brand name ("Walmart") that no
    // member may actually be spelled as. Keep it: picking the most-used member
    // instead would label the group "WM Supercenter", which is the problem the
    // brand list exists to solve.
    const brandNamed = members.some((m) => canonicalMerchantName(m.name) !== m.name.trim());

    const best = [...members].sort((a, b) =>
      (b.transactionCount ?? 0) - (a.transactionCount ?? 0) ||
      a.name.length - b.name.length ||
      a.name.localeCompare(b.name))[0];

    groups.set(brandNamed ? key : best.name, ids);
  }

  // Keep only groups that change something (rename or 2+ members)
  for (const [target, ids] of groups) {
    const changes =
      ids.length > 1 || merchants.find((m) => m.id === ids[0])!.name !== target;
    if (!changes) groups.delete(target);
  }
  return groups;
}
