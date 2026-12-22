/**
 * The same statement imported twice is caught even when the account differs.
 *
 * The stored duplicate hash includes the account, so re-importing a statement
 * with "Not sure — skip for now" after importing it into "Chase checking"
 * (or the other way round) used to create every row again and double the
 * totals. Now the preview also flags rows whose date, amount and description
 * match a stored transaction under any account (or none), says where, and the
 * commit refuses them unless "Import anyway" was ticked — in both builds.
 *
 * Also: where the import dialog's account choice starts, and that a typed but
 * not-"added" account name becomes the import's account.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import type { AccountDTO, ImportPreview } from "@shared/types";

const TMP = path.join(os.tmpdir(), `ik-cross-dup-${process.pid}-${Date.now()}`);
fs.mkdirSync(TMP, { recursive: true });
process.env.IKID_DATA_DIR = TMP;
execSync(`npx prisma db push --skip-generate --schema prisma/schema.prisma`, {
  cwd: path.resolve(__dirname, "../.."),
  env: { ...process.env, IKID_DATABASE_URL: "file:" + path.join(TMP, "ikid.db") },
  stdio: "ignore",
});

const { prisma } = await import("../lib/prisma.js");
const { seedDefaults } = await import("../services/seedDefaults.js");
const importService = await import("../services/importService.js");
const demo = await import("../../../client/src/demo/index.js");
const { reviewRowStatus } = await import("../../../client/src/lib/phoneUi.js");
const { accountNoteLine, defaultImportAccount, existingAccountNamed, importAccountStep } =
  await import("../../../client/src/lib/importAccount.js");
const { lookalikeKey, dateSpan } = await import("../services/importCore.js");

const STMT = fs.readFileSync(path.resolve(__dirname, "../../../docs/reviews/2026-12-no-install-app/stmt.csv"), "utf8");

/** Same day as stmt.csv's Safeway row, different amount; and a new shop that day. */
const SAME_DAY_DIFFERENT = [
  "Date,Description,Amount",
  "11/03/2026,SAFEWAY #0456 OAKLAND CA,-12.34",
  "11/03/2026,BLUE BOTTLE COFFEE OAKLAND,-6.45",
].join("\n");

type Override = { force?: boolean; skip?: boolean };
const asCommitRows = (p: ImportPreview, override: (i: number) => Override = () => ({})) =>
  p.rows.map((r, i) => ({
    date: r.date, description: r.description, amount: r.amount, balance: r.balance,
    merchant: r.merchant, categoryId: r.suggestedCategoryId, ...override(i),
  }));

// ---------------------------------------------------------------------------
// Browser build
// ---------------------------------------------------------------------------

function csvForm(content: string, accountId: number | null, name = "stmt.csv") {
  const f = new FormData();
  f.append("file", new File([content], name, { type: "text/csv" }));
  if (accountId != null) f.append("accountId", String(accountId));
  return f;
}
const browser = {
  async fresh() {
    demo.setPersistBackend(demo.memoryBackend());
    await demo.handle("POST", "/api/demo/start-own", undefined);
  },
  account: (name: string) =>
    demo.handle("POST", "/api/accounts", { name, type: "checking" }) as Promise<AccountDTO>,
  preview: (content: string, accountId: number | null) =>
    demo.handle("POST", "/api/imports/preview", csvForm(content, accountId)) as Promise<ImportPreview>,
  commit: (p: ImportPreview, accountId: number | null, override?: (i: number) => Override) =>
    demo.handle("POST", "/api/imports/commit", {
      filename: p.filename, fileType: p.fileType, accountId, rows: asCommitRows(p, override),
    }) as Promise<{ created: number; duplicates: number }>,
  async count() {
    const res = (await demo.handle("GET", "/api/transactions?pageSize=1", undefined)) as { total: number };
    return res.total;
  },
};

// ---------------------------------------------------------------------------
// Installed build, on a throwaway SQLite database
// ---------------------------------------------------------------------------

const server = {
  async fresh() {
    await prisma.transaction.deleteMany();
    await prisma.import.deleteMany();
    await prisma.account.deleteMany();
    await prisma.rule.deleteMany();
    await prisma.merchantAlias.deleteMany();
    await prisma.merchant.deleteMany();
    await prisma.budget.deleteMany();
    await prisma.category.deleteMany();
    await prisma.setting.deleteMany();
    await seedDefaults(prisma);
  },
  account: async (name: string) => prisma.account.create({ data: { name, type: "checking" } }),
  preview: (content: string, accountId: number | null) => importService.previewCsv("stmt.csv", content, accountId),
  commit: (p: ImportPreview, accountId: number | null, override?: (i: number) => Override) =>
    importService.commitImport(p.filename, p.fileType, asCommitRows(p, override), accountId),
  count: () => prisma.transaction.count(),
};

afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const builds = [["browser", browser], ["server", server]] as const;

