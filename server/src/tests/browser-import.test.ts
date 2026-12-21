/**
 * Importing a statement in the browser version.
 *
 * The file never leaves the tab, and the preview comes from the server's own
 * pipeline (importCore). These pin the end-to-end behaviour against the
 * in-browser store, and — for PDFs — that pdf.js in the browser reads a
 * statement into the same rows as pdf-parse on the server.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";
import type { ImportPreview } from "@shared/types";
import {
  DemoHttpError, handle, memoryBackend, pdfTextWith, setPdfTextExtractor, setPersistBackend,
} from "../../../client/src/demo/index.js";
import { parsePdfText } from "../services/parsers.js";

const CSV = [
  "Date,Description,Amount,Balance",
  "2026-10-01,STARBUCKS STORE 1234 ATLANTA GA,-5.75,994.25",
  "2026-10-02,KROGER #456,-82.10,912.15",
  "2026-10-03,ACME PAYROLL DIRECT DEP,2500.00,3412.15",
  "2026-10-04,MALEDA MARKET,-31.00,3381.15",
].join("\n");

function form(name: string, content: string | Uint8Array, type: string, accountId?: number) {
  const f = new FormData();
  f.append("file", new File([content as BlobPart], name, { type }));
  if (accountId != null) f.append("accountId", String(accountId));
  return f;
}

const preview = (f: FormData) => handle("POST", "/api/imports/preview", f) as Promise<ImportPreview>;
const commit = (p: ImportPreview, overrides: Record<string, unknown>[] = []) =>
  handle("POST", "/api/imports/commit", {
    filename: p.filename,
    fileType: p.fileType,
    accountId: null,
    rows: p.rows.map((r, i) => ({
      date: r.date, description: r.description, amount: r.amount, balance: r.balance,
      merchant: r.merchant, categoryId: r.suggestedCategoryId, ...overrides[i],
    })),
  }) as Promise<{ importId: number; created: number; duplicates: number }>;
const txns = async () =>
  ((await handle("GET", "/api/transactions?pageSize=100", undefined)) as {
    items: { description: string; category: { name: string } | null; merchant: { name: string } | null }[];
    total: number;
  });

beforeEach(async () => {
  setPersistBackend(memoryBackend());
});

describe("statement import in the browser", () => {
  it("is refused on demo data, so a real statement never mixes with invented ones", async () => {
    await handle("POST", "/api/demo/load", undefined);
    await expect(preview(form("s.csv", CSV, "text/csv"))).rejects.toThrow(/Start with my own data/);
  }, slow(30_000));

  it("previews a CSV with detected columns, suggested categories and no duplicates", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    const p = await preview(form("october.csv", CSV, "text/csv"));
    expect(p.fileType).toBe("csv");
    expect(p.totalRows).toBe(4);
    expect(p.duplicates).toBe(0);
    expect(p.detectedColumns.date).toBe("Date");
    const coffee = p.rows.find((r) => r.description.startsWith("STARBUCKS"));
    expect(coffee?.suggestedCategoryName).toBe("Coffee");
    expect(p.rows.find((r) => r.description.startsWith("KROGER"))?.suggestedCategoryName).toBe("Groceries");
  }, slow(30_000));

  it("commits, then flags and skips the same statement imported again", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    const first = await commit(await preview(form("october.csv", CSV, "text/csv")));
    expect(first).toMatchObject({ created: 4, duplicates: 0 });
    expect((await txns()).total).toBe(4);

    const again = await preview(form("october.csv", CSV, "text/csv"));
    expect(again.duplicates).toBe(4);
    const second = await commit(again);
    expect(second).toMatchObject({ created: 0, duplicates: 4 });
    expect((await txns()).total).toBe(4);
  }, slow(30_000));

  it("keeps a flagged duplicate when the user forces it", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await commit(await preview(form("a.csv", CSV, "text/csv")));
    const p = await preview(form("a.csv", CSV, "text/csv"));
    const r = await commit(p, [{ force: true }]);
    expect(r).toMatchObject({ created: 1, duplicates: 3 });
  }, slow(30_000));

  it("can be undone from the import history", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    const { importId } = await commit(await preview(form("a.csv", CSV, "text/csv")));
    const history = (await handle("GET", "/api/imports", undefined)) as { id: number; transactionCount: number }[];
    expect(history.find((i) => i.id === importId)?.transactionCount).toBe(4);
    await handle("DELETE", `/api/imports/${importId}`, undefined);
    expect((await txns()).total).toBe(0);
  }, slow(30_000));

  it("learns from a category corrected in review, and the next statement uses it", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    const cats = (await handle("GET", "/api/categories", undefined)) as { id: number; name: string }[];
    const groceries = cats.find((c) => c.name === "Groceries")!;
    const p = await preview(form("a.csv", CSV, "text/csv"));
    const i = p.rows.findIndex((r) => r.description === "MALEDA MARKET");
    const overrides: Record<string, unknown>[] = [];
    overrides[i] = { categoryId: groceries.id, learn: true };
    await commit(p, overrides);

    const next = await preview(form("nov.csv", "Date,Description,Amount\n2026-11-04,MALEDA MARKET,-12.00", "text/csv"));
    expect(next.rows[0].suggestedCategoryName).toBe("Groceries");
  }, slow(30_000));

  it("lands a later statement on a merged merchant instead of recreating the variant", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await commit(await preview(form("a.csv",
      "Date,Description,Amount\n2026-10-01,SQ *MALEDA COFFEE,-4.00\n2026-10-02,MALEDA CAFE,-5.00", "text/csv")));
    const merchants = (await handle("GET", "/api/merchants", undefined)) as { id: number; name: string }[];
    expect(merchants.length).toBe(2);
    await handle("POST", "/api/merchants/merge", { ids: merchants.map((m) => m.id), name: "Maleda" });

    await commit(await preview(form("b.csv", "Date,Description,Amount\n2026-11-01,MALEDA CAFE,-6.00", "text/csv")));
    const after = (await handle("GET", "/api/merchants", undefined)) as { name: string }[];
    expect(after.map((m) => m.name)).toEqual(["Maleda"]);
  }, slow(30_000));

  it("explains a CSV it can't read instead of failing", async () => {
    await handle("POST", "/api/demo/start-own", undefined);
    await expect(preview(form("x.csv", "Foo,Bar\n1,2", "text/csv"))).rejects.toThrow(/Could not detect required columns/);
    await expect(preview(form("x.txt", "hello", "text/plain"))).rejects.toBeInstanceOf(DemoHttpError);
  }, slow(30_000));
});

// ---------------------------------------------------------------------------
// PDF: same rows from pdf.js (browser) as from pdf-parse (server)
// ---------------------------------------------------------------------------

/** A minimal, valid one-page PDF with one text line per entry, top to bottom. */
function makePdf(lines: string[]): Uint8Array {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => "\\" + c);
  const content = "BT /F1 10 Tf\n" +
    lines.map((l, i) => `1 0 0 1 50 ${750 - i * 14} Tm (${esc(l)}) Tj`).join("\n") + "\nET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

