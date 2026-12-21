/**
 * Quarterly investment tracking, end to end through the in-browser API.
 *
 * The arithmetic is covered in quarters.test.ts. This is about the storage
 * rules that keep a series honest — the ones that let a screen quietly start
 * lying if they come apart:
 *
 *   - an opening balance is the previous quarter's close, never a second
 *     number someone typed;
 *   - correcting a quarter moves every later opening balance with it;
 *   - a quarter leaves a net-worth snapshot behind, so the Investments view
 *     and the net-worth chart cannot disagree about the same account.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { handle, ready } from "../../../client/src/demo/index.js";

const get = (url: string) => handle("GET", url, undefined);
const post = (url: string, body?: unknown) => handle("POST", url, body);

interface Acct {
  assetId: number;
  accountType: string | null;
  quarters: { quarter: string; beginning: number; contributed: number; closing: number; growth: number }[];
  totals: { contributed: number; growth: number; balance: number; contributedShare: number | null };
  missing: string[];
}

beforeEach(async () => {
  await ready();
  // The first test chooses the sample data (a first visit holds none); the
  // rest start it over.
  const { isDemo } = (await handle("GET", "/api/demo/status", undefined)) as { isDemo: boolean };
  await post(isDemo ? "/api/demo/reset" : "/api/demo/load");
});

/**
 * Planner buckets, as deltas against whatever the demo profile already holds.
 *
 * The demo now ships two tagged investment accounts of its own, so an absolute
 * assertion here would be measuring the fixture rather than the behaviour —
 * and would break again the next time the fixture changes.
 */
async function plannerBuckets() {
  const p = (await get("/api/networth/investments/retirement-prefill")) as {
    available: boolean;
    accounts: unknown[];
    balances: { trad: number; roth: number; rothBasis: number; brokerage: number; hsa: number };
  };
  return p;
}

async function newAccount(accountType: string | null = "401k") {
  const a = (await post("/api/networth/assets", {
    name: "Test 401k", kind: "investment", accountType, value: 0,
  })) as { id: number };
  return a.id;
}

describe("recording a quarter", () => {
  it("separates what you put in from what the market did", async () => {
    const id = await newAccount();
    const r = (await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 94_000, contributed: 6_000, closing: 102_400,
    })) as { growth: number };
    expect(r.growth).toBe(2_400);
  });

  it("refuses a quarter that hasn't finished", async () => {
    // Its closing balance doesn't exist yet; whatever gets typed is wrong by
    // the end of the week.
    const id = await newAccount();
    const thisQuarter = `${new Date().getUTCFullYear()}-Q${Math.floor(new Date().getUTCMonth() / 3) + 1}`;
    await expect(post(`/api/networth/assets/${id}/quarters`, {
      quarter: thisQuarter, contributed: 100, closing: 100,
    })).rejects.toThrow(/hasn't finished/i);
  });

  it("rejects something that isn't a quarter", async () => {
    const id = await newAccount();
    await expect(post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-13", contributed: 0, closing: 1,
    })).rejects.toThrow(/2026-Q1|quarter/i);
  });
});

describe("the opening balance is carried, not retyped", () => {
  it("takes the previous quarter's close, ignoring any value sent", async () => {
    // The two numbers describe the same moment. Letting them differ puts an
    // invisible discontinuity in the series that no screen can explain.
    const id = await newAccount();
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 10_000, contributed: 0, closing: 11_000,
    });
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q2", beginning: 999_999, contributed: 0, closing: 12_000,
    });
    const acct = (await get(`/api/networth/assets/${id}/quarters`)) as Acct;
    expect(acct.quarters[1].beginning).toBe(11_000);
  });

  it("honours an explicit opening balance for the very first quarter", async () => {
    // Nothing to carry forward, so the number has to come from somewhere.
    const id = await newAccount();
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 42_000, contributed: 0, closing: 43_000,
    });
    const acct = (await get(`/api/networth/assets/${id}/quarters`)) as Acct;
    expect(acct.quarters[0].beginning).toBe(42_000);
  });

  it("moves every later opening balance when a quarter is corrected", async () => {
    // Fixing a typo in Q1 must not leave Q2 opening at the old number — that
    // is the discontinuity again, arrived at by a different route.
    const id = await newAccount();
    await post(`/api/networth/assets/${id}/quarters`, { quarter: "2025-Q1", beginning: 10_000, contributed: 0, closing: 11_000 });
    await post(`/api/networth/assets/${id}/quarters`, { quarter: "2025-Q2", contributed: 0, closing: 12_000 });
    await post(`/api/networth/assets/${id}/quarters`, { quarter: "2025-Q3", contributed: 0, closing: 13_000 });

    // Q1 actually closed at 11,500.
    await post(`/api/networth/assets/${id}/quarters`, { quarter: "2025-Q1", beginning: 10_000, contributed: 0, closing: 11_500 });

    const acct = (await get(`/api/networth/assets/${id}/quarters`)) as Acct;
    expect(acct.quarters.map((q) => q.beginning)).toEqual([10_000, 11_500, 12_000]);
  });

  it("re-recording a quarter replaces it rather than adding a second", async () => {
    const id = await newAccount();
    await post(`/api/networth/assets/${id}/quarters`, { quarter: "2025-Q1", beginning: 1_000, contributed: 0, closing: 1_100 });
    await post(`/api/networth/assets/${id}/quarters`, { quarter: "2025-Q1", beginning: 1_000, contributed: 0, closing: 1_200 });
    const acct = (await get(`/api/networth/assets/${id}/quarters`)) as Acct;
    expect(acct.quarters).toHaveLength(1);
    expect(acct.quarters[0].closing).toBe(1_200);
  });
});

