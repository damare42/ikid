/**
 * Pure categorization engine: keyword rules matched against description/merchant.
 * Higher priority wins, then the longest keyword (more specific beats more
 * generic), then learned > user > default. Built-in rules are priority 0 and a
 * correction learned at import is 5, so a correction always beats a built-in.
 */

import { PERSON_PAYMENT_KEYWORDS } from "./defaults.js";

export interface MatchRule {
  id?: number;
  keyword: string;
  categoryId: number;
  priority: number;
  source: string;
}

const SOURCE_WEIGHT: Record<string, number> = { learned: 3, user: 2, default: 1 };

const isWordChar = (c: string | undefined) => c != null && /[A-Z0-9]/.test(c);

/**
 * Does `keyword` occur in `haystack` (both upper-case)? A space at either end
 * of a keyword means "a word ends here": "IRS " must not match the IRS inside
 * FIRST, nor "CON ED " the CON ED inside BACON EDITION. Without that space a
 * keyword matches anywhere, as it always has.
 */
export function keywordMatches(haystack: string, keyword: string): boolean {
  const kw = keyword.toUpperCase().trim();
  if (!kw) return false;
  const wordStart = /^\s/.test(keyword);
  const wordEnd = /\s$/.test(keyword);
  for (let i = haystack.indexOf(kw); i !== -1; i = haystack.indexOf(kw, i + 1)) {
    if (wordStart && isWordChar(haystack[i - 1])) continue;
    if (wordEnd && isWordChar(haystack[i + kw.length])) continue;
    return true;
  }
  return false;
}

export function categorize(text: string, rules: MatchRule[]): MatchRule | null {
  const haystack = text.toUpperCase();
  let best: MatchRule | null = null;
  for (const rule of rules) {
    const kw = rule.keyword.toUpperCase().trim();
    if (!keywordMatches(haystack, rule.keyword)) continue;
    if (
      !best ||
      rule.priority > best.priority ||
      (rule.priority === best.priority && kw.length > best.keyword.trim().length) ||
      (rule.priority === best.priority &&
        kw.length === best.keyword.trim().length &&
        (SOURCE_WEIGHT[rule.source] ?? 0) > (SOURCE_WEIGHT[best.source] ?? 0))
    ) {
      best = rule;
    }
  }
  return best;
}

const STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|" +
  "NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY";

/**
 * Last words of common two-word US city names. Seeing one of these immediately
 * before a state code is good evidence the city is two words long.
 *
 * Deliberately a short list of tails rather than a gazetteer: it is the cheap
 * 90% of the two-word cases, it is obvious when it is wrong, and shipping a
 * list of thirty thousand place names to solve a cosmetic problem is not a
 * trade this app should make.
 */
const TWO_WORD_CITY_TAILS = new Set([
  "SPRINGS", "CITY", "BEACH", "PARK", "VALLEY", "HEIGHTS", "FALLS", "GROVE",
  "HILLS", "CREEK", "RIDGE", "PLAINS", "RAPIDS", "YORK", "ANGELES", "VEGAS",
  "DIEGO", "FRANCISCO", "ANTONIO", "JOSE", "PAUL", "LOUIS", "WORTH",
  "LAUDERDALE", "ARBOR", "ORLEANS", "HAVEN", "POINT", "ISLAND",
]);

/**
 * Words that are part of a business name, not a city, when they sit directly
 * before a state code — "MALEDA MARKET GA" is a shop in Georgia, not a shop
 * called Maleda in a town called Market.
 *
 * Only consulted for that one ambiguous position. Without it the city rule
 * eats the word that distinguishes the merchant, which is the whole failure
 * this is here to avoid.
 */
const BUSINESS_WORDS = new Set([
  "MARKET", "MARKETS", "STORE", "STORES", "SUPERCENTER", "SUPERMARKET",
  "PHARMACY", "GRILL", "CAFE", "COFFEE", "BAKERY", "DELI", "LIQUORS",
  "FOODS", "GROCERY", "RESTAURANT", "KITCHEN", "BAR", "SHOP", "SALON",
  "CLINIC", "CENTER", "CENTRE", "GARAGE", "AUTO", "FUEL", "GAS", "MART",
]);

