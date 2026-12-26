/**
 * The polish pass after the Phase 1 design re-check
 * (docs/reviews/2026-12-no-install-app/design-ux-recheck.md).
 *
 * - The done step's "skipped N already in Ikid" counts the rows the review
 *   flagged and the person left unticked, which go to the commit as `skip`.
 * - Re-importing a file that's all already in Ikid says so, instead of a
 *   green "Everything has a category." beside "Import 0 transactions".
 * - "Add a transaction by hand" opens on Expense with no category.
 * - Every change made through the in-browser API announces itself, so the
 *   backup reminder counts a transaction added by hand without a reload.
 * - Tap targets, focus rings and borders the re-check measured (source checks:
 *   there's no DOM in these tests; the sizes were measured with Playwright).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportPreview } from "@shared/types";

// lib/api.ts reaches the in-browser API as "@demo" (an alias in the client's
// Vite config); here it is the same module the rest of this file uses.
vi.mock("@demo", () => import("../../../client/src/demo/index.js"));

const demo = await import("../../../client/src/demo/index.js");
const { checkCounts, checkSummary, nothingNewLine, skippedAsDuplicates, importedLine } =
  await import("../../../client/src/lib/phoneUi.js");
const { manualEntryDefaults } = await import("../../../client/src/lib/manualEntry.js");
const { changesData, DATA_CHANGED_EVENT } = await import("../../../client/src/lib/appEvents.js");

const ROOT = path.resolve(__dirname, "../../..");
const src = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const STMT = src("docs/reviews/2026-12-no-install-app/stmt.csv");

function csvForm(content: string) {
  const f = new FormData();
  f.append("file", new File([content], "stmt.csv", { type: "text/csv" }));
  return f;
}
const preview = () => demo.handle("POST", "/api/imports/preview", csvForm(STMT)) as Promise<ImportPreview>;
/** What ImportDialog sends: flagged rows go as `skip` unless "Import anyway" was ticked. */
const commit = (p: ImportPreview, force: (i: number) => boolean = () => false) =>
  demo.handle("POST", "/api/imports/commit", {
    filename: p.filename, fileType: p.fileType, accountId: null,
    rows: p.rows.map((r, i) => ({
      date: r.date, description: r.description, amount: r.amount, balance: r.balance,
      merchant: r.merchant, categoryId: r.suggestedCategoryId,
      skip: !r.valid || (r.duplicate && !force(i)), force: force(i),
    })),
  }) as Promise<{ created: number; duplicates: number }>;

describe("re-importing a statement that's already in Ikid", () => {
  beforeEach(async () => {
    demo.setPersistBackend(demo.memoryBackend());
    await demo.handle("POST", "/api/demo/start-own", undefined);
    await commit(await preview());
  });

  it("the done step counts the flagged rows it left out", async () => {
    const again = await preview();
    const total = again.rows.length;
    expect(total).toBeGreaterThan(1);
    expect(again.rows.every((r) => r.duplicate)).toBe(true);

    // Import just one of them anyway.
    const res = await commit(again, (i) => i === 0);
    expect(res.created).toBe(1);
    // The server alone says 0: it never saw the skipped rows as candidates.
    expect(res.duplicates).toBe(0);
    const rows = again.rows.map((r, i) => ({ ...r, force: i === 0 }));
    expect(skippedAsDuplicates(rows, res.duplicates)).toBe(total - 1);
    expect(importedLine(res.created, skippedAsDuplicates(rows, res.duplicates)))
      .toBe(`Imported 1 transaction, skipped ${total - 1} already in Ikid.`);
  });

  it("says there's nothing new instead of 'Everything has a category.'", async () => {
    const again = await preview();
    const n = again.rows.length;
    // What used to show: the reassurance, beside a disabled "Import 0".
    expect(checkSummary(checkCounts(again.rows)).headline).toBe("Everything has a category.");
    expect(nothingNewLine(again.rows)).toBe(`All ${n} rows are already in Ikid. Nothing new to import.`);
    // Ticking "Import anyway" on any row brings the normal review back.
    expect(nothingNewLine(again.rows.map((r, i) => ({ ...r, force: i === 0 })))).toBeNull();
  });
});