describe("net worth stays in step", () => {
  it("a recorded quarter moves the account's value", async () => {
    // Without this the Investments view shows a year of growth and the
    // net-worth chart shows a flat line, for the same account.
    const id = await newAccount();
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 0, contributed: 5_000, closing: 5_400,
    });
    const assets = (await get("/api/networth/assets")) as { id: number; value: number }[];
    expect(assets.find((a) => a.id === id)!.value).toBe(5_400);
  });
});

describe("feeding the retirement planner", () => {
  it("rolls tagged accounts into the planner's buckets", async () => {
    const before = await plannerBuckets();

    const trad = await newAccount("401k");
    const roth = await newAccount("roth");
    await post(`/api/networth/assets/${trad}/quarters`, { quarter: "2025-Q1", beginning: 0, contributed: 100_000, closing: 120_000 });
    await post(`/api/networth/assets/${roth}/quarters`, { quarter: "2025-Q1", beginning: 0, contributed: 40_000, closing: 55_000 });

    const after = await plannerBuckets();
    expect(after.available).toBe(true);
    expect(after.balances.trad - before.balances.trad).toBeCloseTo(120_000, 2);
    expect(after.balances.roth - before.balances.roth).toBeCloseTo(55_000, 2);
    // Basis is contributions, not the balance: the bridge spends basis before
    // 59½ and cannot touch the earnings.
    expect(after.balances.rothBasis - before.balances.rothBasis).toBeCloseTo(40_000, 2);
  });

  it("ignores untagged investments rather than guessing a tax treatment", async () => {
    const before = await plannerBuckets();
    const untagged = await newAccount(null);
    await post(`/api/networth/assets/${untagged}/quarters`, { quarter: "2025-Q1", beginning: 0, contributed: 9_000, closing: 9_000 });

    const after = await plannerBuckets();
    // Nothing moved, and no new account appeared in the list.
    expect(after.accounts).toHaveLength(before.accounts.length);
    expect(after.balances.brokerage).toBeCloseTo(before.balances.brokerage, 2);
    expect(after.balances.trad).toBeCloseTo(before.balances.trad, 2);
  });
});

describe("what needs filling in", () => {
  it("lists closed quarters with no record, and never the current one", async () => {
    const id = await newAccount();
    const acct = (await get(`/api/networth/assets/${id}/quarters`)) as Acct;
    const thisQuarter = `${new Date().getUTCFullYear()}-Q${Math.floor(new Date().getUTCMonth() / 3) + 1}`;
    expect(acct.missing.length).toBeGreaterThan(0);
    expect(acct.missing).not.toContain(thisQuarter);
  });
});

/**
 * Unvested RSUs, through the whole stack.
 *
 * Two totals must never contain this number: net worth, and the retirement
 * planner's brokerage bucket. Unvested shares vanish if you leave, so counting
 * them as a balance overstates what you have, and letting the bridge spend
 * them is the sharper version of the same mistake — that calculation decides
 * whether you can retire early.
 */
describe("unvested shares stay out of the totals", () => {
  it("net worth counts the vested value only", async () => {
    // Measured as a delta: the demo profile already holds assets, and an
    // absolute total would be asserting their value rather than this one's.
    const before = ((await get("/api/networth/summary")) as { totalAssets: number }).totalAssets;

    const id = await newAccount("rsu");
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 0, contributed: 0, closing: 20_000, unvested: 80_000,
    });

    const assets = (await get("/api/networth/assets")) as { id: number; value: number }[];
    expect(assets.find((a) => a.id === id)!.value).toBe(20_000);

    const after = ((await get("/api/networth/summary")) as { totalAssets: number }).totalAssets;
    // Net worth moved by the vested value alone. The 80,000 promise is nowhere
    // in it — had it been folded in, this would read 100,000.
    expect(after - before).toBeCloseTo(20_000, 2);
  });

  it("the retirement planner never sees it", async () => {
    const before = await plannerBuckets();
    const id = await newAccount("rsu");
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 0, contributed: 0, closing: 20_000, unvested: 80_000,
    });
    const after = await plannerBuckets();
    // The vested 20,000 arrives; the 80,000 promise does not. Folded in, this
    // delta would read 100,000.
    expect(after.balances.brokerage - before.balances.brokerage).toBeCloseTo(20_000, 2);
  });

  it("reports it alongside, so it isn't simply lost", async () => {
    const id = await newAccount("rsu");
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 0, contributed: 0, closing: 20_000, unvested: 80_000,
    });
    const acct = (await get(`/api/networth/assets/${id}/quarters`)) as Acct & {
      totals: { unvested: number };
    };
    expect(acct.totals.unvested).toBe(80_000);
  });

  it("works out what vested between quarters", async () => {
    const id = await newAccount("rsu");
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 0, contributed: 0, closing: 20_000, unvested: 80_000,
    });
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q2", contributed: 0, closing: 45_000, unvested: 60_000,
    });
    const acct = (await get(`/api/networth/assets/${id}/quarters`)) as Acct & {
      quarters: { vested: number | null }[];
    };
    expect(acct.quarters[0].vested).toBeNull();   // nothing before it to compare
    expect(acct.quarters[1].vested).toBe(20_000);
  });

  it("leaves non-RSU accounts untouched by any of this", async () => {
    const id = await newAccount("401k");
    await post(`/api/networth/assets/${id}/quarters`, {
      quarter: "2025-Q1", beginning: 0, contributed: 10_000, closing: 11_000,
    });
    const acct = (await get(`/api/networth/assets/${id}/quarters`)) as Acct & {
      totals: { unvested: number };
    };
    expect(acct.totals.unvested).toBe(0);
  });
});