/**
 * Extract a clean merchant name from a raw bank description.
 * Strips processor prefixes (SQ *, TST*, PY *), card/store numbers,
 * trailing city/state, dates and reference noise.
 */
export function extractMerchant(description: string): string {
  let s = description.toUpperCase();

  // processor prefixes
  s = s.replace(/^(SQ|TST|PY|PP|SP|DD|CKE|IN|USA)\s*\*\s*/i, "");
  s = s.replace(/^(POS|DEBIT|CREDIT|PURCHASE|CHECKCARD|VISA|ACH)\s+(PURCHASE\s+)?/i, "");
  // card suffix, dates, long digit runs
  s = s.replace(/\bX{2,}\d+\b/g, " ");
  s = s.replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, " ");
  s = s.replace(/#\s*\d+/g, " ");
  s = s.replace(/\b\d{4,}\b/g, " ");
  // Trailing city + state code, e.g. "KROGER ATLANTA GA" -> "KROGER".
  //
  // `[A-Z .]+` here used to be the city, but a character class containing a
  // space matches *across* words, so it swallowed everything between the first
  // word and the state:
  //
  //     HOME DEPOT ATLANTA GA          -> Home
  //     TRADER JOES DECATUR GA         -> Trader
  //     WHOLE FOODS MARKET ATLANTA GA  -> Whole
  //     MALEDA MARKET ATLANTA GA       -> Maleda
  //
  // Which is how one shop ends up as several merchants: the same store appears
  // as "Maleda Market" on a statement line without a city and "Maleda" on one
  // with it. It also quietly disabled brand aliases that need the full name —
  // `^HOME DEPOT` cannot match "Home".
  //
  // Nothing in the *shape* of a word says whether it belongs to the merchant
  // or the city: in "MARKET ATLANTA GA" the city could be "ATLANTA" or
  // "MARKET ATLANTA". So take exactly one word by default, and a second only
  // when the first is the tail of a city name that is famously two words.
  //
  // Erring short leaves a stray city word on a merchant occasionally — visible
  // on screen, and fixable by merging. Erring long deletes the merchant's own
  // name and looks like correct output, which is how "Home Depot" became
  // "Home" and stayed that way.
  s = s.replace(new RegExp(`\\s+([A-Z.]+)\\s+(?:${STATES})\\s*$`), (m: string, city: string) =>
    BUSINESS_WORDS.has(city) ? m.replace(new RegExp(`\\s+(?:${STATES})\\s*$`), "")
    : TWO_WORD_CITY_TAILS.has(city) ? " \u0000"
    : "");
  // The marker means "one more word belongs to the city" — remove it and the
  // word now sitting before it.
  s = s.replace(/\s+[A-Z.]+\s+\u0000$/, "").replace(/\s*\u0000$/, "");
  // A bare trailing state with no city — "MALEDA MARKET GA".
  s = s.replace(new RegExp(`\\s+(?:${STATES})\\s*$`), "");
  s = s.replace(/[^A-Z0-9&.'\- ]/g, " ").replace(/\s{2,}/g, " ").trim();

  if (!s) s = description.trim().toUpperCase() || "UNKNOWN";
  // Title Case
  return s
    .split(" ")
    .slice(0, 4)
    .map((w) => (w.length <= 2 ? w : w.charAt(0) + w.slice(1).toLowerCase()))
    .join(" ");
}

const mentions = (description: string, keywords: string[]): boolean => {
  const d = description.toUpperCase();
  return keywords.some((k) => keywordMatches(d, k));
};

/**
 * Does the bank's text say this is money moved between your own accounts?
 * Never when it also matches one of `exceptKeywords` — pass
 * PERSON_PAYMENT_KEYWORDS so "ZELLE TRANSFER TO J SMITH" isn't caught by the
 * generic "TRANSFER": that is a payment to someone, and it counts.
 */
export function isTransferDescription(
  description: string,
  transferKeywords: string[],
  exceptKeywords: string[] = [],
): boolean {
  if (mentions(description, exceptKeywords)) return false;
  return mentions(description, transferKeywords);
}

/** Money sent to a person (Zelle, Venmo, Cash App, Apple Cash): counted as spending. */
export function isPersonPayment(description: string): boolean {
  return mentions(description, PERSON_PAYMENT_KEYWORDS);
}
