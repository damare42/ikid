/**
 * "Now" in the browser build.
 *
 * The browser app took its newest transaction as "now". Someone who imported
 * November's statement on 26 December saw "November 2026, month to date", no
 * spending-plan verdict, a year to date that stopped at their last import,
 * and a budget page on November. The installed app compares with today, so
 * the same statement gave different answers there.
 *
 * The browser app now uses today, as the server does. The hosted demo still
 * takes its newest sample transaction, so it never opens on an empty month.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DashboardSummary } from "@shared/types";

const STMT = fs.readFileSync(path.resolve(__dirname, "../../../docs/reviews/2026-12-no-install-app/stmt.csv"), "utf8");
const TODAY = new Date("2026-12-26T15:00:00Z"); // the statement runs to 27 November

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  (globalThis as { __IKID_BUILD__?: string }).__IKID_BUILD__ = "app";
  vi.resetModules();
});

/** A fresh browser app with November's statement imported, on 26 December. */
async function appWithNovember() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
  vi.resetModules();
  const demo = await import("../../../client/src/demo/index.js");
  demo.setPersistBackend(demo.memoryBackend());
  await demo.handle("POST", "/api/demo/start-own", undefined);
  const form = new FormData();
  form.append("file", new File([STMT], "stmt.csv", { type: "text/csv" }));
  const preview = (await demo.handle("POST", "/api/imports/preview", form)) as {
    filename: string; fileType: string;
    rows: { date: string; description: string; amount: number; balance: number | null; merchant: string; suggestedCategoryId: number | null }[];
  };
  await demo.handle("POST", "/api/imports/commit", {
    filename: preview.filename,
    fileType: preview.fileType,
    accountId: null,
    rows: preview.rows.map((r) => ({
      date: r.date, description: r.description, amount: r.amount, balance: r.balance,
      merchant: r.merchant, categoryId: r.suggestedCategoryId,
    })),
  });
  return <T>(url: string) => demo.handle("GET", url, undefined) as Promise<T>;
}

describe("the browser app's 'now' is today", () => {
  it("calls November finished once it is", async () => {
    const get = await appWithNovember();
    const nov = await get<DashboardSummary>("/api/analytics/summary?month=2026-11");
    expect(nov.complete).toBe(true);
    const csp = await get<{ complete: boolean }>("/api/analytics/csp?month=2026-11");
    expect(csp.complete).toBe(true);
  });

  it("opens the dashboard on November, finished, not 'month to date'", async () => {
    const get = await appWithNovember();
    const s = await get<DashboardSummary>("/api/analytics/summary");
    expect(s.month).toBe("2026-11");
    expect(s.complete).toBe(true);
  });

  it("runs the year to date up to today, not the last import", async () => {
    const get = await appWithNovember();
    const ytd = await get<DashboardSummary>("/api/analytics/summary?range=ytd");
    expect(ytd.to.slice(0, 10)).toBe("2026-12-26");
    expect(ytd.complete).toBe(false);
  });

  it("puts budgets on this month, as the installed app does", async () => {
    const get = await appWithNovember();
    const budgets = await get<unknown[]>("/api/budgets");
    expect(Array.isArray(budgets)).toBe(true);
    const { clockNow } = await import("../../../client/src/demo/data.js");
    expect(clockNow().toISOString().slice(0, 10)).toBe("2026-12-26");
  });

  it("still reads 'observed through' from the data", async () => {
    await appWithNovember();
    const { latestDate } = await import("../../../client/src/demo/data.js");
    expect(latestDate().toISOString().slice(0, 10)).toBe("2026-11-27");
  });
});

describe("the hosted demo's 'now' is its newest sample transaction", () => {
  it("so it never opens on an empty month", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    vi.resetModules();
    vi.stubGlobal("__IKID_BUILD__", "demo");
    const { clockNow, latestDate } = await import("../../../client/src/demo/data.js");
    const { insert } = await import("../../../client/src/demo/store.js");
    insert("transaction", { date: new Date("2026-06-10T12:00:00Z"), amount: -5, description: "X" });
    expect(clockNow().getTime()).toBe(latestDate().getTime());
  });
});
