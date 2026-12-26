/**
 * Lossless JSON export — the "no lock-in" guarantee.
 *
 * The important test here is round-trip fidelity: export → parse → and every
 * field is still there, referenced by name rather than by a database ID that
 * would be meaningless in another profile. Plus: an import must treat the file
 * as untrusted input and refuse junk with a readable message.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  EXPORT_COVERAGE, EXPORT_FORMAT, EXPORT_VERSION, importKey, ImportFormatError, parseExportDocument,
  referencedNames, toExportDocument, type RawSnapshot,
} from "../services/exportService.js";

const d = (s: string) => new Date(`${s}T12:00:00Z`);

/** A snapshot exercising every entity and every nullable field. */
function fixture(): RawSnapshot {
  return {
    accounts: [{ name: "Chase", type: "credit", currency: "USD" }],
    categories: [{ name: "Groceries", type: "expense", color: "#5b7d3f" }],
    merchants: [{ name: "Kroger", aliases: [{ alias: "KROGER MARKETPLACE" }] }],
    tags: [{ name: "reimbursable" }],
    imports: [{
      filename: "chase-june.csv", fileType: "csv", status: "completed",
      transactionCount: 1, duplicateCount: 0, importedAt: d("2026-07-01"),
      account: { name: "Chase" },
    }],
    transactions: [
      {
        date: d("2026-06-03"), description: "KROGER #688", amount: -52.1, balance: 1234.5,
        type: "debit", refNumber: "REF-1", notes: "split with Sam", hash: "hash-1",
        isTransfer: false, cleared: true,
        category: { name: "Groceries" }, merchant: { name: "Kroger" },
        account: { name: "Chase" }, tags: [{ name: "reimbursable" }],
        import: { filename: "chase-june.csv", importedAt: d("2026-07-01") },
      },
      {
        // Everything optional left null — must survive the round trip as null.
        date: d("2026-06-04"), description: "CASH", amount: 20, balance: null,
        type: "credit", refNumber: null, notes: null, hash: "hash-2", isTransfer: true, cleared: false,
        category: null, merchant: null, account: null, tags: [], import: null,
      },
    ],
    rules: [{ keyword: "KROGER", priority: 5, source: "learned", category: { name: "Groceries" } }],
    budgets: [{ monthlyLimit: 600, category: { name: "Groceries" } }],
    goals: [{
      name: "House", icon: "🏠", targetAmount: 60000, currentSaved: 12000,
      monthlyContribution: 900, deadline: d("2029-01-01"),
    }],
    assets: [{
      name: "Brokerage", kind: "investment", isLiability: false, icon: "📈",
      units: 13.7, unitPrice: 145.23, accountType: "brokerage", ratePct: null, monthlyPayment: null,
      notes: "taxable",
      snapshots: [{ date: d("2026-01-31"), value: 1900 }, { date: d("2026-06-30"), value: 1989.65 }],
      quarters: [
        { quarter: "2026-Q2", beginning: 1900, contributed: 50, closing: 1989.65, unvested: null, notes: null },
        { quarter: "2026-Q1", beginning: 1700, contributed: 100, closing: 1900, unvested: 400, notes: "grant" },
      ],
    }],
    settings: [{ key: "currency", value: "USD" }, { key: "theme", value: "dark" }],
    savedCalculations: [{ kind: "fire", name: "FIRE at 4%", inputs: '{"currentAge":35,"ratePct":5}' }],
    conversations: [{ title: "Buying a house", messages: '[{"role":"user","content":"hi"}]' }],
  };
}

