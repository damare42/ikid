import { useEffect, useState } from "react";
import type { AccountDTO, AccountStatusDTO, CategoryDTO, ImportPreview, ParsedRow } from "@shared/types";
import { api, IS_DEMO } from "../lib/api";
import { fmtDate, fmtMoney } from "../lib/format";
import { freshness } from "../pages/Accounts";
import { ErrorNote, Modal, Spinner } from "./ui";
import type { DemoStatusDTO } from "@shared/demo";
import { useFetch } from "../hooks/useFetch";
import { dropZoneCopy, reviewRowSkipped, reviewRowStatus } from "../lib/phoneUi";
import { START_OWN_CONFIRM } from "../lib/sampleDataCopy";

/** True on a touch screen, where there's nothing to drag a file from. */
function useCoarsePointer(): boolean {
  const [coarse] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false);
  return coarse;
}

type Stage = "pick" | "parsing" | "review" | "committing" | "done";
type ReviewRow = ParsedRow & { learn?: boolean; force?: boolean };

export function ImportDialog({ onClose, onImported, initialAccountId }: {
  onClose: () => void; onImported: () => void; initialAccountId?: number | null;
}) {
  const [stage, setStage] = useState<Stage>("pick");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [status, setStatus] = useState<AccountStatusDTO[]>([]);
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [accountId, setAccountId] = useState<number | "">(initialAccountId ?? "");
  const [dragOver, setDragOver] = useState(false);
  const [result, setResult] = useState<{ created: number; duplicates: number } | null>(null);
  // Browser build only: is it showing the generated demo, or the visitor's own data?
  const { data: demoStatus } = useFetch<DemoStatusDTO>(IS_DEMO ? "/api/demo/status" : null);
  const [startingOwn, setStartingOwn] = useState(false);
  const [confirmingOwn, setConfirmingOwn] = useState(false);
  const [parsingPdf, setParsingPdf] = useState(false);
  const drop = dropZoneCopy(useCoarsePointer());

  async function startOwn() {
    setStartingOwn(true);
    try {
      await api.post("/api/demo/start-own");
      window.location.hash = "#/";
      window.location.reload();
    } catch (e) {
      setError((e as Error).message);
      setStartingOwn(false);
    }
  }

  useEffect(() => {
    api.get<AccountDTO[]>("/api/accounts").then(setAccounts).catch(() => {});
    api.get<AccountStatusDTO[]>("/api/accounts/status").then(setStatus).catch(() => {});
    api.get<CategoryDTO[]>("/api/categories").then(setCategories).catch(() => {});
  }, []);

  // Status for the currently-selected account (or the Unassigned bucket).
  const selectedStatus = status.find((s) => s.id === (accountId === "" ? null : accountId));

  async function handleFile(file: File) {
    setError(null);
    setParsingPdf(/\.pdf$/i.test(file.name) || file.type === "application/pdf");
    setStage("parsing");
    const form = new FormData();
    form.append("file", file);
    if (accountId) form.append("accountId", String(accountId));
    try {
      const p = await api.upload<ImportPreview>("/api/imports/preview", form);
      setPreview(p);
      setRows(p.rows);
      setStage("review");
    } catch (e: any) {
      setError(e.message);
      setStage("pick");
    }
  }

  async function commit() {
    if (!preview) return;
    setStage("committing");
    try {
      const res = await api.post<{ created: number; duplicates: number }>("/api/imports/commit", {
        filename: preview.filename,
        fileType: preview.fileType,
        accountId: accountId || null,
        rows: rows.map((r) => ({
          date: r.date,
          description: r.description,
          amount: r.amount,
          balance: r.balance,
          refNumber: r.refNumber,
          merchant: r.merchant,
          categoryId: r.suggestedCategoryId,
          skip: !r.valid || (r.duplicate && !r.force),
          learn: r.learn ?? false,
          force: r.force ?? false,
        })),
      });
      setResult(res);
      setStage("done");
      onImported();
    } catch (e: any) {
      setError(e.message);
      setStage("review");
    }
  }

  function updateRow(i: number, patch: Partial<ReviewRow>) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  function categorySelect(r: ReviewRow, i: number, width = "") {
    return (
      <select
        className={`input !py-0.5 ${width}`}
        aria-label={`Category for ${r.description}`}
        value={r.suggestedCategoryId ?? ""}
        onChange={(e) => {
          const id = e.target.value ? Number(e.target.value) : null;
          // Manual correction — remember it as a learned rule on commit.
          updateRow(i, {
            suggestedCategoryId: id,
            suggestedCategoryName: categories.find((c) => c.id === id)?.name ?? null,
            learn: id != null,
          });
        }}
      >
        <option value="">Unknown</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    );
  }

  const importable = rows.filter((r) => r.valid && (!r.duplicate || r.force)).length;
  const dupCount = rows.filter((r) => r.duplicate).length;
  const forcedCount = rows.filter((r) => r.duplicate && r.force).length;
  const allDupForced = dupCount > 0 && forcedCount === dupCount;
  function toggleAllDuplicates() {
    const next = !allDupForced;
    setRows((rs) => rs.map((r) => (r.duplicate ? { ...r, force: next } : r)));
  }

  // The browser version imports for real — the file is read inside this tab
  // and never uploaded — but never into the generated demo. A real statement
  // mixed in with invented transactions would make every total meaningless,
  // so on demo data the dialog explains and offers a clean start instead.
  if (IS_DEMO && !demoStatus) {
    return (
      <Modal title="Import statement" onClose={onClose}>
        <Spinner />
      </Modal>
    );
  }
  // Asked inline, in this same dialog: a second dialog on top of this one
  // would be one more thing to close.
  if (IS_DEMO && demoStatus?.isDemo && confirmingOwn) {
    return (
      <Modal title={START_OWN_CONFIRM.title} onClose={onClose}>
        <div className="space-y-4 text-sm">
          {error && <ErrorNote message={error} />}
          <p className="text-slate-700 dark:text-slate-300">{START_OWN_CONFIRM.body}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button className="btn-ghost" onClick={() => setConfirmingOwn(false)} disabled={startingOwn}>
              {START_OWN_CONFIRM.cancelLabel}
            </button>
            <button className="btn-primary" onClick={startOwn} disabled={startingOwn} data-autofocus="">
              {startingOwn ? "Clearing…" : START_OWN_CONFIRM.confirmLabel}
            </button>
          </div>
        </div>
      </Modal>
    );
  }
  if (IS_DEMO && demoStatus?.isDemo) {
    return (
      <Modal title="Import statement" onClose={onClose}>
        <div className="space-y-3 text-sm">
          {error && <ErrorNote message={error} />}
          <p className="text-slate-700 dark:text-slate-300">
            <b>You're looking at sample data.</b> Your statement won't be mixed in with two years of
            made-up transactions. Start with your own data and add it to an empty Ikid instead.
          </p>
          <div className="rounded-surface border border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-1.5 font-semibold">What happens to your file</div>
            <ul className="list-disc space-y-1 pl-5 text-slate-600 dark:text-slate-400">
              <li>It's read <b>inside this browser tab</b>. It isn't uploaded; there's no server
                  to upload it to.</li>
              <li>The transactions are saved in this browser's own storage, on this device only.</li>
              <li>Drop a CSV or PDF from any bank. The columns are detected, not configured, and
                  re-importing an overlapping statement skips the duplicates.</li>
            </ul>
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button className="btn-ghost" onClick={onClose}>Keep the sample data</button>
            <button className="btn-primary" onClick={() => setConfirmingOwn(true)}>
              Start with my own data
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    // Reading or saving can't be abandoned halfway, so the dialog stays put
    // until it finishes.
    <Modal
      title="Import statement"
      onClose={onClose}
      wide={stage === "review"}
      dismissible={stage !== "parsing" && stage !== "committing"}
    >
      {error && <div className="mb-3"><ErrorNote message={error} /></div>}

      {stage === "pick" && (
        <div className="space-y-4">
          {IS_DEMO && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              🔒 Your file is read inside this browser tab and saved on this device only. Nothing is uploaded.
            </p>
          )}
          <div>
            <label className="label" htmlFor="import-account">Account (optional)</label>
            <select id="import-account" className="input w-full" value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">— No account —</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            {selectedStatus && selectedStatus.txnCount > 0 ? (
              <div className="mt-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60">
                Latest on file: <b>{selectedStatus.latestTxnDate ? fmtDate(selectedStatus.latestTxnDate) : "—"}</b>
                {" "}<span className="text-slate-500 dark:text-slate-400">({freshness(selectedStatus.latestTxnDate).label})</span>.
                {selectedStatus.latestTxnDate && (
                  <> Upload transactions <b>after {fmtDate(selectedStatus.latestTxnDate)}</b> — duplicates are skipped automatically.</>
                )}
                {selectedStatus.lastImportFile && (
                  <div className="mt-0.5 text-slate-500 dark:text-slate-400">Last import: {selectedStatus.lastImportFile}</div>
                )}
              </div>
            ) : (
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                {accountId === "" ? "Tip: pick the account to see where its last upload left off." : "No transactions imported for this account yet."}
              </div>
            )}
          </div>
          {/* A label for the file input, so it is a real control: Tab reaches
              the input inside it, Enter or Space opens the file chooser, and a
              screen reader hears what it's for. The input is sr-only rather
              than hidden, because a hidden input can't take focus. */}
          <label
            htmlFor="import-file-input"
            className={`flex cursor-pointer flex-col items-center gap-2 rounded-surface border-2 border-dashed p-10 text-center transition-colors focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500 ${
              dragOver ? "border-brand-500 bg-brand-50 dark:bg-brand-900/20" : "border-slate-300 dark:border-slate-700"
            }`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
          >
            <span className="text-4xl" aria-hidden="true">📄</span>
            <span className="font-medium">{drop.title}</span>
            <span className="text-sm text-slate-500 dark:text-slate-400">{drop.hint}</span>
            <input
              id="import-file-input"
              type="file"
              accept=".csv,.pdf"
              className="sr-only"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
            />
          </label>
        </div>
      )}

      {(stage === "parsing" || stage === "committing") && <Spinner />}
      {stage === "parsing" && parsingPdf && IS_DEMO && (
        // Measured: a statement with a full embedded TrueType font took ~18s
        // in Chromium, nearly all of it pdf.js vetting the font program. A
        // silent spinner for that long reads as a hang.
        <p className="text-center text-sm text-slate-500 dark:text-slate-400">
          Reading the PDF in your browser. Some statements take up to a minute; a CSV export
          from your bank is faster if it offers one.
        </p>
      )}

      {stage === "review" && preview && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-medium">{preview.filename}</span>
            <span className="text-slate-500">{preview.totalRows} rows parsed</span>
            {dupCount > 0 && (
              <span className="flex items-center gap-2">
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                  {dupCount} duplicate{dupCount === 1 ? "" : "s"}{forcedCount > 0 ? ` · ${forcedCount} kept` : " skipped"}
                </span>
                <button className="text-xs text-brand-600 hover:underline" onClick={toggleAllDuplicates}>
                  {allDupForced ? "Skip all duplicates" : "Import all anyway"}
                </button>
              </span>
            )}
            <span className="ml-auto text-slate-500">Review & correct, then import</span>
          </div>
          <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
            {/* Phones: one card per row. The six-column table needed
                sideways scrolling to reach the amount and category, which are
                the two things you're checking. */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-slate-800">
              {rows.map((r, i) => {
                const st = reviewRowStatus(r);
                return (
                  <li key={i} className="space-y-2 p-3">
                    <div className={`space-y-2 ${reviewRowSkipped(r) ? "opacity-50" : ""}`}>
                      <div className="flex items-baseline gap-3">
                        <span className="min-w-0 flex-1 truncate font-semibold" title={r.description}>
                          {r.merchant || r.description}
                        </span>
                        <span className={`shrink-0 font-semibold tabular-nums ${r.amount < 0 ? "" : "text-emerald-600 dark:text-emerald-400"}`}>
                          {fmtMoney(r.amount, { maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="text-[13px] text-slate-600 dark:text-slate-400">{r.date}</div>
                      {categorySelect(r, i, "w-full min-h-11")}
                      <div className="truncate text-xs text-slate-500 dark:text-slate-400" title={r.description}>
                        {r.description}
                      </div>
                    </div>
                    <RowStatus status={st} force={!!r.force} onForce={(v) => updateRow(i, { force: v })} />
                  </li>
                );
              })}
            </ul>
            <table className="hidden w-full sm:table">
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
                <tr>
                  <th className="th">Date</th><th className="th">Merchant</th>
                  <th className="th text-right">Amount</th><th className="th">Category</th><th className="th">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r, i) => (
                  <tr key={i} className={reviewRowSkipped(r) ? "opacity-50" : ""}>
                    <td className="td align-top">
                      <input
                        className="input !py-0.5 w-32"
                        value={r.date}
                        aria-label={`Date for ${r.description}`}
                        onChange={(e) => updateRow(i, { date: e.target.value })}
                      />
                    </td>
                    <td className="td align-top">
                      <input
                        className="input !py-0.5 w-48"
                        value={r.merchant}
                        title={r.description}
                        aria-label={`Merchant for ${r.description}`}
                        onChange={(e) => updateRow(i, { merchant: e.target.value })}
                      />
                      {/* The bank's own text, for when the merchant guess is
                          wrong and you need to see what it was guessed from. */}
                      <div className="mt-0.5 max-w-48 truncate text-xs text-slate-500 dark:text-slate-400" title={r.description}>
                        {r.description}
                      </div>
                    </td>
                    <td className={`td align-top text-right tabular-nums ${r.amount < 0 ? "" : "text-emerald-600 dark:text-emerald-400"}`}>{fmtMoney(r.amount, { maximumFractionDigits: 2 })}</td>
                    <td className="td align-top">{categorySelect(r, i)}</td>
                    <td className="td align-top text-xs">
                      {/* Exceptions only. A column of "ok" is noise that hides
                          the two rows needing a decision. */}
                      <RowStatus status={reviewRowStatus(r)} force={!!r.force} onForce={(v) => updateRow(i, { force: v })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setStage("pick")}>Back</button>
            <button className="btn-primary" onClick={commit} disabled={importable === 0}>
              Import {importable} transactions
            </button>
          </div>
        </div>
      )}

      {stage === "done" && result && (
        <div className="space-y-4 text-center">
          <div className="text-4xl">✅</div>
          <div className="font-medium">
            Imported {result.created} transactions
            {result.duplicates > 0 && `, skipped ${result.duplicates} duplicates`}.
          </div>
          <button className="btn-primary" onClick={onClose}>Done</button>
        </div>
      )}
    </Modal>
  );
}

/** What a review row needs you to know, or nothing when it will import as-is. */
function RowStatus({ status, force, onForce }: {
  status: ReturnType<typeof reviewRowStatus>;
  force: boolean;
  onForce: (v: boolean) => void;
}) {
  if (!status) return null;
  if (status.kind === "invalid") {
    return (
      <div className="text-[13px] text-rose-600 dark:text-rose-400">
        <div className="font-semibold">{status.label}</div>
        {status.detail && <div className="text-xs">{status.detail}</div>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 text-[13px]">
      <span className="font-semibold text-amber-700 dark:text-amber-300">{status.label}</span>
      <label
        className="inline-flex min-h-11 cursor-pointer items-center gap-2 sm:min-h-0"
        title="Tick to import it anyway, e.g. two identical charges on the same day."
      >
        <input type="checkbox" checked={force} onChange={(e) => onForce(e.target.checked)} />
        Import anyway
      </label>
    </div>
  );
}