describe.each(builds)("a statement imported again under another account (%s)", (_name, b) => {
  it("into an account first, then with no account: all 15 flagged, none created", async () => {
    await b.fresh();
    const chase = await b.account("Chase checking");
    const first = await b.preview(STMT, chase.id);
    expect(first.duplicates).toBe(0);
    expect(await b.commit(first, chase.id)).toMatchObject({ created: 15 });

    const again = await b.preview(STMT, null);
    expect(again.duplicates).toBe(15);
    for (const r of again.rows) {
      expect(r.duplicate, r.description).toBe(true);
      expect(r.alreadyIn).toEqual({ accountId: chase.id, accountName: "Chase checking" });
      expect(reviewRowStatus(r)?.label).toBe("Already in Ikid (in Chase checking)");
    }
    // Even a client that ignores the flags gets nothing created.
    expect(await b.commit(again, null)).toMatchObject({ created: 0, duplicates: 15 });
    expect(await b.count()).toBe(15);
    // The review's own commit (flagged rows skipped) creates nothing either.
    expect(await b.commit(again, null, () => ({ skip: true }))).toMatchObject({ created: 0 });
    expect(await b.count()).toBe(15);
  }, slow(30_000));

  it("\"Import anyway\" still lets a flagged row through", async () => {
    await b.fresh();
    const chase = await b.account("Chase checking");
    await b.commit(await b.preview(STMT, chase.id), chase.id);
    const again = await b.preview(STMT, null);
    expect(await b.commit(again, null, (i) => (i === 0 ? { force: true } : { skip: true }))).toMatchObject({ created: 1 });
    expect(await b.count()).toBe(16);
  }, slow(30_000));

  it("with no account first, then into an account: flagged as \"no account\"", async () => {
    await b.fresh();
    expect(await b.commit(await b.preview(STMT, null), null)).toMatchObject({ created: 15 });
    const chase = await b.account("Chase checking");

    const again = await b.preview(STMT, chase.id);
    expect(again.duplicates).toBe(15);
    for (const r of again.rows) {
      expect(r.alreadyIn).toEqual({ accountId: null, accountName: null });
      expect(reviewRowStatus(r)?.label).toBe("Already in Ikid (no account)");
    }
    expect(await b.commit(again, chase.id)).toMatchObject({ created: 0, duplicates: 15 });
    expect(await b.count()).toBe(15);
  }, slow(30_000));

  it("a different transaction on the same day isn't flagged", async () => {
    await b.fresh();
    const chase = await b.account("Chase checking");
    await b.commit(await b.preview(STMT, chase.id), chase.id);

    const p = await b.preview(SAME_DAY_DIFFERENT, null);
    expect(p.rows.map((r) => r.duplicate)).toEqual([false, false]);
    expect(p.rows.map((r) => r.alreadyIn)).toEqual([null, null]);
    expect(await b.commit(p, null)).toMatchObject({ created: 2 });
  }, slow(30_000));

  it("the same account keeps the plain wording, and repeats within a file are unchanged", async () => {
    await b.fresh();
    const chase = await b.account("Chase checking");
    await b.commit(await b.preview(STMT, chase.id), chase.id);
    const again = await b.preview(STMT, chase.id);
    expect(again.rows.every((r) => r.duplicate && r.alreadyIn == null)).toBe(true);
    expect(reviewRowStatus(again.rows[0])?.label).toBe("Already in Ikid");

    const twice = "Date,Description,Amount\n12/01/2026,CORNER CAFE,-4.50\n12/01/2026,CORNER CAFE,-4.50";
    const p = await b.preview(twice, chase.id);
    expect(p.rows.map((r) => [r.duplicate, r.alreadyIn])).toEqual([[false, null], [true, null]]);
  }, slow(30_000));
});

describe("the server's date window", () => {
  it("catches a look-alike stored later in the day on the window's last day", async () => {
    await server.fresh();
    // Entered by hand with a time of day: 18:30 UTC on the statement's last date.
    await prisma.transaction.create({
      data: {
        date: new Date("2026-11-27T18:30:00Z"), description: "WHOLEFDS OAK 10234", amount: -55.27,
        hash: "entered-by-hand",
      },
    });
    const chase = await server.account("Chase checking");
    const p = await server.preview(STMT, chase.id);
    const last = p.rows.find((r) => r.date === "2026-11-27")!;
    expect(last.duplicate).toBe(true);
    expect(last.alreadyIn).toEqual({ accountId: null, accountName: null });
    expect(p.duplicates).toBe(1);
  }, slow(20_000));

  it("dateSpan and lookalikeKey: what the window and the key are made of", () => {
    expect(dateSpan([{ date: "2026-11-27" }, { date: "bad" }, { date: "2026-11-01" }])).toEqual({ from: "2026-11-01", to: "2026-11-27" });
    expect(dateSpan([{ date: "" }])).toBeNull();
    expect(lookalikeKey({ date: "2026-11-03", amount: -84.1, description: "  safeway   #0456 " }))
      .toBe(lookalikeKey({ date: "2026-11-03", amount: -84.1, description: "SAFEWAY #0456" }));
    expect(lookalikeKey({ date: "2026-11-03", amount: -84.1, description: "SAFEWAY" }))
      .not.toBe(lookalikeKey({ date: "2026-11-03", amount: -84.12, description: "SAFEWAY" }));
  });
});

