/**
 * Duplicate detection for rows already in the ledger.
 *
 * The action this feature offers is deletion, which sets the bar: a false
 * positive costs a real transaction, and a tool that cries duplicate at every
 * Netflix payment gets dismissed without reading — so the one time it is right,
 * someone clicks through it anyway. Most of these tests are therefore about
 * what it must *not* flag.
 */
import { describe, expect, it } from "vitest";
import { FORCED_HASH_MARKER, NEAR_DATE_DAYS, findDuplicates, type DuplicateInput } from "../services/duplicateCore.js";

let nextId = 1;
function txn(p: Partial<DuplicateInput> & { date: string; amount: number }): DuplicateInput {
  return {
    id: nextId++,
    description: "COFFEE SHOP",
    merchant: "Coffee Shop",
    account: "Checking",
    forcedOnImport: false,
    hash: `h${nextId}`,
    ...p,
  };
}

describe("rows imported over a duplicate warning", () => {
  it("pairs the forced copy with the one it collided with", () => {
    // These are exact: same date, amount, description and merchant. The only
    // reason both exist is that someone ticked "import anyway", and the suffix
    // on the hash is the record of that decision.
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -42.5, hash: "abc" }),
      txn({ date: "2026-03-01", amount: -42.5, hash: `abc${FORCED_HASH_MARKER}1712-0` }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].reason).toBe("imported-over-warning");
    expect(groups[0].confidence).toBe("exact");
    expect(groups[0].rows).toHaveLength(2);
    // The original is listed first, the forced copy second — the copy is the
    // one you'd delete, and it should be the one you land on.
    expect(groups[0].rows[0].forcedOnImport).toBe(false);
    expect(groups[0].rows[1].forcedOnImport).toBe(true);
  });

  it("leaves a forced row alone once its original is gone", () => {
    // Nothing to compare against any more. Offering to delete it would be
    // offering to delete the only surviving copy of that charge.
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -42.5, hash: `abc${FORCED_HASH_MARKER}1712-0` }),
    ]);
    expect(groups).toHaveLength(0);
  });
});

describe("same amount, dates close together", () => {
  it("flags the same charge posted twice a day apart", () => {
    // Different descriptions — the bank reworded it — but the importer derived
    // the same merchant from both, which is what makes this catchable.
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -89.99, description: "ACME STORE 4471", merchant: "Acme Store", hash: "a" }),
      txn({ date: "2026-03-02", amount: -89.99, description: "ACME STORE #4471", merchant: "Acme Store", hash: "b" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].reason).toBe("same-amount-near-date");
    expect(groups[0].confidence).toBe("likely");
  });

  it("does NOT flag a monthly subscription", () => {
    // The test this feature lives or dies by. Identical amount, identical
    // merchant, every month, forever — and entirely correct.
    const groups = findDuplicates([
      txn({ date: "2026-01-14", amount: -9.99, description: "NETFLIX", hash: "a" }),
      txn({ date: "2026-02-14", amount: -9.99, description: "NETFLIX", hash: "b" }),
      txn({ date: "2026-03-14", amount: -9.99, description: "NETFLIX", hash: "c" }),
      txn({ date: "2026-04-14", amount: -9.99, description: "NETFLIX", hash: "d" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("does not flag a weekly shop either", () => {
    const groups = findDuplicates([
      txn({ date: "2026-03-02", amount: -60, hash: "a" }),
      txn({ date: "2026-03-09", amount: -60, hash: "b" }),
      txn({ date: "2026-03-16", amount: -60, hash: "c" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("respects the day window at its edges", () => {
    const within = findDuplicates([
      txn({ date: "2026-03-01", amount: -20, hash: "a" }),
      txn({ date: `2026-03-0${1 + NEAR_DATE_DAYS}`, amount: -20, hash: "b" }),
    ]);
    expect(within).toHaveLength(1);

    const beyond = findDuplicates([
      txn({ date: "2026-03-01", amount: -20, hash: "a" }),
      txn({ date: `2026-03-0${2 + NEAR_DATE_DAYS}`, amount: -20, hash: "b" }),
    ]);
    expect(beyond).toHaveLength(0);
  });

  it("treats a penny of difference as two different charges", () => {
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -20.0, hash: "a" }),
      txn({ date: "2026-03-01", amount: -20.01, hash: "b" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("separates two clusters of the same amount months apart", () => {
    // A duplicated charge in March and another in July are two problems, not
    // one group of four.
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -75, hash: "a" }),
      txn({ date: "2026-03-02", amount: -75, hash: "b" }),
      txn({ date: "2026-07-10", amount: -75, hash: "c" }),
      txn({ date: "2026-07-11", amount: -75, hash: "d" }),
    ]);
    expect(groups).toHaveLength(2);
    for (const g of groups) expect(g.rows).toHaveLength(2);
  });

  it("catches income posted twice, not just spending", () => {
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: 2400, description: "SALARY", merchant: "Acme Ltd", hash: "a" }),
      txn({ date: "2026-03-02", amount: 2400, description: "SALARY ACME LTD", merchant: "Acme Ltd", hash: "b" }),
    ]);
    expect(groups).toHaveLength(1);
  });
});

describe("ordering", () => {
  it("puts certain matches first, then the biggest money", () => {
    // Someone who only works through the top of the list should be working
    // through the part that distorts their numbers most.
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -4, hash: "x" }),
      txn({ date: "2026-03-01", amount: -4, hash: `x${FORCED_HASH_MARKER}1-0` }),
      txn({ date: "2026-03-05", amount: -1400, description: "RENT", merchant: "Landlord", hash: "a" }),
      txn({ date: "2026-03-06", amount: -1400, description: "RENT PAYMENT", merchant: "Landlord", hash: "b" }),
      txn({ date: "2026-03-08", amount: -30, hash: "c" }),
      txn({ date: "2026-03-09", amount: -30, hash: "d" }),
    ]);
    expect(groups.map((g) => g.confidence)).toEqual(["exact", "likely", "likely"]);
    expect(groups[1].amount).toBe(-1400);
    expect(groups[2].amount).toBe(-30);
  });

  it("explains every group in words the UI can print as-is", () => {
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -50, hash: "a" }),
      txn({ date: "2026-03-02", amount: -50, hash: "b" }),
    ]);
    expect(groups[0].explanation).toMatch(/same merchant and amount/i);
    expect(groups[0].explanation.length).toBeGreaterThan(30);
  });
});

