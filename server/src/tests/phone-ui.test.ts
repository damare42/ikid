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
  confirmInitialFocus, dropZoneCopy, reviewRowSkipped, reviewRowStatus,
  txnCardAccount, txnCardTitle, wrapFocusIndex,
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