describe("toExportDocument", () => {
  const doc = toExportDocument(fixture(), { profile: "ikid1", appVersion: "0.6.0", now: d("2026-08-01") });

  it("stamps a recognisable, versioned envelope", () => {
    expect(doc.format).toBe(EXPORT_FORMAT);
    expect(doc.version).toBe(EXPORT_VERSION);
    expect(doc.profile).toBe("ikid1");
    expect(doc.appVersion).toBe("0.6.0");
    expect(doc.exportedAt).toMatch(/^2026-08-01T/);
  });

  it("counts what it contains, so a user can sanity-check the file", () => {
    expect(doc.counts).toMatchObject({ transactions: 2, accounts: 1, assets: 1, goals: 1 });
  });

  it("references relations by NAME, never by database id", () => {
    const t = doc.data.transactions[0];
    expect(t.category).toBe("Groceries");
    expect(t.merchant).toBe("Kroger");
    expect(t.account).toBe("Chase");
    expect(t.tags).toEqual(["reimbursable"]);
    // An id would make the file useless in another profile.
    expect(JSON.stringify(doc.data)).not.toMatch(/"categoryId"|"merchantId"|"accountId"/);
  });

  it("preserves every transaction field, including nulls and the dedupe hash", () => {
    const [a, b] = doc.data.transactions;
    expect(a).toMatchObject({
      date: "2026-06-03", description: "KROGER #688", amount: -52.1, balance: 1234.5,
      type: "debit", refNumber: "REF-1", notes: "split with Sam", hash: "hash-1", isTransfer: false,
    });
    expect(b).toMatchObject({
      balance: null, refNumber: null, notes: null, isTransfer: true,
      category: null, merchant: null, account: null, tags: [], import: null,
    });
  });

  it("carries import history, so 'Undo import' still works after a restore", () => {
    expect(doc.data.imports).toEqual([{
      filename: "chase-june.csv", importedAt: "2026-07-01T12:00:00.000Z", fileType: "csv",
      status: "completed", transactionCount: 1, duplicateCount: 0, account: "Chase",
    }]);
    // The link back from the transaction uses the same natural key, not an id.
    expect(doc.data.transactions[0].import).toEqual({
      filename: "chase-june.csv", importedAt: "2026-07-01T12:00:00.000Z",
    });
    expect(importKey(doc.data.imports[0])).toBe(importKey(doc.data.transactions[0].import!));
  });

  it("keeps asset value history in order", () => {
    expect(doc.data.assets[0].snapshots).toEqual([
      { date: "2026-01-31", value: 1900 },
      { date: "2026-06-30", value: 1989.65 },
    ]);
    expect(doc.data.assets[0].units).toBe(13.7);
  });

  it("carries investment quarters (in order), the account type and merchant merges", () => {
    const a = doc.data.assets[0];
    expect(a.accountType).toBe("brokerage");
    expect(a.quarters).toEqual([
      { quarter: "2026-Q1", beginning: 1700, contributed: 100, closing: 1900, unvested: 400, notes: "grant" },
      { quarter: "2026-Q2", beginning: 1900, contributed: 50, closing: 1989.65, unvested: null, notes: null },
    ]);
    expect(doc.data.merchants).toEqual([{ name: "Kroger", aliases: ["KROGER MARKETPLACE"] }]);
    expect(doc.data.transactions.map((t) => t.cleared)).toEqual([true, false]);
    expect(doc.counts).toMatchObject({ investmentQuarters: 2, merchantAliases: 1 });
  });

  it("turns settings into a plain readable object", () => {
    expect(doc.data.settings).toEqual({ currency: "USD", theme: "dark" });
  });

  it("parses saved-calculation inputs back into real numbers", () => {
    expect(doc.data.savedCalculations[0].inputs).toEqual({ currentAge: 35, ratePct: 5 });
  });

  it("survives a corrupt saved-calculation row instead of failing the export", () => {
    const raw = fixture();
    raw.savedCalculations = [{ kind: "fire", name: "broken", inputs: "not json{" }];
    expect(() => toExportDocument(raw)).not.toThrow();
    expect(toExportDocument(raw).data.savedCalculations[0].inputs).toEqual({});
  });

  it("is plain JSON — serialises and comes back identical", () => {
    const round = JSON.parse(JSON.stringify(doc));
    expect(round).toEqual(doc);
  });
});

describe("round trip: export → validate → same data", () => {
  it("loses nothing", () => {
    const doc = toExportDocument(fixture(), { profile: "p", now: d("2026-08-01") });
    // Serialise exactly as it would be written to disk, then re-read it.
    const reparsed = parseExportDocument(JSON.parse(JSON.stringify(doc)));
    expect(reparsed.data).toEqual(doc.data);
    expect(reparsed.counts).toEqual(doc.counts);
  });
});