describe("nothing to find", () => {
  it("returns nothing for an ordinary ledger", () => {
    expect(findDuplicates([
      txn({ date: "2026-03-01", amount: -12, hash: "a" }),
      txn({ date: "2026-03-02", amount: -45, hash: "b" }),
      txn({ date: "2026-03-03", amount: 2400, hash: "c" }),
    ])).toHaveLength(0);
  });

  it("handles an empty ledger", () => {
    expect(findDuplicates([])).toEqual([]);
  });

  it("never puts one row in two groups", () => {
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -60, hash: "k" }),
      txn({ date: "2026-03-01", amount: -60, hash: `k${FORCED_HASH_MARKER}1-0` }),
      txn({ date: "2026-03-02", amount: -60, hash: "m" }),
    ]);
    const ids = groups.flatMap((g) => g.rows.map((r) => r.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("merchant has to match too", () => {
  it("does not pair two unrelated charges that happen to cost the same", () => {
    // Found by running this over a real year of data: a £5.98 transit fare and
    // a £5.98 coffee the next day were reported as a possible duplicate. Same
    // number, unrelated events — and the offered action is deletion, so this
    // kind of noise is what makes a person stop trusting the screen.
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -5.98, description: "MERIDIAN TRANSIT FARE", merchant: "Meridian Transit", hash: "a" }),
      txn({ date: "2026-03-02", amount: -5.98, description: "OWL & KETTLE #230", merchant: "Owl & Kettle", hash: "b" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("still pairs rows that both lack a merchant", () => {
    // Manually added transactions often have none. Two of them, same amount,
    // a day apart, is still the pattern worth surfacing.
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -40, merchant: null, hash: "a" }),
      txn({ date: "2026-03-02", amount: -40, merchant: null, hash: "b" }),
    ]);
    expect(groups).toHaveLength(1);
  });

  it("ignores case and padding in the merchant name", () => {
    const groups = findDuplicates([
      txn({ date: "2026-03-01", amount: -30, merchant: "Acme Store", hash: "a" }),
      txn({ date: "2026-03-02", amount: -30, merchant: " ACME STORE ", hash: "b" }),
    ]);
    expect(groups).toHaveLength(1);
  });
});
