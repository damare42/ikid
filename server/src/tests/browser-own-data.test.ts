/**
 * "Start with my own data" in the browser version.
 *
 * The browser holds one dataset, either the generated demo or the visitor's
 * own. What these pin is the safety property: nothing that regenerates the
 * demo can ever run over someone's own data.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import { DemoHttpError, flush, handle, memoryBackend, setPersistBackend } from "../../../client/src/demo/index.js";

type Status = { isDemo: boolean; canLoadHere: boolean; blockedReason: string | null };
const status = () => handle("GET", "/api/demo/status", undefined) as Promise<Status>;
const total = async () =>
  ((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total;

let backend: ReturnType<typeof memoryBackend>;
beforeEach(() => {
  backend = memoryBackend();
  setPersistBackend(backend);
});

describe("starting with your own data", () => {
  it("first visit holds nothing until a choice; sample data is one choice", async () => {
    expect((await status()).isDemo).toBe(false);
    expect(await total()).toBe(0);
    await handle("POST", "/api/demo/load", undefined);
    expect((await status()).isDemo).toBe(true);
    expect(await total()).toBeGreaterThan(500);
  }, slow(30_000));

  it("start-own empties it but keeps default categories and rules, and it sticks", async () => {
    await status();
    await handle("POST", "/api/demo/start-own", undefined);
    expect(await total()).toBe(0);
    const cats = (await handle("GET", "/api/categories", undefined)) as unknown[];
    expect(cats.length).toBeGreaterThan(5);
    expect((await status()).isDemo).toBe(false);

    await flush();
    setPersistBackend(backend); // reload
    expect((await status()).isDemo).toBe(false);
    expect(await total()).toBe(0);
  }, slow(30_000));

  it("refuses to reset or load demo data over the visitor's own data", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await handle("POST", "/api/goals", { name: "Mine" });

    await expect(handle("POST", "/api/demo/reset", undefined)).rejects.toBeInstanceOf(DemoHttpError);
    await expect(handle("POST", "/api/demo/load", undefined)).rejects.toBeInstanceOf(DemoHttpError);
    await expect(handle("POST", "/api/demo/start-own", undefined)).rejects.toBeInstanceOf(DemoHttpError);

    const s = await status();
    expect(s.canLoadHere).toBe(false);
    expect(s.blockedReason).toMatch(/your own data/);
    const goals = (await handle("GET", "/api/goals", undefined)) as { name: string }[];
    expect(goals.map((g) => g.name)).toEqual(["Mine"]);
  }, slow(30_000));

  it("an empty browser can go back to the demo", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    expect((await status()).canLoadHere).toBe(true);
    await handle("POST", "/api/demo/load", undefined);
    expect((await status()).isDemo).toBe(true);
    expect(await total()).toBeGreaterThan(500);
  }, slow(30_000));

  // Until now the browser build only ever ran on the generated world, so no
  // screen had been asked to render an empty one. A blank store is now the
  // first thing a real user sees.
  it("answers every screen's request with an empty store", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    const endpoints = [
      "/api/settings", "/api/categories", "/api/merchants", "/api/accounts", "/api/accounts/status",
      "/api/rules", "/api/tags", "/api/imports", "/api/budgets", "/api/goals",
      "/api/transactions?page=1&pageSize=25", "/api/analytics/summary", "/api/analytics/monthly?months=12",
      "/api/analytics/weekly?weeks=12", "/api/analytics/yearly", "/api/analytics/categories",
      "/api/analytics/merchants?limit=10", "/api/analytics/largest?limit=5", "/api/analytics/recurring",
      "/api/analytics/savings", "/api/analytics/insights", "/api/analytics/csp",
      "/api/analytics/month-breakdown", "/api/networth/summary", "/api/networth/history?months=12",
      "/api/networth/assets", "/api/bills?horizon=30", "/api/calc/saved", "/api/calc/debts",
      "/api/retirement/prefill", "/api/planner/status", "/api/planner/conversations",
      "/api/demo/status", "/api/settings/export.json",
    ];
    const failures: string[] = [];
    for (const url of endpoints) {
      try {
        await handle("GET", url, undefined);
      } catch (e) {
        failures.push(`${url}: ${(e as Error).message}`);
      }
    }
    expect(failures).toEqual([]);
  }, slow(30_000));
});