describe("parseExportDocument (untrusted input)", () => {
  const good = toExportDocument(fixture());

  it("accepts a valid document", () => {
    expect(() => parseExportDocument(JSON.parse(JSON.stringify(good)))).not.toThrow();
  });

  it("rejects a file that isn't an ikid export", () => {
    expect(() => parseExportDocument({ hello: "world" })).toThrow(ImportFormatError);
    expect(() => parseExportDocument({ hello: "world" })).toThrow(/doesn't look like an ikid export/);
  });

  it("rejects a newer format version with an actionable message", () => {
    const future = { ...JSON.parse(JSON.stringify(good)), version: EXPORT_VERSION + 5 };
    expect(() => parseExportDocument(future)).toThrow(/newer version of ikid/);
    expect(() => parseExportDocument(future)).toThrow(/Update ikid/);
  });

  it("rejects a document whose transactions are malformed", () => {
    const bad = JSON.parse(JSON.stringify(good));
    bad.data.transactions[0].amount = "a lot"; // not a number
    expect(() => parseExportDocument(bad)).toThrow(ImportFormatError);
  });

  it("tolerates missing optional collections (older or hand-trimmed files)", () => {
    const minimal = {
      format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(),
      data: { transactions: [] },
    };
    const parsed = parseExportDocument(minimal);
    expect(parsed.data.accounts).toEqual([]);
    expect(parsed.data.settings).toEqual({});
  });

  it("restores built-in rules at priority 0, whatever an old browser backup says", () => {
    const old = {
      format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(), appVersion: "browser",
      data: {
        transactions: [],
        rules: [
          { keyword: "STARBUCKS", priority: 9, source: "default", category: "Dining" },
          { keyword: "MALEDA", priority: 7, source: "learned", category: "Groceries" },
        ],
      },
    };
    const rules = parseExportDocument(old).data.rules;
    expect(rules.find((r) => r.keyword === "STARBUCKS")?.priority).toBe(0);
    expect(rules.find((r) => r.keyword === "MALEDA")?.priority).toBe(7);
  });

  it("reads a version-1 file, which has no quarters, account types, aliases or cleared flags", () => {
    const v1 = {
      format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(),
      data: {
        merchants: [{ name: "Kroger" }],
        assets: [{ name: "401k", kind: "investment", isLiability: false, snapshots: [] }],
        transactions: [{ date: "2026-01-01", description: "x", amount: -5, hash: "h" }],
      },
    };
    const parsed = parseExportDocument(v1);
    expect(parsed.data.merchants[0].aliases).toEqual([]);
    expect(parsed.data.assets[0].quarters).toEqual([]);
    expect(parsed.data.assets[0].accountType).toBeUndefined();
    expect(parsed.data.transactions[0].cleared).toBeUndefined();
  });

  it("rejects a quarter that isn't a quarter", () => {
    const bad = JSON.parse(JSON.stringify(good));
    bad.data.assets[0].quarters[0].quarter = "Q1 2026";
    expect(() => parseExportDocument(bad)).toThrow(ImportFormatError);
  });
});

describe("referencedNames", () => {
  it("finds entities referenced only by a transaction, not listed on their own", () => {
    // A hand-edited file might reference a category it never declares — the
    // import must still create it rather than silently dropping the link.
    const doc = parseExportDocument({
      format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(),
      data: {
        transactions: [{
          date: "2026-01-01", description: "x", amount: -5, hash: "h",
          category: "Ghost category", merchant: "Ghost merchant",
          account: "Ghost account", tags: ["ghost tag"],
        }],
      },
    });
    const refs = referencedNames(doc.data);
    expect([...refs.categories]).toContain("Ghost category");
    expect([...refs.merchants]).toContain("Ghost merchant");
    expect([...refs.accounts]).toContain("Ghost account");
    expect([...refs.tags]).toContain("ghost tag");
  });

  it("unions declared and referenced names without duplicates", () => {
    const doc = toExportDocument(fixture());
    const refs = referencedNames(doc.data);
    expect([...refs.categories]).toEqual(["Groceries"]);
    expect([...refs.accounts]).toEqual(["Chase"]);
  });

  it("picks up an account named only by an import record", () => {
    const doc = parseExportDocument({
      format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(),
      data: {
        imports: [{ filename: "amex.csv", importedAt: "2026-05-01T00:00:00.000Z", account: "Amex" }],
      },
    });
    expect([...referencedNames(doc.data).accounts]).toContain("Amex");
  });
});

describe("importKey", () => {
  it("separates two imports of the same filename at different times", () => {
    const a = { filename: "chase.csv", importedAt: "2026-01-01T00:00:00.000Z" };
    const b = { filename: "chase.csv", importedAt: "2026-02-01T00:00:00.000Z" };
    expect(importKey(a)).not.toBe(importKey(b));
    expect(importKey(a)).toBe(importKey({ ...a }));
  });
});

describe("coverage", () => {
  it("decides, for every table in the database schema, where it goes in a backup", () => {
    const schema = fs.readFileSync(path.resolve(__dirname, "../../prisma/schema.prisma"), "utf8");
    const models = [...schema.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]).sort();
    expect(models.length).toBeGreaterThan(10);
    expect(Object.keys(EXPORT_COVERAGE).sort()).toEqual(models);
  });
});
