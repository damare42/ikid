import { describe, expect, it } from "vitest";
import { categorize, extractMerchant, keywordMatches, isTransferDescription, type MatchRule } from "../services/categorization.js";

const rules: MatchRule[] = [
  { keyword: "STARBUCKS", categoryId: 1, priority: 0, source: "default" },
  { keyword: "COSTCO", categoryId: 2, priority: 0, source: "default" },
  { keyword: "COSTCO GAS", categoryId: 3, priority: 0, source: "default" },
  { keyword: "AMAZON", categoryId: 4, priority: 0, source: "default" },
  { keyword: "AMAZON", categoryId: 5, priority: 5, source: "learned" },
];

describe("categorize", () => {
  it("matches case-insensitively as substring", () => {
    expect(categorize("purchase starbucks store 123", rules)?.categoryId).toBe(1);
  });

  it("prefers longer (more specific) keywords", () => {
    expect(categorize("COSTCO GAS #522", rules)?.categoryId).toBe(3);
    expect(categorize("COSTCO WHSE #522", rules)?.categoryId).toBe(2);
  });

  it("prefers higher-priority (learned) rules over defaults", () => {
    expect(categorize("AMAZON.COM*ORDER", rules)?.categoryId).toBe(5);
  });

  it("returns null when nothing matches", () => {
    expect(categorize("MYSTERY MERCHANT", rules)).toBeNull();
  });
});

describe("extractMerchant", () => {
  it("strips processor prefixes and numbers", () => {
    expect(extractMerchant("SQ *BLUE DONKEY COFFEE")).toContain("Blue Donkey");
    expect(extractMerchant("STARBUCKS STORE 08736")).toBe("Starbucks Store");
  });

  it("strips dates and card masks", () => {
    const m = extractMerchant("POS PURCHASE 06/12 KROGER #688 XXXX1234");
    expect(m).toContain("Kroger");
    expect(m).not.toMatch(/\d{4}/);
  });
});

describe("isTransferDescription", () => {
  const kw = ["TRANSFER", "AUTOPAY", "PAYMENT THANK YOU"];
  it("detects transfers", () => {
    expect(isTransferDescription("ONLINE TRANSFER TO SAVINGS", kw)).toBe(true);
    expect(isTransferDescription("CHASE CARD AUTOPAY", kw)).toBe(true);
    expect(isTransferDescription("KROGER #688", kw)).toBe(false);
  });
});

/**
 * Trailing city + state.
 *
 * The old regex used `[A-Z .]+` for the city, and a character class containing
 * a space matches across words — so it deleted everything between the first
 * word and the state code:
 *
 *     HOME DEPOT ATLANTA GA  ->  "Home"
 *
 * That is how one shop becomes several merchants: the same store arrives as
 * "Maleda Market" on a line without a city and "Maleda" on one with it, and
 * then sits in the list twice. It also silently disabled every brand alias
 * needing more than one word, because `^HOME DEPOT` cannot match "Home".
 */
describe("stripping the trailing city and state", () => {
  const cases: [string, string][] = [
    ["KROGER ATLANTA GA", "Kroger"],
    ["HOME DEPOT ATLANTA GA", "Home Depot"],
    ["TRADER JOES DECATUR GA", "Trader Joes"],
    ["WHOLE FOODS MARKET ATLANTA GA", "Whole Foods Market"],
    ["STATE FARM INSURANCE BLOOMINGTON IL", "State Farm Insurance"],
    ["MALEDA MARKET ATLANTA GA", "Maleda Market"],
  ];
  for (const [raw, want] of cases) {
    it(`keeps the merchant in "${raw}"`, () => {
      expect(extractMerchant(raw)).toBe(want);
    });
  }

  it("takes a second word for a two-word city", () => {
    expect(extractMerchant("MALEDA MARKET SANDY SPRINGS GA")).toBe("Maleda Market");
    expect(extractMerchant("KROGER NEW YORK NY")).toBe("Kroger");
  });

  it("does not mistake a business word for a city", () => {
    // "MALEDA MARKET GA" is a shop in Georgia, not a shop called Maleda in a
    // town called Market. Without this the city rule eats the word that
    // distinguishes the merchant.
    expect(extractMerchant("MALEDA MARKET GA")).toBe("Maleda Market");
    expect(extractMerchant("KROGER FUEL GA")).toBe("Kroger Fuel");
  });

  it("leaves a description with no state code alone", () => {
    expect(extractMerchant("MALEDA MARKET")).toBe("Maleda Market");
    expect(extractMerchant("SQ *MALEDA MARKET")).toBe("Maleda Market");
  });

  it("collapses the Maleda variants onto one name", () => {
    // The whole point: these four statement formats are one merchant, and
    // after the fix they extract to the same string without needing a merge.
    const names = new Set([
      "MALEDA MARKET",
      "SQ *MALEDA MARKET",
      "MALEDA MARKET ATLANTA GA",
      "POS PURCHASE MALEDA MARKET",
    ].map(extractMerchant));
    expect([...names]).toEqual(["Maleda Market"]);
  });
});

describe("a space at the end of a keyword means a whole word", () => {
  const rule = (keyword: string): MatchRule => ({ keyword, categoryId: 1, priority: 0, source: "default" });

  it("doesn't find IRS inside FIRST, or CON ED inside BACON EDITION", () => {
    expect(keywordMatches("FIRST NATIONAL BANK", "IRS ")).toBe(false);
    expect(keywordMatches("BACON EDITION BOOKS", "CON ED ")).toBe(false);
    expect(categorize("FIRST NATIONAL BANK MORTGAGE", [rule("IRS ")])).toBeNull();
  });

  it("still matches the real thing, at the end of the text too", () => {
    expect(keywordMatches("IRS TREAS 310 TAX REF", "IRS ")).toBe(true);
    expect(keywordMatches("PAYMENT TO IRS", "IRS ")).toBe(true);
    expect(keywordMatches("CON ED OF NY 12/01", "CON ED ")).toBe(true);
    expect(keywordMatches("QT 1234 ATLANTA", "QT ")).toBe(true);
    expect(keywordMatches("QTY DISCOUNT STORE", "QT ")).toBe(false);
  });

  it("a leading space means the word starts there", () => {
    expect(keywordMatches("AMC THEATRES", " AMC")).toBe(true);
    expect(keywordMatches("CAMC HOSPITAL", " AMC")).toBe(false);
  });

  it("without a space a keyword still matches anywhere, as before", () => {
    expect(keywordMatches("STARBUCKS#1234", "STARBUCKS")).toBe(true);
    expect(keywordMatches("UBEREATS", "UBER")).toBe(true);
  });
});