describe("nothing new to import", () => {
  const dup = { valid: true, duplicate: true, problems: [] as string[] };
  const fresh = { valid: true, duplicate: false, problems: [] as string[] };
  const bad = { valid: false, duplicate: false, problems: ["no date"] };
  it("is silent while anything would be imported, or for an empty or unreadable file", () => {
    expect(nothingNewLine([dup, fresh])).toBeNull();
    expect(nothingNewLine([])).toBeNull();
    expect(nothingNewLine([bad, bad])).toBeNull();
  });
  it("says one row, or a mix with unreadable rows, in plain words", () => {
    expect(nothingNewLine([dup])).toBe("This row is already in Ikid. Nothing new to import.");
    expect(nothingNewLine([dup, dup, bad])).toBe(
      "Nothing new to import: 2 rows are already in Ikid and 1 row couldn't be read.");
  });
  it("adds any the server caught at commit to the done step's count", () => {
    expect(skippedAsDuplicates([dup, dup, { ...dup, force: true }, fresh, bad], 2)).toBe(4);
  });
});

describe("adding a transaction by hand", () => {
  it("opens on Expense with no category", () => {
    const d = manualEntryDefaults([]);
    expect(d.kind).toBe("expense");
    expect(d.categoryId).toBe("");
    expect(d.accountId).toBe("");
  });
  it("picks the account when there is only one", () => {
    expect(manualEntryDefaults([{ id: 7 }]).accountId).toBe(7);
    expect(manualEntryDefaults([{ id: 7 }, { id: 8 }]).accountId).toBe("");
  });
  it("the dialog uses those defaults rather than Income and Salary", () => {
    const tx = src("client/src/pages/Transactions.tsx");
    const add = tx.slice(tx.indexOf("function AddDialog"), tx.indexOf("function EditDialog"));
    expect(add).toMatch(/manualEntryDefaults\(/);
    expect(add).not.toMatch(/useState<"income" \| "expense">\("income"\)/);
  });
});

describe("the backup reminder hears about every change", () => {
  it("counts writes, not reads or reading a statement for review", () => {
    expect(changesData("POST", "/api/transactions")).toBe(true);
    expect(changesData("PATCH", "/api/transactions/4")).toBe(true);
    expect(changesData("DELETE", "/api/rules/2")).toBe(true);
    expect(changesData("post", "/api/transactions/bulk-delete")).toBe(true);
    expect(changesData("GET", "/api/demo/status")).toBe(false);
    expect(changesData("POST", "/api/imports/preview")).toBe(false);
  });

  describe("through the browser build's api", () => {
    const events: string[] = [];
    beforeEach(() => {
      events.length = 0;
      vi.stubGlobal("window", { dispatchEvent: (e: Event) => { events.push(e.type); return true; } });
      vi.stubEnv("VITE_IKID_DEMO", "1");
      demo.setPersistBackend(demo.memoryBackend());
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    it("a transaction added by hand announces a data change, and moves newSinceBackup", async () => {
      // By a path in a variable: the server's type check would otherwise
      // follow it into the client's "@demo" alias, which only Vite knows.
      const apiModule = path.join(ROOT, "client/src/lib/api.ts");
      const { api } = (await import(/* @vite-ignore */ apiModule)) as {
        api: { get<T>(p: string): Promise<T>; post<T>(p: string, b?: unknown): Promise<T> };
      };
      await demo.handle("POST", "/api/demo/start-own", undefined);
      const before = (await api.get<{ browserStorage: { newSinceBackup: number } }>("/api/demo/status"))
        .browserStorage.newSinceBackup;
      expect(events).toEqual([]);
      await api.post("/api/transactions", {
        date: "2026-12-01", description: "Cash lunch", amount: -12.5, categoryId: null, accountId: null,
      });
      expect(events).toContain(DATA_CHANGED_EVENT);
      const after = (await api.get<{ browserStorage: { newSinceBackup: number } }>("/api/demo/status"))
        .browserStorage.newSinceBackup;
      expect(after).toBe(before + 1);
    });
  });
});

describe("the done step and the reminder strip", () => {
  it("only one primary button while the backup is on offer", () => {
    const dlg = src("client/src/components/ImportDialog.tsx");
    expect(dlg).toMatch(/offeringBackup && !safeSettled \? "btn-ghost" : "btn-primary"/);
    expect(src("client/src/components/KeepItSafe.tsx")).toMatch(/onSettled\?\.\(\)/);
  });
  it("the strip stays hidden while the import dialog is open", () => {
    const dlg = src("client/src/components/ImportDialog.tsx");
    expect(dlg).toMatch(/setImportDialogOpen\(true\)/);
    expect(dlg).toMatch(/setImportDialogOpen\(false\)/);
    const banner = src("client/src/components/DemoBanner.tsx");
    const reminder = banner.slice(banner.indexOf("function BackupReminder"), banner.indexOf("function StorageWarning"));
    expect(reminder).toMatch(/if \(importOpen\) return null;/);
  });
});

describe("keyboard and touch (source checks)", () => {
  it("the backup file buttons in Settings show a focus ring", () => {
    const settings = src("client/src/pages/Settings.tsx");
    expect(settings).toMatch(/FILE_LABEL_FOCUS = "focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2"/);
    for (const label of ['"Restore from a backup file…"', "{MERGE_LABEL}"]) {
      const at = settings.indexOf(label);
      expect(at).toBeGreaterThan(-1);
      const labelTag = settings.slice(settings.lastIndexOf("<label", at), at);
      expect(labelTag).toMatch(/FILE_LABEL_FOCUS/);
    }
  });

  it("the small controls the re-check measured get the touch-size class", () => {
    const dash = src("client/src/pages/Dashboard.tsx");
    for (const text of ["Add a transaction by hand", "I have a backup file", "Month", "Year to date"]) {
      const re = new RegExp(`className=\\{?[\`"]tap-size [^\\n]*\\n(?:[^\\n]*\\n){0,2}\\s*${text}\\s*\\n`);
      expect(dash, text).toMatch(re);
    }
    expect(src("client/src/pages/Transactions.tsx")).toMatch(/tap-size[^"]*" onClick=\{\(\) => setSelectAllMatching\(true\)\}/);
    const app = src("client/src/App.tsx");
    expect(app).toMatch(/const itemCls = "tap-size /);
    expect(app).toMatch(/className="tap-size[^"]*"\s+aria-label="Close navigation"/);
    expect(src("client/src/pages/Settings.tsx")).toMatch(/btn-ghost tap-size[^"]*"\s+aria-label=\{`Delete rule/);
    expect(src("client/src/pages/Start.tsx")).toMatch(/className="tap-size [^"]*"[^>]*>\s*About Ikid/);
    expect(src("client/src/components/ImportDialog.tsx")).toMatch(/className="tap-size [^"]*"[\s\S]{0,200}Import anyway/);
    // Nothing on the label may undo it above the phone breakpoint (a tablet).
    const anyway = src("client/src/components/ImportDialog.tsx").match(/className="(tap-size [^"]*)"[\s\S]{0,200}Import anyway/)!;
    expect(anyway[1]).not.toMatch(/sm:min-h-0/);
    // And the class means 44px on a touch screen.
    const css = src("client/src/index.css");
    const coarse = css.slice(css.indexOf("@media (pointer: coarse)"));
    expect(coarse).toMatch(/\.tap-size \{\s*min-width: 44px;\s*min-height: 44px;/);
  });

  it("the avatar menu closes on Escape and gives focus back to the avatar", () => {
    const app = src("client/src/App.tsx");
    const menu = app.slice(app.indexOf("function AvatarMenu"), app.indexOf("function applyTheme"));
    expect(menu).toMatch(/e\.key !== "Escape"/);
    expect(menu).toMatch(/triggerRef\.current\?\.focus\(\)/);
  });

  it("the sample banner and Start's alerts use a full border, not a side stripe", () => {
    expect(src("client/src/pages/Start.tsx")).not.toMatch(/border-l-2/);
    const banner = src("client/src/components/DemoBanner.tsx");
    const strips = banner.slice(0, banner.indexOf("export function SampleDataCard"));
    expect(strips).not.toMatch(/border-l-2/);
  });
});
