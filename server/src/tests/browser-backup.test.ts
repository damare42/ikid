/**
 * Backup and restore in the browser version.
 *
 * The export is the installed app's lossless `ikid-export` document, so it is
 * checked against the server's own validator, and a round trip through it has
 * to reproduce the data exactly.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  DemoHttpError, LAST_EXPORT_KEY, flush, handle, memoryBackend, setPersistBackend,
} from "../../../client/src/demo/index.js";
import { parseExportDocument, type ExportDocument } from "../services/exportService.js";

const exportDoc = () => handle("GET", "/api/settings/export.json", undefined) as Promise<ExportDocument>;
const restore = (doc: unknown, mode: "merge" | "replace") => {
  const f = new FormData();
  f.append("file", new File([JSON.stringify(doc)], "backup.json", { type: "application/json" }));
  return handle("POST", `/api/settings/import.json?mode=${mode}`, f) as Promise<{
    summary: { transactions: number; duplicateTransactions: number; goals: number; assets: number };
  }>;
};
const status = () => handle("GET", "/api/demo/status", undefined) as Promise<{
  isDemo: boolean; browserStorage: { lastExportAt: string | null };
}>;
/** The document minus the parts that legitimately differ between two exports. */
const comparable = (d: ExportDocument) => ({ ...d, exportedAt: undefined });

async function ownDataWithSomeOfEverything() {
  await handle("POST", "/api/demo/start-own", undefined);
  const f = new FormData();
  f.append("file", new File([
    "Date,Description,Amount\n2026-10-01,STARBUCKS #12,-5.75\n2026-10-02,KROGER #456,-82.10\n2026-10-03,ACME PAYROLL,2500.00",
  ], "oct.csv", { type: "text/csv" }));
  const p = (await handle("POST", "/api/imports/preview", f)) as { rows: { date: string; description: string; amount: number; suggestedCategoryId: number | null }[] };
  await handle("POST", "/api/imports/commit", {
    filename: "oct.csv", fileType: "csv", accountId: null,
    rows: p.rows.map((r) => ({ ...r, categoryId: r.suggestedCategoryId })),
  });
  await handle("POST", "/api/goals", { name: "Roof", targetAmount: 12000, deadline: "2028-04-01" });
  await handle("POST", "/api/networth/assets", { name: "Car", kind: "vehicle", isLiability: false, value: 9000, date: "2026-10-01" });
}

beforeEach(() => {
  setPersistBackend(memoryBackend());
});

describe("browser backup", () => {
  it("exports a document the server's own validator accepts", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();
    expect(() => parseExportDocument(JSON.parse(JSON.stringify(doc)))).not.toThrow();
    expect(doc.data.transactions).toHaveLength(3);
    expect(doc.data.imports).toHaveLength(1);
    expect(doc.data.transactions[0].import?.filename).toBe("oct.csv");
    expect(doc.data.goals.map((g) => g.name)).toContain("Roof");
    expect(doc.data.assets.find((a) => a.name === "Car")?.snapshots).toEqual([{ date: "2026-10-01", value: 9000 }]);
  }, 30_000);

  it("round-trips exactly: export, wipe, restore, export again", async () => {
    await ownDataWithSomeOfEverything();
    const before = await exportDoc();

    setPersistBackend(memoryBackend()); // a different browser: starts on the demo
    await restore(JSON.parse(JSON.stringify(before)), "replace");
    const after = await exportDoc();

    expect(comparable(after)).toEqual(comparable(before));
    expect((await status()).isDemo).toBe(false);
  }, 30_000);

  it("a restore over the demo is still not demo after a reload", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();
    const backend = memoryBackend();
    setPersistBackend(backend);
    expect((await status()).isDemo).toBe(true);
    await restore(doc, "replace");
    await flush();
    setPersistBackend(backend); // reload
    expect((await status()).isDemo).toBe(false);
    const total = ((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total;
    expect(total).toBe(3);
  }, 30_000);

  it("re-importing the same backup with merge adds nothing", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();
    const r = await restore(doc, "merge");
    expect(r.summary).toMatchObject({ transactions: 0, duplicateTransactions: 3, goals: 0, assets: 0 });
  }, 30_000);

  it("records when a backup was made, without putting that in the file", async () => {
    await ownDataWithSomeOfEverything();
    expect((await status()).browserStorage.lastExportAt).toBeNull();
    const doc = await exportDoc();
    expect((await status()).browserStorage.lastExportAt).toBe(doc.exportedAt);
    expect(doc.data.settings[LAST_EXPORT_KEY]).toBeUndefined();

    // …and the GET that recorded it is saved, though GETs normally aren't.
    const backend = memoryBackend();
    setPersistBackend(backend);
    await ownDataWithSomeOfEverything();
    await exportDoc();
    await flush();
    setPersistBackend(backend);
    expect((await status()).browserStorage.lastExportAt).not.toBeNull();
  }, 30_000);

  it("won't merge a backup into the demo, but replace restores over it", async () => {
    await ownDataWithSomeOfEverything();
    const doc = await exportDoc();

    setPersistBackend(memoryBackend());
    expect((await status()).isDemo).toBe(true);
    await expect(restore(doc, "merge")).rejects.toThrow(/replace all/);
    await restore(doc, "replace");
    const total = ((await handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number }).total;
    expect(total).toBe(3);
  }, 30_000);

  it("rejects files that aren't an Ikid export, readably", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await expect(restore({ hello: "world" }, "merge")).rejects.toThrow(/doesn't look like an ikid export/);
    const f = new FormData();
    f.append("file", new File(["{not json"], "x.json"));
    await expect(handle("POST", "/api/settings/import.json", f)).rejects.toBeInstanceOf(DemoHttpError);
  }, 30_000);
});
