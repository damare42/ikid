/**
 * Dialogs and phone layouts.
 *
 * There is no DOM test setup for the client, so the decisions behind the
 * dialog's keyboard trap, the import review's status words and the
 * transaction cards are pure functions, tested here. The layout itself is
 * checked with Playwright against the browser build.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkChips, checkCounts, checkNote, checkSummary, confirmInitialFocus, dropZoneCopy, importButtonLabel,
  importedLine, inCheckFilter, initialCheckFilter, reviewRowSkipped, reviewRowStatus,
  txnCardAccount, txnCardTitle, withChosenCategory, wrapFocusIndex,
} from "../../../client/src/lib/phoneUi.js";

describe("Tab inside an open dialog", () => {
  it("wraps from the last control to the first", () => {
    expect(wrapFocusIndex(4, 5, false)).toBe(0);
  });
  it("wraps from the first control to the last with Shift", () => {
    expect(wrapFocusIndex(0, 5, true)).toBe(4);
  });
  it("leaves the middle to the browser", () => {
    expect(wrapFocusIndex(2, 5, false)).toBeNull();
    expect(wrapFocusIndex(2, 5, true)).toBeNull();
    expect(wrapFocusIndex(4, 5, true)).toBeNull();
    expect(wrapFocusIndex(0, 5, false)).toBeNull();
  });
  it("pulls focus back in when it is on the dialog itself", () => {
    expect(wrapFocusIndex(-1, 5, false)).toBe(0);
    expect(wrapFocusIndex(-1, 5, true)).toBe(4);
  });
  it("stays on a lone control", () => {
    expect(wrapFocusIndex(0, 1, false)).toBe(0);
    expect(wrapFocusIndex(0, 1, true)).toBe(0);
  });
  it("does nothing with no controls", () => {
    expect(wrapFocusIndex(-1, 0, false)).toBeNull();
  });
});

describe("confirmation dialogs", () => {
  it("start on Cancel when the action is dangerous", () => {
    expect(confirmInitialFocus(true)).toBe("cancel");
  });
  it("start on the action otherwise", () => {
    expect(confirmInitialFocus(false)).toBe("confirm");
  });
});

describe("import review status", () => {
  const ok = { valid: true, duplicate: false, problems: [] };

  it("says nothing about a row that will import normally", () => {
    expect(reviewRowStatus(ok)).toBeNull();
    expect(reviewRowSkipped(ok)).toBe(false);
  });
  it("names a duplicate in plain words", () => {
    const dup = { ...ok, duplicate: true };
    expect(reviewRowStatus(dup)).toEqual({ kind: "duplicate", label: "Already in Ikid" });
    expect(reviewRowSkipped(dup)).toBe(true);
    expect(reviewRowSkipped({ ...dup, force: true })).toBe(false);
  });
  it("explains an unreadable row with its problems", () => {
    const bad = { valid: false, duplicate: true, problems: ["no date", "no amount"] };
    expect(reviewRowStatus(bad)).toEqual({
      kind: "invalid", label: "Couldn't read this row", detail: "no date; no amount",
    });
    // Ticking "import anyway" can't rescue a row that couldn't be read.
    expect(reviewRowSkipped({ ...bad, force: true })).toBe(true);
  });
  it("never uses the old lowercase status words", () => {
    const words = [ok, { ...ok, duplicate: true }, { ...ok, valid: false, problems: ["x"] }]
      .map((r) => reviewRowStatus(r)?.label ?? "");
    for (const w of words) expect(w).not.toMatch(/^(ok|invalid|duplicate)$/);
  });
});

describe("import review: Check these", () => {
  const row = (over: Partial<Parameters<typeof checkCounts>[0][number]> = {}) => ({
    valid: true, duplicate: false, problems: [] as string[], suggestedCategoryId: 1 as number | null,
    transfer: false, personPayment: false, ...over,
  });
  const housing = { id: 7, name: "Housing", type: "expense" };
  const savings = { id: 21, name: "Savings", type: "transfer" };

  it("counts each group, and each row once", () => {
    const rows = [
      row(),
      row({ suggestedCategoryId: null }),
      row({ suggestedCategoryId: null, personPayment: true }), // in two groups, counted once
      row({ transfer: true }),
      row({ personPayment: true, transfer: true }), // left out wins over "to a person"
      row({ suggestedCategoryId: null, duplicate: true }), // skipped: not asked about
      row({ suggestedCategoryId: null, valid: false, problems: ["no date"] }),
    ];
    expect(checkCounts(rows)).toEqual({ total: 7, toCheck: 4, needCategory: 2, leftOut: 2, toPeople: 1 });
  });

  it("words the summary with singulars and drops empty parts", () => {
    expect(checkSummary({ total: 15, toCheck: 2, needCategory: 0, leftOut: 1, toPeople: 1 })).toEqual({
      headline: "Check these 2 before importing",
      parts: ["1 left out of your totals", "1 payment to a person"],
      clear: false,
    });
    expect(checkSummary({ total: 9, toCheck: 5, needCategory: 3, leftOut: 0, toPeople: 2 }).parts)
      .toEqual(["3 need a category", "2 payments to people"]);
    expect(checkSummary({ total: 9, toCheck: 1, needCategory: 1, leftOut: 0, toPeople: 0 }).parts)
      .toEqual(["1 needs a category"]);
    expect(checkSummary({ total: 9, toCheck: 0, needCategory: 0, leftOut: 0, toPeople: 0 }))
      .toEqual({ headline: "Everything has a category.", parts: [], clear: true });
  });

  it("opens on the first group with something in it", () => {
    const c = { total: 5, toCheck: 0, needCategory: 0, leftOut: 0, toPeople: 0 };
    expect(initialCheckFilter(c)).toBe("all");
    expect(initialCheckFilter({ ...c, toPeople: 1 })).toBe("toPeople");
    expect(initialCheckFilter({ ...c, toPeople: 1, leftOut: 1 })).toBe("leftOut");
    expect(initialCheckFilter({ ...c, toPeople: 1, leftOut: 1, needCategory: 1 })).toBe("needCategory");
    expect(checkChips({ ...c, leftOut: 1 }).map((x) => `${x.label} ${x.count}`))
      .toEqual(["All 5", "Need a category 0", "Left out of totals 1", "Payments to people 0"]);
  });

  it("re-files a row live when its category changes: the choice decides whether it counts", () => {
    const flagged = row({ transfer: true });
    expect(inCheckFilter(flagged, "leftOut")).toBe(true);
    const asRent = withChosenCategory(flagged, housing);
    expect(asRent).toMatchObject({ suggestedCategoryId: 7, suggestedCategoryName: "Housing", transfer: false, chosen: true });
    expect(inCheckFilter(asRent, "leftOut")).toBe(false);
    const toSavings = withChosenCategory(row({ personPayment: true }), savings);
    expect(inCheckFilter(toSavings, "leftOut")).toBe(true);
    expect(inCheckFilter(toSavings, "toPeople")).toBe(false);
    const cleared = withChosenCategory(row(), null);
    expect(inCheckFilter(cleared, "needCategory")).toBe(true);
    expect(cleared.transfer).toBe(false);
  });

  it("explains why a row is in a group", () => {
    expect(checkNote(row({ transfer: true }))).toMatch(/^Left out of your totals: looks like money moved/);
    expect(checkNote(row({ personPayment: true }))).toBe("Paid to a person. Counted as spending; pick the right category.");
    expect(checkNote(row())).toBeNull();
  });

  it("pluralises the import button and the done line", () => {
    expect(importButtonLabel(1)).toBe("Import 1 transaction");
    expect(importButtonLabel(15)).toBe("Import 15 transactions");
    expect(importedLine(1, 0)).toBe("Imported 1 transaction.");
    expect(importedLine(12, 3)).toBe("Imported 12 transactions, skipped 3 already in Ikid.");
  });
});

describe("drop zone copy", () => {
  it("asks a phone to choose a file", () => {
    expect(dropZoneCopy(true).title).toBe("Choose a statement file");
  });
  it("offers drag and drop with a mouse", () => {
    expect(dropZoneCopy(false).title).toBe("Drop a statement file here");
  });
});

describe("transaction cards", () => {
  it("lead with the merchant, falling back to the bank's text", () => {
    expect(txnCardTitle({ description: "POS 1234 TRADER JOES", merchant: { name: "Trader Joe's" } }))
      .toBe("Trader Joe's");
    expect(txnCardTitle({ description: "POS 1234 TRADER JOES", merchant: null })).toBe("POS 1234 TRADER JOES");
  });
  it("say unassigned when there is no account", () => {
    expect(txnCardAccount({ description: "x", account: null })).toEqual({ label: "unassigned", unassigned: true });
    expect(txnCardAccount({ description: "x", account: { name: "Checking" } }))
      .toEqual({ label: "Checking", unassigned: false });
  });
});

describe("touch targets", () => {
  // A stylesheet rule rather than logic, but losing it is silent: every
  // button just goes back to being too small for a thumb.
  const css = readFileSync(path.resolve(__dirname, "../../../client/src/index.css"), "utf8");
  const coarse = css.slice(css.indexOf("@media (pointer: coarse)"));
  it("gives buttons and inputs 44px on touch screens", () => {
    expect(css).toContain("@media (pointer: coarse)");
    for (const sel of [".btn-primary", ".btn-ghost", ".input"]) expect(coarse).toContain(sel);
    expect(coarse).toMatch(/min-height:\s*44px/);
  });
});
