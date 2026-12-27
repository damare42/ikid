import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { AccountDTO, AccountStatusDTO, CategoryDTO, ImportPreview, ParsedRow } from "@shared/types";
import { api, IS_DEMO } from "../lib/api";
import { fmtDate, fmtMoney } from "../lib/format";
import { freshness } from "../pages/Accounts";
import { ErrorNote, Modal, Spinner } from "./ui";
import type { DemoStatusDTO } from "@shared/demo";
import { useFetch } from "../hooks/useFetch";
import {
  checkChips, checkCounts, checkNote, checkSummary, dropZoneCopy, importButtonLabel, importedLine,
  inCheckFilter, initialCheckFilter, nothingNewLine, reviewRowSkipped, reviewRowStatus, skippedAsDuplicates,
  withChosenCategory, type CheckFilter,
} from "../lib/phoneUi";
import { DATA_CHANGED_EVENT, announceDataChanged } from "../lib/browserBackup";
import { setImportDialogOpen } from "../lib/appEvents";
import { installOffer } from "../lib/installOffer";
import { KeepItSafe, keepItSafeOffers } from "./KeepItSafe";
import {
  accountNoteLine, defaultImportAccount, existingAccountNamed, importAccountStep, type AccountChoice,
} from "../lib/importAccount";
import { START_OWN_CONFIRM, USE_APP_LABEL } from "../lib/sampleDataCopy";
import { APP_PATH, IS_HOSTED_DEMO } from "../lib/build";

/** True on a touch screen, where there's nothing to drag a file from. */
function useCoarsePointer(): boolean {
  const [coarse] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false);
  return coarse;
}

type Stage = "pick" | "parsing" | "review" | "committing" | "done";
type ReviewRow = ParsedRow & { learn?: boolean; force?: boolean; chosen?: boolean };