const STATEMENT = [
  "Thistlewood Bank  Statement period Oct 2026",
  "10/01 STARBUCKS STORE 1234 -5.75 994.25",
  "10/02 KROGER #456 -82.10 912.15",
  "10/03 ACME PAYROLL DIRECT DEP 2,500.00 3,412.15",
];

describe("PDF statements", () => {
  // The fixture is a real PDF (macOS's cupsfilter, from the invented lines in
  // STATEMENT), because the hand-built one above is too minimal for
  // pdf-parse's 2017-era pdf.js, which rejects its xref table.
  it("pdf.js and pdf-parse read the same statement into the same rows", async () => {
    const pdf = new Uint8Array(readFileSync(new URL("./fixtures/statement-invented.pdf", import.meta.url)));
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const browserText = await pdfTextWith(pdfjs as never, pdf.slice().buffer);

    const { default: pdfParse } = await import("pdf-parse/lib/pdf-parse.js");
    // Loaded from an ES module (as the server loads it), pdf-parse's bundled
    // pdf.js 1.10 fails the *first* parse in a process with a bogus format
    // error and succeeds afterwards — reproducible outside vitest, absent
    // under require(). That is a server bug in its own right; here it is
    // stepped around so this test compares output, not start-up behaviour.
    await pdfParse(Buffer.from(pdf)).catch(() => undefined);
    const serverText = (await pdfParse(Buffer.from(pdf))).text;

    const browserRows = parsePdfText(browserText);
    expect(browserRows.length).toBe(3);
    expect(browserRows).toEqual(parsePdfText(serverText));
    expect(browserRows[2]).toMatchObject({ date: "2026-10-03", amount: 2500, balance: 3412.15 });
  }, slow(30_000));

  it("previews a PDF through the import route", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    setPdfTextExtractor((data) => pdfTextWith(pdfjs as never, data));
    await handle("POST", "/api/demo/start-own", undefined);
    const p = await preview(form("oct.pdf", makePdf(STATEMENT), "application/pdf"));
    expect(p.fileType).toBe("pdf");
    expect(p.totalRows).toBe(3);
    expect(p.rows[0].suggestedCategoryName).toBe("Coffee");
  }, slow(30_000));

  it("says so when a PDF has no statement lines in it", async () => {
    setPdfTextExtractor(async () => "Just a letter.\nNothing to see.");
    await handle("POST", "/api/demo/start-own", undefined);
    await expect(preview(form("letter.pdf", "x", "application/pdf"))).rejects.toThrow(/No transactions found/);
  }, slow(30_000));
});
