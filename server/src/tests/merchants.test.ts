import { describe, expect, it } from "vitest";
import { aliasKey, canonicalMerchantName, computeMerchantGroups } from "../services/merchantCore.js";

describe("canonicalMerchantName", () => {
  it("maps known brand variants", () => {
    expect(canonicalMerchantName("WM Supercenter")).toBe("Walmart");
    expect(canonicalMerchantName("Wal-Mart")).toBe("Walmart");
    expect(canonicalMerchantName("Samsclub")).toBe("Sam's Club");
    expect(canonicalMerchantName("Sams Club")).toBe("Sam's Club");
    expect(canonicalMerchantName("Zara Usa")).toBe("Zara");
    expect(canonicalMerchantName("Ipic Theaters")).toBe("IPIC");
    expect(canonicalMerchantName("Publix Decatur")).toBe("Publix");
  });

  it("leaves unknown merchants alone", () => {
    expect(canonicalMerchantName("Maleda Market")).toBe("Maleda Market");
    expect(canonicalMerchantName("Blue Donkey Coffee")).toBe("Blue Donkey Coffee");
  });
});

describe("computeMerchantGroups", () => {
  it("groups brand variants and word-prefix variants", () => {
    const merchants = [
      { id: 1, name: "Ipic" },
      { id: 2, name: "Ipic Atlanta" },
      { id: 3, name: "Ipic Atlanta Boca Raton" },
      { id: 4, name: "Zara" },
      { id: 5, name: "Zara Usa" },
      { id: 6, name: "WM Supercenter" },
      { id: 7, name: "Walmart" },
      { id: 8, name: "Maleda Market" },
    ];
    const groups = computeMerchantGroups(merchants);
    expect(groups.get("IPIC")?.sort()).toEqual([1, 2, 3]);
    expect(groups.get("Zara")?.sort()).toEqual([4, 5]);
    expect(groups.get("Walmart")?.sort()).toEqual([6, 7]);
    expect(groups.has("Maleda Market")).toBe(false); // unchanged, not returned
  });

  it("merges location suffixes into an existing shorter merchant", () => {
    const merchants = [
      { id: 1, name: "Publix" },
      { id: 2, name: "Publix Decatur" },
      { id: 3, name: "Home Depot" },
      { id: 4, name: "Home Chef" }, // must NOT merge into Home Depot
    ];
    const groups = computeMerchantGroups(merchants);
    expect(groups.get("Publix")?.sort()).toEqual([1, 2]);
    expect([...groups.keys()]).not.toContain("Home Chef");
  });

  it("does not merge on short prefixes", () => {
    const merchants = [
      { id: 1, name: "Ga" },
      { id: 2, name: "Ga Natgas" },
    ];
    const groups = computeMerchantGroups(merchants);
    expect(groups.size).toBe(0); // "Ga" is under 4 chars — too risky
  });
});

/**
 * The reported bug: "Maleda Market" and "Maleda" stayed separate while Walmart
 * variants merged fine.
 *
 * Two independent causes, both fixed, both pinned here — and the second only
 * matters because of what the import pipeline does *after* a merge.
 */
describe("the Maleda case", () => {
  it("groups the variants, and names the group after the common spelling", () => {
    // "Maleda" is shorter, so the prefix rule uses it to decide these belong
    // together — but it is not what the group should be *called*. Ninety
    // receipts say "Maleda Market"; three say "Maleda".
    const groups = computeMerchantGroups([
      { id: 1, name: "Maleda Market", transactionCount: 90 },
      { id: 2, name: "Maleda", transactionCount: 3 },
    ]);
    expect(groups.get("Maleda Market")?.sort()).toEqual([1, 2]);
    expect(groups.has("Maleda")).toBe(false);
  });

  it("still names brand groups after the brand, not the commonest variant", () => {
    // The usage rule must not override the brand list: "WM Supercenter" on a
    // hundred rows is still Walmart. This is the regression the usage rule
    // would otherwise introduce.
    const groups = computeMerchantGroups([
      { id: 1, name: "WM Supercenter", transactionCount: 100 },
      { id: 2, name: "Wal-Mart", transactionCount: 2 },
    ]);
    expect(groups.get("Walmart")?.sort()).toEqual([1, 2]);
  });

  it("is order-independent when usage ties", () => {
    const a = computeMerchantGroups([
      { id: 1, name: "Maleda Market", transactionCount: 5 },
      { id: 2, name: "Maleda", transactionCount: 5 },
    ]);
    const b = computeMerchantGroups([
      { id: 2, name: "Maleda", transactionCount: 5 },
      { id: 1, name: "Maleda Market", transactionCount: 5 },
    ]);
    expect([...a.keys()]).toEqual([...b.keys()]);
  });

  it("falls back to the shorter name when nothing has counts", () => {
    // Callers that don't pass counts (the demo, older code) keep the old,
    // predictable behaviour rather than getting an arbitrary winner.
    const groups = computeMerchantGroups([
      { id: 1, name: "Maleda Market" },
      { id: 2, name: "Maleda" },
    ]);
    expect(groups.get("Maleda")?.sort()).toEqual([1, 2]);
  });
});

/**
 * The key a remembered merge is stored under.
 *
 * This is the mechanism that makes a merge survive the next import — the thing
 * the built-in brand list always had and a user's own merge never did. Its
 * failure mode is silence: a writer and reader that normalise differently
 * never error, they just miss, and the merchant quietly reappears. So the
 * normalisation is one function and these are its edges.
 */
describe("alias keys", () => {
  it("ignores case and surrounding space", () => {
    expect(aliasKey("Maleda Market")).toBe(aliasKey("  MALEDA MARKET  "));
    expect(aliasKey("maleda market")).toBe("MALEDA MARKET");
  });

  it("ignores how much space is between words", () => {
    // Statement lines arrive with doubled spaces often enough to matter.
    expect(aliasKey("MALEDA  MARKET")).toBe("MALEDA MARKET");
  });

  it("keeps genuinely different names apart", () => {
    expect(aliasKey("Maleda")).not.toBe(aliasKey("Maleda Market"));
  });

  it("is idempotent", () => {
    // It is applied on write and again on read; the second pass must not move.
    expect(aliasKey(aliasKey("  Maleda   Market "))).toBe(aliasKey("  Maleda   Market "));
  });
});