const ACCOUNT_TYPES: { value: AccountDTO["type"]; label: string }[] = [
  { value: "checking", label: "Checking" },
  { value: "savings", label: "Savings" },
  { value: "credit", label: "Credit card" },
  { value: "loan", label: "Loan" },
];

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
  // "choose" until the accounts have loaded and a default is picked.
  const [accountId, setAccountId] = useState<AccountChoice>(initialAccountId ?? "choose");
  // Once the person touches the select, a late-loading default mustn't override it.
  const accountTouched = useRef(false);
  // The account the shown preview was made for — the commit uses the same one.
  const [previewAccountId, setPreviewAccountId] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [result, setResult] = useState<{ created: number; duplicates: number; uncategorised: number } | null>(null);
  const [filter, setFilter] = useState<CheckFilter>("all");
  // Where the review opens is decided once, after the first file — not every
  // time a category changes, which would pull the list out from under you.
  const filterChosen = useRef(false);
  // Once a file is read, focus moves from the file input (now gone) to what
  // the review found: once per file, not every time a row changes.
  const summaryRef = useRef<HTMLDivElement>(null);
  const focusedPreview = useRef<ImportPreview | null>(null);
  useEffect(() => {
    if (stage !== "review" || !preview || focusedPreview.current === preview) return;
    focusedPreview.current = preview;
    summaryRef.current?.focus({ preventScroll: true });
  }, [stage, preview]);
  // The inline "New account" fields.
  const [addingAccount, setAddingAccount] = useState(false);
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<AccountDTO["type"]>("checking");
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountNote, setAccountNote] = useState<string | null>(null);
  // Browser build only: is it showing the generated demo, or the visitor's own data?
  const { data: demoStatus, refresh: refreshDemoStatus } = useFetch<DemoStatusDTO>(IS_DEMO ? "/api/demo/status" : null);
  // The "Keep a copy somewhere safe" step is decided once per import, from the
  // status as it stood before that import: whether a backup existed then.
  const [hadBackup, setHadBackup] = useState<boolean | null>(null);
  // The keep-it-safe offer was taken or turned down ("Not now").
  const [safeSettled, setSafeSettled] = useState(false);
  // The backup reminder strip stays hidden while this dialog is open.
  useEffect(() => {
    setImportDialogOpen(true);
    return () => setImportDialogOpen(false);
  }, []);
  useEffect(() => {
    if (!IS_DEMO) return;
    // A backup saved from the done step moves the last-backup time.
    window.addEventListener(DATA_CHANGED_EVENT, refreshDemoStatus);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, refreshDemoStatus);
  }, [refreshDemoStatus]);
  const [startingOwn, setStartingOwn] = useState(false);
  const [confirmingOwn, setConfirmingOwn] = useState(false);
  const [parsingPdf, setParsingPdf] = useState(false);
  const drop = dropZoneCopy(useCoarsePointer());
  const navigate = useNavigate();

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
    Promise.all([
      api.get<AccountDTO[]>("/api/accounts"),
      api.get<AccountStatusDTO[]>("/api/accounts/status").catch(() => [] as AccountStatusDTO[]),
    ]).then(([list, st]) => {
      setAccounts(list);
      setStatus(st);
      if (accountTouched.current) return;
      setAccountId(defaultImportAccount(list, st, initialAccountId));
      // Nothing to pick from yet: open the fields to make one.
      if (list.length === 0) setAddingAccount(true);
    }).catch(() => { if (!accountTouched.current) setAccountId(""); });
    api.get<CategoryDTO[]>("/api/categories").then(setCategories).catch(() => {});
  }, []);

  // Status for the currently-selected account (or the Unassigned bucket).
  const selectedStatus = accountId === "choose" ? undefined : status.find((s) => s.id === (accountId === "" ? null : accountId));

  /** Create the account and select it; null (with an inline error) if that failed. */
  async function createAccount(name: string): Promise<AccountDTO | null> {
    setAccountError(null);
    // Already there under that name (any case): use it, don't make a twin.
    const existing = existingAccountNamed(accounts, name);
    if (existing) {
      accountTouched.current = true;
      setAccountId(existing.id);
      setAddingAccount(false);
      setNewName("");
      setAccountNote(accountNoteLine("using", existing.name));
      return existing;
    }
    setSavingAccount(true);
    try {
      const created = await api.post<AccountDTO>("/api/accounts", { name, type: newType });
      setAccounts((list) => [...list, created]);
      accountTouched.current = true;
      setAccountId(created.id);
      setAddingAccount(false);
      setNewName("");
      setAccountNote(accountNoteLine("added", created.name));
      return created;
    } catch (e) {
      setAccountError((e as Error).message);
      return null;
    } finally {
      setSavingAccount(false);
    }
  }

  async function addAccount() {
    const name = newName.trim();
    if (!name) {
      setAccountError("Give the account a name, e.g. Chase checking.");
      return;
    }
    await createAccount(name);
  }

  function chooseAccount(value: string) {
    accountTouched.current = true;
    setAccountNote(null);
    setError(null);
    if (value === "new") {
      setAddingAccount(true);
      return;
    }
    setAddingAccount(false);
    setAccountId(value ? Number(value) : "");
  }

  async function handleFile(file: File) {
    setError(null);
    // A name typed but not "added" is created now, not dropped.
    const step = importAccountStep({ addingAccount, newName, accountId, accountCount: accounts.length });
    if (step.kind === "choose") {
      setError(step.message);
      return;
    }
    let useAccountId = step.kind === "use" ? step.accountId : null;
    if (step.kind === "create") {
      const created = await createAccount(step.name);
      if (!created) return; // the error is shown under the name field
      useAccountId = created.id;
    }
    setPreviewAccountId(useAccountId);
    setParsingPdf(/\.pdf$/i.test(file.name) || file.type === "application/pdf");
    setStage("parsing");
    const form = new FormData();
    form.append("file", file);
    if (useAccountId != null) form.append("accountId", String(useAccountId));
    try {
      const p = await api.upload<ImportPreview>("/api/imports/preview", form);
      setPreview(p);
      setRows(p.rows);
      if (!filterChosen.current) {
        filterChosen.current = true;
        setFilter(initialCheckFilter(checkCounts(p.rows)));
      }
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
        accountId: previewAccountId,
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
          // The user's choice of category decides whether the row counts.
          ...(r.chosen ? { isTransfer: r.transfer } : {}),
        })),
      });
      const uncategorised = rows.filter((r) => !reviewRowSkipped(r) && r.suggestedCategoryId == null).length;
      setResult({
        created: res.created,
        duplicates: skippedAsDuplicates(rows, res.duplicates),
        uncategorised: Math.min(uncategorised, res.created),
      });
      setSafeSettled(false);
      setHadBackup(demoStatus?.browserStorage ? demoStatus.browserStorage.lastExportAt != null : null);
      setStage("done");
      // The first statement in is when installing starts to matter; the card
      // waits until this dialog and any backup reminder are gone.
      if (res.created > 0) installOffer.noteImport();
      onImported();
      // Also refreshes the status here: the keep-it-safe step needs the new
      // count of transactions since the last backup.
      announceDataChanged();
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
          const category = categories.find((c) => c.id === id) ?? null;
          // Manual correction — remember it as a learned rule on commit, and
          // let the chosen category decide whether the row counts.
          setRows((rs) => rs.map((row, j) => (j === i ? { ...withChosenCategory(row, category), learn: id != null } : row)));
        }}
      >
        <option value="">Unknown</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    );
  }

  const importable = rows.filter((r) => r.valid && (!r.duplicate || r.force)).length;
  const counts = checkCounts(rows);
  const summary = checkSummary(counts);
  const shown = rows.map((r, i) => ({ r, i })).filter(({ r }) => inCheckFilter(r, filter));
  const unknownId = categories.find((c) => c.name === "Unknown")?.id;
  const dupCount = rows.filter((r) => r.duplicate).length;
  const forcedCount = rows.filter((r) => r.duplicate && r.force).length;
  const allDupForced = dupCount > 0 && forcedCount === dupCount;
  const nothingNew = nothingNewLine(rows);
  function toggleAllDuplicates() {
    const next = !allDupForced;
    setRows((rs) => rs.map((r) => (r.duplicate ? { ...r, force: next } : r)));
  }

  const offeringBackup = IS_DEMO && result != null && result.created > 0 && hadBackup != null
    && !!demoStatus?.browserStorage && keepItSafeOffers(hadBackup, demoStatus.browserStorage);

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
  // The hosted demo never takes a real statement: it keeps nothing, and it
  // isn't where anyone's data belongs. It says so and points to the app.
  if (IS_HOSTED_DEMO && demoStatus?.isDemo) {
    return (
      <Modal title="Import statement" onClose={onClose}>
        <div className="space-y-3 text-sm">
          <p className="text-slate-700 dark:text-slate-300">
            <b>This is the demo, with made-up sample data.</b> It forgets everything when you reload, so it
            doesn't take your statements.
          </p>
          <p className="text-slate-700 dark:text-slate-300">
            Ikid itself is free and on this same site. It reads your statement inside your browser and keeps
            it on your device only. Nothing is uploaded.
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button className="btn-ghost" onClick={onClose}>Keep exploring the demo</button>
            <a className="btn-primary" href={APP_PATH}>{USE_APP_LABEL}</a>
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
            <label className="label" htmlFor="import-account">Which account is this statement from?</label>
            <select
              id="import-account"
              className="input w-full"
              value={addingAccount ? "new" : accountId}
              onChange={(e) => chooseAccount(e.target.value)}
            >
              {accountId === "choose" && !addingAccount && (
                <option value="choose" disabled>Choose an account…</option>
              )}
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              <option value="new">＋ New account…</option>
              <option value="">Not sure — skip for now</option>
            </select>
            {accountNote && !addingAccount && (
              <p className="mt-1.5 text-xs text-pos dark:text-pos-dark" role="status">{accountNote}</p>
            )}
            {addingAccount && (
              <div className="mt-2 space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                  <div>
                    <label className="label" htmlFor="import-new-account-name">Account name</label>
                    <input
                      id="import-new-account-name"
                      className="input w-full"
                      placeholder="e.g. Chase checking"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addAccount(); } }}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="import-new-account-type">Type</label>
                    <select
                      id="import-new-account-type"
                      className="input w-full"
                      value={newType}
                      onChange={(e) => setNewType(e.target.value as AccountDTO["type"])}
                    >
                      {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </div>
                </div>
                {accountError && <ErrorNote message={accountError} />}
                <div className="flex justify-end">
                  <button className="btn-primary" onClick={addAccount} disabled={savingAccount}>
                    {savingAccount ? "Adding…" : "Add account"}
                  </button>
                </div>
              </div>
            )}
            {addingAccount ? null : selectedStatus && selectedStatus.txnCount > 0 ? (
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
                {accountId === "" || accountId === "choose" ? "Tip: pick the account to see where its last upload left off." : "No transactions imported for this account yet."}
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
              onChange={(e) => {
                const f = e.target.files?.[0];
                // Cleared so choosing the same file again (after fixing the
                // account) still fires.
                e.target.value = "";
                if (f) handleFile(f);
              }}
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
            <span className="text-slate-500">{preview.totalRows} rows read</span>
            {accountNote && (
              <span className="text-pos dark:text-pos-dark" role="status">{accountNote}</span>
            )}
            {dupCount > 0 && (
              <span className="flex items-center gap-2">
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                  {dupCount} already in Ikid{forcedCount > 0 ? ` · ${forcedCount} kept` : ""}
                </span>
                {/* Not offered when the whole file is already here: that one tap
                    would double every total. Rows can still be ticked one by one. */}
                {!nothingNew && (
                  <button className="tap-size text-xs text-brand-600 hover:underline" onClick={toggleAllDuplicates}>
                    {allDupForced ? "Skip all duplicates" : "Import all anyway"}
                  </button>
                )}
              </span>
            )}
          </div>
          <div ref={summaryRef} tabIndex={-1} className="text-sm" role="status">
            {nothingNew ? (
              <span className="font-medium">{nothingNew}</span>
            ) : summary.clear ? (
              <span className="font-medium text-pos dark:text-pos-dark">{summary.headline}</span>
            ) : (
              <>
                <span className="font-semibold">{summary.headline}</span>
                {summary.parts.map((p) => (
                  <span key={p} className="text-slate-600 dark:text-slate-400"> · {p}</span>
                ))}
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
            {checkChips(counts).map((c) => (
              <button
                key={c.filter}
                type="button"
                aria-pressed={filter === c.filter}
                onClick={() => setFilter(c.filter)}
                className={`tap-size rounded-full border px-3 py-1 text-[13px] ${
                  filter === c.filter
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {c.label} <span className="tabular-nums">{c.count}</span>
              </button>
            ))}
          </div>
          <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
            {/* Phones: one card per row. The six-column table needed
                sideways scrolling to reach the amount and category, which are
                the two things you're checking. */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-slate-800">
              {shown.map(({ r, i }) => {
                const st = reviewRowStatus(r);
                const note = checkNote(r);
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
                      <div className="text-[13px] text-slate-600 dark:text-slate-400">{phoneDate(r.date)}</div>
                      {categorySelect(r, i, "w-full min-h-11")}
                      <div className="truncate text-xs text-slate-500 dark:text-slate-400" title={r.description}>
                        {r.description}
                      </div>
                      {note && <div className="text-xs text-slate-600 dark:text-slate-400">{note}</div>}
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
                {shown.map(({ r, i }) => (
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
                    <td className="td align-top">
                      {categorySelect(r, i)}
                      {checkNote(r) && (
                        <div className="mt-0.5 max-w-56 text-xs text-slate-600 dark:text-slate-400">{checkNote(r)}</div>
                      )}
                    </td>
                    <td className="td align-top text-xs">
                      {/* Exceptions only. A column of "ok" is noise that hides
                          the two rows needing a decision. */}
                      <RowStatus status={reviewRowStatus(r)} force={!!r.force} onForce={(v) => updateRow(i, { force: v })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && (
              <p className="p-4 text-center text-sm text-slate-500 dark:text-slate-400">Nothing left here.</p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setStage("pick")}>Back</button>
            {nothingNew ? (
              <button className="btn-primary" onClick={onClose}>Close</button>
            ) : (
              <button className="btn-primary" onClick={commit} disabled={importable === 0}>
                {importButtonLabel(importable)}
              </button>
            )}
          </div>
        </div>
      )}

      {stage === "done" && result && (
        <div className="space-y-4 text-center">
          <div className="text-4xl" aria-hidden="true">✅</div>
          <div className="font-medium" role="status">{importedLine(result.created, result.duplicates)}</div>
          {result.uncategorised > 0 && unknownId != null && (
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {result.uncategorised} still {result.uncategorised === 1 ? "needs" : "need"} a category.{" "}
              <Link className="text-brand-600 hover:underline" to={`/transactions?categoryId=${unknownId}`} onClick={onClose}>
                Review them
              </Link>
            </p>
          )}
          {IS_DEMO && hadBackup != null && result.created > 0 && demoStatus?.browserStorage && (
            <KeepItSafe hadBackup={hadBackup} storage={demoStatus.browserStorage} onSettled={() => setSafeSettled(true)} onLeave={onClose} />
          )}
          <div className="flex flex-wrap justify-center gap-2">
            <button
              className="btn-ghost"
              onClick={() => { setResult(null); setHadBackup(null); setSafeSettled(false); setPreview(null); setRows([]); filterChosen.current = false; setFilter("all"); setStage("pick"); }}
            >
              Add another statement
            </button>
            {/* One primary at a time: while "Save a backup file" is on offer,
                it is the thing to press, not the way out. */}
            <button
              className={offeringBackup && !safeSettled ? "btn-ghost" : "btn-primary"}
              onClick={() => { navigate("/"); onClose(); }}
              data-autofocus=""
            >
              See your dashboard
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** A review card's date in words ("Nov 21, 2026"), or as read when it isn't a date. */
function phoneDate(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? fmtDate(iso) : iso;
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
        // 44px on any touch screen (`tap-size`), phone or tablet; compact
        // with a mouse. (A `sm:min-h-0` here used to beat it on a tablet.)
        className="tap-size inline-flex cursor-pointer items-center gap-2"
        title="Tick to import it anyway, e.g. two identical charges on the same day."
      >
        <input type="checkbox" checked={force} onChange={(e) => onForce(e.target.checked)} />
        Import anyway
      </label>
    </div>
  );
}