describe("import dialog: which account it starts on", () => {
  const accts = [{ id: 1 }, { id: 2 }, { id: 3 }];
  it("the only account, when there is one", () => {
    expect(defaultImportAccount([{ id: 7 }], [])).toBe(7);
  });
  it("the account last imported into, when there are several", () => {
    const status = [
      { id: null, lastImportAt: "2026-12-10T00:00:00Z" }, // "no account" doesn't count
      { id: 1, lastImportAt: "2026-11-01T00:00:00Z" },
      { id: 2, lastImportAt: "2026-12-01T00:00:00Z" },
      { id: 3, lastImportAt: null },
    ];
    expect(defaultImportAccount(accts, status)).toBe(2);
  });
  it("never \"Not sure\" by default once accounts exist: nothing imported yet means choose", () => {
    expect(defaultImportAccount(accts, accts.map((a) => ({ id: a.id, lastImportAt: null })))).toBe("choose");
  });
  it("no accounts: no account (the new-account fields open); opened for an account: that one", () => {
    expect(defaultImportAccount([], [])).toBe("");
    expect(defaultImportAccount(accts, [], 3)).toBe(3);
  });
});

describe("import dialog: a typed name that already exists picks that account", () => {
  const accounts = [{ id: 1, name: "Chase checking" }, { id: 2, name: "Capital One card" }];
  it("matches whatever the case and spaces, and says which one it used", () => {
    expect(existingAccountNamed(accounts, "Capital One card")?.id).toBe(2);
    expect(existingAccountNamed(accounts, "  capital ONE card ")?.id).toBe(2);
    expect(accountNoteLine("using", "Capital One card")).toBe("Using Capital One card.");
    expect(accountNoteLine("added", "Amex")).toBe("Added Amex.");
  });
  it("a different name, or none, is a new account", () => {
    expect(existingAccountNamed(accounts, "Capital One")).toBeUndefined();
    expect(existingAccountNamed(accounts, "  ")).toBeUndefined();
  });
  it("the dialog looks before it creates", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../../client/src/components/ImportDialog.tsx"), "utf8");
    const create = src.slice(src.indexOf("async function createAccount"), src.indexOf("async function addAccount"));
    expect(create.indexOf("existingAccountNamed(accounts, name)")).toBeGreaterThan(-1);
    expect(create.indexOf("existingAccountNamed(accounts, name)")).toBeLessThan(create.indexOf('api.post<AccountDTO>("/api/accounts"'));
  });
});

describe("import dialog: a typed account name is never dropped", () => {
  it("a name typed but not added is created and used", () => {
    expect(importAccountStep({ addingAccount: true, newName: "  BofA checking ", accountId: "", accountCount: 0 }))
      .toEqual({ kind: "create", name: "BofA checking" });
    expect(importAccountStep({ addingAccount: true, newName: "BofA checking", accountId: 2, accountCount: 2 }))
      .toEqual({ kind: "create", name: "BofA checking" });
  });
  it("an empty new-account choice doesn't fall back to another account", () => {
    expect(importAccountStep({ addingAccount: true, newName: " ", accountId: "", accountCount: 0 }))
      .toEqual({ kind: "use", accountId: null });
    expect(importAccountStep({ addingAccount: true, newName: "", accountId: 2, accountCount: 2 }).kind).toBe("choose");
  });
  it("no choice made yet asks for one; a picked account or \"Not sure\" is used", () => {
    expect(importAccountStep({ addingAccount: false, newName: "", accountId: "choose", accountCount: 2 }).kind).toBe("choose");
    expect(importAccountStep({ addingAccount: false, newName: "", accountId: 2, accountCount: 2 }))
      .toEqual({ kind: "use", accountId: 2 });
    expect(importAccountStep({ addingAccount: false, newName: "", accountId: "", accountCount: 2 }))
      .toEqual({ kind: "use", accountId: null });
  });
  it("in the browser: the created account is the import's account", async () => {
    await browser.fresh();
    const step = importAccountStep({ addingAccount: true, newName: "BofA checking", accountId: "", accountCount: 0 });
    expect(step.kind).toBe("create");
    const created = await browser.account((step as { name: string }).name);
    const p = await browser.preview(STMT, created.id);
    expect(await browser.commit(p, created.id)).toMatchObject({ created: 15 });
    const imports = (await demo.handle("GET", "/api/imports", undefined)) as { accountId: number | null }[];
    expect(imports.map((i) => i.accountId)).toEqual([created.id]);
    const status = (await demo.handle("GET", "/api/accounts/status", undefined)) as { id: number | null; txnCount: number; name: string }[];
    expect(status.find((s) => s.id === created.id)).toMatchObject({ name: "BofA checking", txnCount: 15 });
  }, slow(30_000));
});
