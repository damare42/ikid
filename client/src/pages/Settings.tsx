import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import type { CategoryDTO, RuleDTO, SettingsDTO, ImportDTO, AccountDTO, MerchantDTO } from "@shared/types";
import { api, IS_DEMO } from "../lib/api";
import { APP_PATH, IS_HOSTED_DEMO } from "../lib/build";
import { USE_APP_LABEL } from "../lib/sampleDataCopy";
import { announceDataChanged, saveBackupFile } from "../lib/browserBackup";
import { backupReadyLine } from "../lib/backupNudge";
import { looksLikeBackupFile } from "@engine/backupFileCheck.js";
import { requestDurableStorage } from "../lib/durableStorage";
import { setFlash } from "../lib/flash";
import { openRestored as openRestoredHere } from "../lib/openRestored";
import {
  MERGE_HELP, MERGE_LABEL, REFUSED_LINE, REMOVED_BY_LINE, STORED_LINE, backupStatusLine, keptLine, mergedLine,
  NOT_A_BACKUP_IN_SETTINGS, replaceConfirmCopy, restoredLine, storageSizeLine, unsavedWarning,
} from "../lib/settingsCopy";
import { useFetch } from "../hooks/useFetch";
import { setCurrency } from "../lib/format";
import { Badge, Card, ConfirmDialog, ErrorNote, Spinner, SuccessNote } from "../components/ui";
import { PasswordInput } from "../components/PasswordInput";
import { DemoModeCard, SampleDataCard, useDemoStatus } from "../components/DemoBanner";
import AppLockCard from "../components/AppLockCard";
import { LOCK_CARD_ID, LOCK_TITLE, restoredLockedLine } from "../lib/lockCopy";
import { useLocation } from "react-router-dom";
import LockedBackupDialog, { type LockedFileSecret } from "../components/LockedBackupDialog";
import { lockApi } from "../lib/appLock";
import { lockedFileProblem, looksLikeLockedBackupFile, openLockedBackup, plainBackupFile } from "../lib/lockedBackup";

/** Which card a message belongs to: it's shown inside that card, not at the top of the page. */
type CardKey = "merchants" | "rules" | "imports" | "profile" | "security" | "data" | "db";
type Note = { card: CardKey; text: string; kind: "ok" | "error" };

function CardNote({ note, card }: { note: Note | null; card: CardKey }) {
  if (!note || note.card !== card || !note.text) return null;
  return (
    <div className="mb-3">
      {note.kind === "ok" ? <SuccessNote message={note.text} /> : <ErrorNote message={note.text} />}
    </div>
  );
}

export default function Settings({ onThemeChange }: { onThemeChange: (t: string) => void }) {
  const { data: settings, setData: setSettings } = useFetch<SettingsDTO>("/api/settings");
  const { data: categories, refresh: refreshCats } = useFetch<CategoryDTO[]>("/api/categories");
  const { data: rules, refresh: refreshRules } = useFetch<RuleDTO[]>("/api/rules");
  const { data: imports, refresh: refreshImports } = useFetch<ImportDTO[]>("/api/imports");
  const { data: accounts, refresh: refreshAccounts } = useFetch<AccountDTO[]>("/api/accounts");
  const { data: merchants, refresh: refreshMerchants } = useFetch<MerchantWithCount[]>("/api/merchants");
  const [note, setNote] = useState<Note | null>(null);
  const [assignAsk, setAssignAsk] = useState<{ im: ImportDTO; acc: AccountDTO }[] | null>(null);
  const [dbRestore, setDbRestore] = useState<File | null>(null);

  const ok = (card: CardKey) => (text: string) => setNote({ card, text, kind: "ok" });
  const fail = (card: CardKey) => (text: string) => setNote(text ? { card, text, kind: "error" } : null);

  async function patchSettings(patch: Partial<SettingsDTO>) {
    const updated = await api.patch<SettingsDTO>("/api/settings", patch);
    setSettings({ ...settings!, ...patch } as SettingsDTO);
    if (patch.currency) setCurrency(patch.currency);
    if (patch.theme) onThemeChange(patch.theme);
    void updated;
  }

  async function backup() {
    try {
      const r = await api.post<{ file: string }>("/api/settings/backup");
      ok("db")(`Backup created: ${r.file} (in database/backups/)`);
    } catch (e: any) {
      fail("db")(e.message);
    }
  }

  async function restoreDb(f: File) {
    setDbRestore(null);
    try {
      const form = new FormData();
      form.append("file", f);
      const r = await api.upload<{ note: string }>("/api/settings/restore-upload", form);
      ok("db")(r.note);
    } catch (e: any) {
      fail("db")(e.message);
    }
  }

  async function recategorize(all: boolean) {
    setNote(null);
    const r = await api.post<{ scanned: number; updated: number }>("/api/transactions/recategorize", { onlyUnknown: !all });
    ok("rules")(`Re-applied rules: ${r.updated} of ${r.scanned} transactions updated.`);
  }

  async function detectTransfers() {
    setNote(null);
    const r = await api.post<{ scanned: number; flagged: number }>("/api/transactions/detect-transfers");
    ok("rules")(
      IS_DEMO
        ? `Checked ${r.scanned} transactions and found ${r.flagged} moves between your accounts. They're left out of your totals.`
        : `Transfer scan: flagged ${r.flagged} of ${r.scanned} transactions as transfers (excluded from income/spending).`,
    );
  }

  async function assignAll(matches: { im: ImportDTO; acc: AccountDTO }[]) {
    setAssignAsk(null);
    let total = 0;
    for (const m of matches) {
      const r = await api.post<{ updated: number }>(`/api/imports/${m.im.id}/assign-account`, { accountId: m.acc.id });
      total += r.updated;
    }
    refreshImports(); refreshAccounts();
    ok("imports")(`Assigned ${total} transaction(s) across ${matches.length} import(s) by filename.`);
  }

  if (!settings) return <Spinner />;

  const preferences = (
    <Card title="Preferences">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div>
          <label className="label">Currency</label>
          <select className="input w-full" value={settings.currency} onChange={(e) => patchSettings({ currency: e.target.value })}>
            {["USD", "EUR", "GBP", "CAD", "ETB"].map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Date format</label>
          <select className="input w-full" value={settings.dateFormat} onChange={(e) => patchSettings({ dateFormat: e.target.value })}>
            <option>MM/DD/YYYY</option>
            <option>DD/MM/YYYY</option>
            <option>YYYY-MM-DD</option>
          </select>
        </div>
        <div>
          <label className="label">Theme</label>
          <select className="input w-full" value={settings.theme} onChange={(e) => patchSettings({ theme: e.target.value as SettingsDTO["theme"] })}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
      </div>
    </Card>
  );

  const everyday: ReactNode = (
    <>
      {preferences}

      <Card title="Accounts">
        <AccountsEditor accounts={accounts ?? []} onChanged={refreshAccounts} />
      </Card>

      <Card title="Categories">
        <CategoriesEditor categories={categories ?? []} onChanged={refreshCats} />
      </Card>

      <Card
        title="Merchants"
        action={
          <button
            className="btn-ghost !py-1 text-xs"
            title='Merge variants automatically, e.g. "Ipic Atlanta" + "Ipic Atlanta Boca Raton" → "IPIC", "Maleda Market" + "Maleda" → "Maleda Market", "WM Supercenter" → "Walmart". Merges are remembered, so future imports land on the merged merchant.'
            onClick={async () => {
              const r = await api.post<{ groups: number; merchantsTouched: number }>("/api/merchants/normalize");
              ok("merchants")(
                r.groups > 0
                  // Worth saying "and remembered": until now a merge lasted
                  // until the next statement re-created the variant, which is
                  // the behaviour people will be expecting.
                  ? `Auto-merge: combined ${r.merchantsTouched} merchant variants into ${r.groups} merchants, and remembered them for future imports.`
                  : "Auto-merge: nothing to combine — merchants already look clean.",
              );
              refreshMerchants();
            }}
          >
            ✨ Auto-merge similar
          </button>
        }
      >
        <CardNote note={note} card="merchants" />
        <MerchantsEditor merchants={merchants ?? []} onChanged={refreshMerchants} />
      </Card>

      <Card
        title={`Categorization Rules (${rules?.length ?? 0})`}
        action={
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost !py-1 text-xs" onClick={() => recategorize(false)}>
              {IS_DEMO ? "Re-check uncategorised" : "Apply to Unknown"}
            </button>
            <button className="btn-ghost !py-1 text-xs" onClick={() => recategorize(true)}>Re-apply to all</button>
            <button
              className="btn-ghost !py-1 text-xs"
              onClick={detectTransfers}
              title={IS_DEMO
                ? "Card payments and moves to savings, so they don't count as income or spending"
                : "Flag card payments and savings moves so they don't count as income or spending"}
            >
              {IS_DEMO ? "Find moves between my accounts" : "Detect transfers"}
            </button>
          </div>
        }
      >
        <CardNote note={note} card="rules" />
        <RulesEditor rules={rules ?? []} categories={categories ?? []} onChanged={refreshRules} />
      </Card>

      <Card
        title="Import History"
        action={
          imports?.length && accounts?.length ? (
            <button
              className="btn-ghost !py-1 text-xs"
              title="Match each import's filename to an account (e.g. 'chase-oct.csv' → Chase) and assign its transactions"
              onClick={() => {
                const matches = (imports ?? [])
                  .map((im) => ({ im, acc: matchAccountByFilename(im.filename, accounts ?? []) }))
                  .filter((m): m is { im: ImportDTO; acc: AccountDTO } => m.acc != null && m.im.accountId !== m.acc.id);
                if (matches.length === 0) { ok("imports")("No new filename→account matches found."); return; }
                setAssignAsk(matches);
              }}
            >
              ✨ Auto-assign by filename
            </button>
          ) : undefined
        }
      >
        <CardNote note={note} card="imports" />
        {!imports?.length ? (
          <div className="text-sm text-slate-500">No imports yet.</div>
        ) : (
          <div className="overflow-x-auto">
            {/* Scrolls sideways rather than squashing. On a phone these columns are
                wider than the screen, and a table that drags the whole page into
                horizontal scrolling is the worse of the two failures. */}
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="th">File</th><th className="th">Account</th><th className="th">When</th>
                  <th className="th text-right">Rows</th><th className="th text-right">Dupes</th><th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {imports.map((im) => (
                  <ImportRow
                    key={im.id}
                    im={im}
                    accounts={accounts ?? []}
                    onChanged={() => { refreshImports(); refreshAccounts(); }}
                    onMessage={ok("imports")}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );

  return (
    <div className="max-w-4xl space-y-4">
      <h1 className="font-heading text-2xl font-extrabold tracking-tight">Settings</h1>

      {IS_HOSTED_DEMO ? (
        // The hosted demo: sample data, kept nowhere. No backup or restore —
        // there's nothing to back up, and restoring would put someone's real
        // data into a page that forgets it. The app is where that goes.
        <>
          <Card title="Your own data">
            <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
              <p>
                This is the demo. It shows made-up sample data and forgets every change when you reload.
              </p>
              <p>
                To use Ikid with your own statements, open Ikid itself, on this same site. It keeps your data
                in your browser on your device, and you can install it like an app. Nothing is uploaded.
              </p>
              <a className="btn-primary inline-block" href={APP_PATH}>{USE_APP_LABEL}</a>
            </div>
          </Card>
          {everyday}
        </>
      ) : IS_DEMO ? (
        // Browser build: what someone keeping their money in a browser needs
        // first — how to keep a copy, and where the data actually is. No
        // profile, password or database file: none of those exist here, and
        // a form that then refuses is worse than no form.
        <>
          <Card title="Backup & restore">
            <CardNote note={note} card="data" />
            <BrowserBackup onMessage={ok("data")} onError={fail("data")} />
          </Card>
          <Card title="Where is my data?">
            <WhereIsMyData />
          </Card>
          <Card title={LOCK_TITLE} id={LOCK_CARD_ID} className="scroll-mt-20">
            <AppLockSettings />
          </Card>
          {everyday}
          <SampleDataCard />
        </>
      ) : (
        <>
          {everyday}

          <Card title="Profile">
            <CardNote note={note} card="profile" />
            <ProfileEditor onMessage={ok("profile")} />
          </Card>

          <Card title="Security & Accounts">
            <CardNote note={note} card="security" />
            <SecurityEditor onMessage={ok("security")} />
          </Card>

          <DemoModeCard />

          <Card title="Your data — take it anywhere">
            <CardNote note={note} card="data" />
            <PortableData
              onMessage={ok("data")}
              onError={fail("data")}
              onImported={() => { refreshImports(); refreshAccounts(); refreshCats(); refreshRules(); refreshMerchants(); }}
            />
          </Card>

          <Card title="Database">
            <CardNote note={note} card="db" />
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary" onClick={backup}>Backup database</button>
              <a className="btn-ghost" href="/api/settings/export" download>Export .db file</a>
              <label className="btn-ghost cursor-pointer">
                Restore from .db file
                <input
                  type="file"
                  accept=".db"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) setDbRestore(f);
                  }}
                />
              </label>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Everything lives in <code>database/ikid.db</code> on this machine. Backups are written to <code>database/backups/</code>.
            </p>
          </Card>
        </>
      )}

      {assignAsk && (
        <ConfirmDialog
          title={`Assign ${assignAsk.length} ${assignAsk.length === 1 ? "import" : "imports"} to accounts?`}
          body={`Matched by file name, e.g. ${assignAsk[0].im.filename} → ${assignAsk[0].acc.name}.`}
          confirmLabel="Assign"
          onConfirm={() => void assignAll(assignAsk)}
          onCancel={() => setAssignAsk(null)}
        />
      )}
      {dbRestore && (
        <ConfirmDialog
          title="Restore this database file?"
          body="Restore will overwrite your current database. Continue?"
          confirmLabel="Restore"
          danger
          onConfirm={() => void restoreDb(dbRestore)}
          onCancel={() => setDbRestore(null)}
        />
      )}
    </div>
  );
}

type ImportSummary = Record<string, number>;
type RestoreResult = { mode: string; summary: ImportSummary };

function uploadBackup(file: File, mode: "merge" | "replace") {
  const form = new FormData();
  form.append("file", file);
  return api.upload<RestoreResult>(`/api/settings/import.json?mode=${mode}`, form);
}

/**
 * Browser build: save a backup file, or put one back.
 *
 * Restore here is replace: the common case is a new phone, a cleared
 * browser, or going back to how things were, and "add to what's here" is
 * the rarer one, so it waits under "More options". Either way the page
 * reloads onto the dashboard with a green message, so every screen starts
 * from the restored data and nobody is asked to reload by hand.
 */
/**
 * A label styled as a button round an sr-only file input. Tab lands on the
 * input, which can't show a ring of its own, so the label shows it — the same
 * treatment as the import drop zone.
 */
const FILE_LABEL_FOCUS = "focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2";

function BrowserBackup({ onMessage, onError }: { onMessage: (m: string) => void; onError: (m: string) => void }) {
  const { data: status } = useDemoStatus();
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState<File | null>(null);
  const [savedFirst, setSavedFirst] = useState<string | null>(null);
  /** A locked backup file picked: its contents, until the phrase or code opens it. */
  const [lockedFile, setLockedFile] = useState<{ name: string; raw: unknown } | null>(null);
  const [asking, setAsking] = useState<{ name: string; raw: unknown; mode: "merge" | "replace" } | null>(null);
  /** The picker that opened the locked-backup dialog gets focus back when it's cancelled. */
  const replaceInput = useRef<HTMLInputElement>(null);
  const mergeInput = useRef<HTMLInputElement>(null);
  const [dialogClosed, setDialogClosed] = useState<{ mode: "merge" | "replace" } | null>(null);
  useEffect(() => {
    if (dialogClosed) (dialogClosed.mode === "replace" ? replaceInput : mergeInput).current?.focus({ preventScroll: true });
  }, [dialogClosed]);
  const storage = status?.browserStorage;

  async function save() {
    onError("");
    try {
      const filename = await saveBackupFile();
      onMessage(backupReadyLine(filename));
    } catch (e) {
      onError((e as Error).message);
    }
  }

  async function saveFirst() {
    try {
      setSavedFirst(await saveBackupFile());
    } catch (e) {
      setReplacing(null);
      onError((e as Error).message);
    }
  }

  /** Reload onto the dashboard with the restored data and a green message. */
  function openRestored(message: string) {
    setFlash(message);
    announceDataChanged();
    window.location.hash = "#/";
    window.location.reload();
  }

  /**
   * The phrase or code for a locked file, typed in the dialog: the store
   * opens the file here in the page and restores it, locked (spec §3 J10).
   * Not reloaded: the page keeps the key the data was just saved under, so
   * it opens without asking for the phrase again (lib/openRestored.ts).
   * The file's lock taken on with its code: a new unlock phrase first.
   */
  async function openLocked(name: string, raw: unknown, mode: "merge" | "replace", secret: LockedFileSecret): Promise<string | null> {
    const out = await (await lockApi()).restoreLockedBackup(raw, secret, mode);
    if (out.ok) {
      const n = out.summary.transactions ?? 0;
      const line = mode === "replace" ? restoredLine(n, name) : mergedLine(n, out.summary.duplicateTransactions ?? 0, name);
      if (out.choosePhrase && "recoveryCode" in secret) openRestoredHere(line, secret.recoveryCode);
      else openRestoredHere(out.adopted ? restoredLockedLine(line) : line);
      return null;
    }
    if (out.reason === "wrongSecret" || out.reason === "damaged" || out.reason === "newer") return lockedFileProblem(out, secret);
    setAsking(null);
    onError(out.reason === "otherTab"
      ? "Ikid was changed in another tab just now, so nothing was restored. Try again."
      : out.reason === "failed" ? `Nothing was restored: ${out.error}` : out.message);
    return null;
  }

  async function restore(file: File, mode: "merge" | "replace") {
    setReplacing(null);
    if (lockedFile) {
      // Asked for after "Replace everything?", or straight away for a merge.
      setAsking({ ...lockedFile, mode });
      setLockedFile(null);
      return;
    }
    setBusy(true);
    onError("");
    try {
      const r = await uploadBackup(file, mode);
      const n = r.summary.transactions ?? 0;
      openRestored(mode === "replace"
        ? restoredLine(n, file.name)
        : mergedLine(n, r.summary.duplicateTransactions ?? 0, file.name));
    } catch (e) {
      onError((e as Error).message);
      setBusy(false);
    }
  }

  function pick(mode: "merge" | "replace") {
    return async (e: ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      e.target.value = ""; // let the same file be chosen twice
      if (!f) return;
      onError("");
      // Checked before anything asks to delete what's here: a statement
      // picked by mistake gets the welcome screen's answer, not a confirm.
      let text: string | null = null;
      try {
        text = await f.text();
      } catch {
        /* unreadable: same answer as a wrong file */
      }
      if (text == null || !looksLikeBackupFile(text)) {
        onError(NOT_A_BACKUP_IN_SETTINGS);
        return;
      }
      const locked = looksLikeLockedBackupFile(text) ? { name: f.name, raw: JSON.parse(text) as unknown } : null;
      setLockedFile(mode === "replace" ? locked : null);
      if (locked && mode === "merge") {
        setAsking({ ...locked, mode });
        return;
      }
      if (mode === "replace") {
        setSavedFirst(null);
        setReplacing(f);
      } else {
        void restore(f, "merge");
      }
    };
  }

  const warning = status && !status.isDemo ? unsavedWarning(status.counts.transactions, storage?.newSinceBackup) : null;
  const copy = replacing ? replaceConfirmCopy(replacing.name) : null;

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600 dark:text-slate-300">{backupStatusLine(storage?.lastExportAt)}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={save} disabled={busy}>Save a backup file</button>
        <label className={`btn-ghost cursor-pointer ${FILE_LABEL_FOCUS} ${busy ? "pointer-events-none opacity-50" : ""}`}>
          {busy ? "Restoring…" : "Restore from a backup file…"}
          <input ref={replaceInput} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void pick("replace")(e)} />
        </label>
      </div>
      {/* Adding to what's here makes no sense on sample data (it would mix
          made-up and real numbers), and the browser refuses it, so it isn't offered. */}
      {status && !status.isDemo && (
        <details className="text-sm">
          <summary className="tap-size cursor-pointer py-2 text-slate-600 dark:text-slate-300">More options</summary>
          <div className="mt-2 space-y-1">
            <label className={`btn-ghost cursor-pointer ${FILE_LABEL_FOCUS} ${busy ? "pointer-events-none opacity-50" : ""}`}>
              {MERGE_LABEL}
              <input ref={mergeInput} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void pick("merge")(e)} />
            </label>
            <p className="text-xs text-slate-500 dark:text-slate-400">{MERGE_HELP}</p>
          </div>
        </details>
      )}
      <p className="text-xs text-slate-500 dark:text-slate-400">
        A backup file holds everything: transactions, accounts, categories, rules, budgets, goals and
        what you own. It opens in another browser, on another device, or in the installed Ikid.
      </p>

      {replacing && copy && (
        <ConfirmDialog
          title={copy.title}
          body={
            <div className="space-y-3">
              <p>{copy.body}</p>
              {savedFirst ? (
                <p className="text-emerald-900 dark:text-emerald-100">
                  <span aria-hidden="true" className="font-bold text-pos dark:text-pos-dark">✓ </span>
                  {backupReadyLine(savedFirst)}
                </p>
              ) : warning && (
                <div className="space-y-2 rounded-lg border border-amber-600 bg-amber-50 p-3 dark:border-amber-300 dark:bg-slate-800">
                  <p>{warning}</p>
                  <button type="button" className="btn-ghost" onClick={() => void saveFirst()}>
                    Save a backup file first
                  </button>
                </div>
              )}
            </div>
          }
          confirmLabel={copy.confirmLabel}
          danger
          onConfirm={() => void restore(replacing, "replace")}
          onCancel={() => { setReplacing(null); setLockedFile(null); }}
        />
      )}
      {asking && (
        <LockedBackupDialog
          onOpen={(secret) => openLocked(asking.name, asking.raw, asking.mode, secret)}
          onCancel={() => { setAsking(null); setDialogClosed({ mode: asking.mode }); }}
        />
      )}
    </div>
  );
}

/**
 * Browser build: App lock, from the same status the other cards read.
 * Linked to from "Keep it safe" (`#/settings#app-lock`): the card is
 * brought into view, and focus to its button, once it has something in it.
 */
function AppLockSettings() {
  const { data: status } = useDemoStatus();
  const { hash } = useLocation();
  const loaded = !!status;
  useEffect(() => {
    if (!loaded || hash !== `#${LOCK_CARD_ID}`) return;
    const card = document.getElementById(LOCK_CARD_ID);
    card?.scrollIntoView({ block: "start" });
    card?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [loaded, hash]);
  return <AppLockCard storage={status?.browserStorage} />;
}

/**
 * Browser build: the plain answer to "where is my data?", and the one thing
 * that makes it safer short of a backup file — asking the browser to keep it.
 */
function WhereIsMyData() {
  const { data: status } = useDemoStatus();
  const [asked, setAsked] = useState<boolean | null>(null);
  const [usage, setUsage] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    let live = true;
    navigator.storage?.estimate?.()
      .then((e) => { if (live) setUsage(e.usage ?? null); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const persisted = asked ?? status?.browserStorage?.persisted ?? null;
  const size = storageSizeLine(usage);

  async function ask() {
    setAsking(true);
    try {
      setAsked(await requestDurableStorage());
    } finally {
      setAsking(false);
    }
  }

  const row = (label: string, value: ReactNode) => (
    <div className="grid gap-1 py-2 sm:grid-cols-[11rem_1fr] sm:gap-4">
      <dt className="font-semibold text-slate-700 dark:text-slate-200">{label}</dt>
      <dd className="text-slate-600 dark:text-slate-300">{value}</dd>
    </div>
  );

  return (
    <dl className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
      {row("Stored", STORED_LINE)}
      {row(
        "Kept by the browser",
        <div className="space-y-2">
          <p>{keptLine(persisted)}</p>
          {persisted !== true && (
            <>
              <button className="btn-ghost" onClick={ask} disabled={asking}>Ask the browser to keep it</button>
              {asked === false && <p>{REFUSED_LINE}</p>}
            </>
          )}
        </div>,
      )}
      {size && row("Size", size)}
      {row("What removes it", REMOVED_BY_LINE)}
    </dl>
  );
}

/**
 * Installed build: lossless JSON export/import. The .db file is the fast path
 * for "same app, same machine"; this is the escape hatch — plain readable JSON
 * that references categories, merchants and accounts by name, so it survives
 * being opened in a text editor, diffed, or imported into a different profile.
 */
function PortableData({ onMessage, onError, onImported }: {
  onMessage: (m: string) => void;
  onError: (m: string) => void;
  onImported: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [replacing, setReplacing] = useState<File | null>(null);
  /** A locked backup file picked: opened in this page once the phrase or code is typed. */
  const [lockedFile, setLockedFile] = useState<{ name: string; raw: unknown } | null>(null);
  const [asking, setAsking] = useState<{ name: string; raw: unknown; mode: "merge" | "replace" } | null>(null);
  /** The picker that opened the locked-backup dialog gets focus back when it's cancelled. */
  const replaceInput = useRef<HTMLInputElement>(null);
  const mergeInput = useRef<HTMLInputElement>(null);
  const [dialogClosed, setDialogClosed] = useState<{ mode: "merge" | "replace" } | null>(null);
  useEffect(() => {
    if (dialogClosed) (dialogClosed.mode === "replace" ? replaceInput : mergeInput).current?.focus({ preventScroll: true });
  }, [dialogClosed]);

  /**
   * A locked file is opened here, in the page, and only the plain export is
   * sent to this copy's server — the phrase or code never leaves the page
   * (spec §3 J10). The server refuses a locked file sent as it is.
   */
  async function openLocked(secret: LockedFileSecret): Promise<string | null> {
    if (!asking) return null;
    const out = await openLockedBackup(asking.raw, secret);
    if (!out.ok) return out.message;
    setAsking(null);
    void importJson(plainBackupFile(out.doc, asking.name), asking.mode);
    return null;
  }

  async function importJson(file: File, mode: "merge" | "replace") {
    setReplacing(null);
    if (lockedFile) {
      setAsking({ ...lockedFile, mode });
      setLockedFile(null);
      return;
    }
    setBusy(true);
    setSummary(null);
    onError("");
    try {
      const r = await uploadBackup(file, mode);
      setSummary(r.summary);
      announceDataChanged();
      onImported();
      onMessage(
        `Imported ${r.summary.transactions} transaction(s)` +
          (r.summary.duplicateTransactions
            ? `, skipped ${r.summary.duplicateTransactions} already here`
            : "") +
          ".",
      );
    } catch (e: any) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function pick(mode: "merge" | "replace") {
    return (e: ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      e.target.value = ""; // let the same file be chosen twice
      if (!f) return;
      void (async () => {
        let text: string | null = null;
        try {
          text = await f.text();
        } catch {
          /* unreadable: the server's answer will say so */
        }
        const locked = text != null && looksLikeLockedBackupFile(text) ? { name: f.name, raw: JSON.parse(text) as unknown } : null;
        setLockedFile(mode === "replace" ? locked : null);
        if (locked && mode === "merge") setAsking({ ...locked, mode });
        else if (mode === "replace") setReplacing(f);
        else void importJson(f, mode);
      })();
    };
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <a className="btn-primary" href="/api/settings/export.json" download>
          Export everything as JSON
        </a>
        <label className={`btn-ghost cursor-pointer ${FILE_LABEL_FOCUS} ${busy ? "pointer-events-none opacity-50" : ""}`}>
          {busy ? "Importing…" : "Import JSON (merge)"}
          <input ref={mergeInput} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void pick("merge")(e)} />
        </label>
        <label className={`btn-ghost cursor-pointer text-rose-500 dark:text-rose-400 ${FILE_LABEL_FOCUS} ${busy ? "pointer-events-none opacity-50" : ""}`}>
          Import JSON (replace all)
          <input ref={replaceInput} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void pick("replace")(e)} />
        </label>
      </div>

      {summary && (
        <table className="text-sm">
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {Object.entries(summary)
              .filter(([, n]) => n > 0)
              .map(([k, n]) => (
                <tr key={k}>
                  <td className="td capitalize">{k.replace(/([A-Z])/g, " $1").toLowerCase()}</td>
                  <td className="td text-right tabular-nums">{n}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}

      <p className="text-xs text-slate-500">
        Plain, readable JSON — every transaction, account, category, rule, budget, goal, asset,
        import record, saved calculation and planner conversation. Relations are stored{" "}
        <b>by name</b>, not by database ID, so the file opens in any text editor and imports cleanly
        into another profile.
        <b> Merge</b> adds what's missing and skips transactions you already have;
        <b> replace</b> wipes this profile first. Your data is yours — this is the way out.
      </p>

      {replacing && (
        <ConfirmDialog
          title="Replace everything in this profile?"
          body={`Replace will delete everything in this profile and load ${replacing.name} instead. Make a backup first if you're not sure.`}
          confirmLabel="Replace all"
          danger
          onConfirm={() => void importJson(replacing, "replace")}
          onCancel={() => { setReplacing(null); setLockedFile(null); }}
        />
      )}
      {asking && (
        <LockedBackupDialog
          onOpen={openLocked}
          onCancel={() => { setAsking(null); setDialogClosed({ mode: asking.mode }); }}
        />
      )}
    </div>
  );
}

const compactName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Match an import's filename to an account by name (e.g. "chase-oct.csv" → Chase). */
export function matchAccountByFilename(filename: string, accounts: AccountDTO[]): AccountDTO | null {
  const f = compactName(filename);
  // Longest account name first, so "Capital One" beats a stray "One".
  const byLength = [...accounts].sort((a, b) => compactName(b.name).length - compactName(a.name).length);
  return byLength.find((a) => compactName(a.name).length >= 3 && f.includes(compactName(a.name))) ?? null;
}

function ImportRow({ im, accounts, onChanged, onMessage }: {
  im: ImportDTO; accounts: AccountDTO[]; onChanged: () => void; onMessage: (m: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(im.filename);
  const [busy, setBusy] = useState(false);
  const [askUndo, setAskUndo] = useState(false);

  const matched = matchAccountByFilename(im.filename, accounts);
  // Show the assigned account if set, else the filename suggestion.
  const [accountId, setAccountId] = useState<number | "">(im.accountId ?? matched?.id ?? "");
  const suggested = im.accountId == null && matched != null && accountId === matched.id;

  async function saveName() {
    const trimmed = name.trim();
    if (!trimmed || trimmed === im.filename) { setEditing(false); setName(im.filename); return; }
    setBusy(true);
    try {
      await api.patch(`/api/imports/${im.id}`, { filename: trimmed });
      setEditing(false);
      onChanged();
    } catch {
      setName(im.filename);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  }

  async function assign() {
    setBusy(true);
    try {
      const r = await api.post<{ updated: number }>(`/api/imports/${im.id}/assign-account`, {
        accountId: accountId === "" ? null : accountId,
      });
      onChanged();
      const target = accounts.find((a) => a.id === accountId)?.name ?? "no account";
      onMessage(`Assigned ${r.updated} transaction(s) from "${im.filename}" to ${target}.`);
    } finally {
      setBusy(false);
    }
  }

  const dirty = (accountId === "" ? null : accountId) !== (im.accountId ?? null);

  return (
    <tr className={suggested ? "bg-amber-50/50 dark:bg-amber-900/10" : ""}>
      <td className="td">
        {editing ? (
          <input
            className="input !py-0.5 w-52"
            autoFocus
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") saveName(); if (e.key === "Escape") { setEditing(false); setName(im.filename); } }}
            onBlur={saveName}
          />
        ) : (
          <button className="text-left hover:text-brand-600" title="Click to rename" onClick={() => setEditing(true)}>
            {im.filename} <span className="ml-1 text-xs text-slate-400">✎</span>
          </button>
        )}
      </td>
      <td className="td">
        <div className="flex items-center gap-1">
          <select
            className="input !py-0.5 max-w-[9rem]"
            value={accountId}
            disabled={busy || accounts.length === 0}
            onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : "")}
          >
            <option value="">— none —</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          {dirty && (
            <button className="btn-primary !px-2 !py-0.5 text-xs" disabled={busy} onClick={assign}>
              {suggested ? "Assign ✓" : "Assign"}
            </button>
          )}
        </div>
        {suggested && <div className="mt-0.5 text-[12px] text-amber-600">matched from filename</div>}
      </td>
      <td className="td text-slate-500 whitespace-nowrap">{new Date(im.importedAt).toLocaleString()}</td>
      <td className="td text-right">{im.transactionCount}</td>
      <td className="td text-right">{im.duplicateCount}</td>
      <td className="td text-right">
        <button
          className="btn-ghost !px-2 !py-0.5 text-xs text-rose-500 dark:text-rose-400"
          onClick={() => setAskUndo(true)}
        >
          Undo
        </button>
        {askUndo && (
          <ConfirmDialog
            title="Undo this import?"
            body={`The ${im.transactionCount} transactions from ${im.filename} will be deleted.`}
            confirmLabel="Delete them"
            danger
            onConfirm={async () => {
              setAskUndo(false);
              await api.delete(`/api/imports/${im.id}`);
              onChanged();
            }}
            onCancel={() => setAskUndo(false)}
          />
        )}
      </td>
    </tr>
  );
}

function ProfileEditor({ onMessage }: { onMessage: (m: string) => void }) {
  const { data } = useFetch<{
    active: string;
    profiles: { name: string; id: string; active: boolean }[];
  }>("/api/profiles");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!data) return <Spinner />;
  const me = data.profiles.find((p) => p.name === data.active);

  async function rename() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ from: string; to: string }>("/api/profiles/rename", {
        name: newName.trim(),
      });
      onMessage(`Profile renamed: ${r.from} → ${r.to}. Your data, password, and sign-in all moved with it.`);
      setNewName("");
      setTimeout(() => location.reload(), 800);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {error && <ErrorNote message={error} />}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
        <span>
          Profile name: <b>{data.active}</b>
        </span>
        <span className="text-slate-500">
          Account ID:{" "}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-slate-800">{me?.id ?? "—"}</code>
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          className="input min-w-0 flex-1 max-w-xs"
          placeholder="New profile name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <button className="btn-primary" onClick={rename} disabled={busy || !newName.trim()}>
          {busy ? "Renaming…" : "Rename"}
        </button>
      </div>
      <p className="text-xs text-slate-500">
        Renaming moves your database, password, and active sign-ins to the new name. The account ID
        is permanent — it uniquely identifies this profile no matter how often it's renamed.
      </p>
    </div>
  );
}

function SecurityEditor({ onMessage }: { onMessage: (m: string) => void }) {
  const { data: auth, refresh } = useFetch<{
    enabled: boolean;
    current: string | null;
    profiles: { name: string; protected: boolean }[];
  }>("/api/auth/status");
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!auth) return <Spinner />;
  const me = auth.profiles.find((p) => p.name === auth.current);
  const isProtected = me?.protected ?? false;

  async function setPw() {
    setError(null);
    if (password !== confirm) {
      setError("Passwords don't match");
      return;
    }
    try {
      await api.post("/api/auth/set-password", {
        password,
        currentPassword: isProtected ? current : undefined,
      });
      onMessage(
        isProtected
          ? "Password changed."
          : "Password set — sign-in is now required. Each profile is a separate account with its own data.",
      );
      setCurrent(""); setPassword(""); setConfirm("");
      refresh();
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function removePw() {
    setError(null);
    if (!current) {
      setError("Enter your current password to remove it");
      return;
    }
    try {
      await api.post("/api/auth/remove-password", { currentPassword: current });
      onMessage("Password removed for this profile.");
      setCurrent("");
      refresh();
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600 dark:text-slate-300">
        {auth.enabled
          ? <>Accounts are <b>on</b> — signing in is required. Signed in as <b>{auth.current}</b>{isProtected ? " (password protected)" : " (no password yet — set one below)"}.</>
          : <>Accounts are <b>off</b>. Set a password on this profile to require sign-in; other people can then use their own profiles as separate accounts.</>}
      </p>
      {error && <ErrorNote message={error} />}
      <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
        {isProtected && (
          <div>
            <label className="label">Current password</label>
            <PasswordInput value={current} onChange={setCurrent} />
          </div>
        )}
        <div>
          <label className="label">{isProtected ? "New password" : "Password"}</label>
          <PasswordInput value={password} onChange={setPassword} />
        </div>
        <div>
          <label className="label">Confirm</label>
          <PasswordInput value={confirm} onChange={setConfirm} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={setPw} disabled={password.length < 4}>
          {isProtected ? "Change password" : "Set password & require sign-in"}
        </button>
        {isProtected && (
          <button className="btn-ghost text-rose-500 dark:text-rose-400" onClick={removePw}>
            Remove password
          </button>
        )}
      </div>
      <p className="text-xs text-slate-500">
        Passwords are scrypt-hashed with per-profile salts; sessions are HttpOnly cookies (24h).
        Data stays local — this protects against other people using this computer, not a lost laptop
        (use disk encryption like FileVault for that).
      </p>
    </div>
  );
}

type MerchantWithCount = MerchantDTO & { _count: { transactions: number } };

function MerchantsEditor({ merchants, onChanged }: {
  merchants: MerchantWithCount[];
  onChanged: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [targetName, setTargetName] = useState("");
  const [merging, setMerging] = useState(false);

  const shown = merchants
    .filter((m) => m._count.transactions > 0)
    .filter((m) => !filter || m.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => b._count.transactions - a._count.transactions)
    .slice(0, 100);

  function toggle(id: number, _name: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    // Always recompute the suggested target from the CURRENT selection, so a
    // deselected merchant's name can never linger as the merge target.
    const names = merchants.filter((m) => next.has(m.id)).map((m) => m.name);
    setTargetName(names.sort((a, b) => a.length - b.length)[0] ?? "");
  }

  async function merge() {
    if (selected.size < 2 || !targetName.trim()) return;
    setMerging(true);
    try {
      await api.post("/api/merchants/merge", { ids: [...selected], name: targetName.trim() });
      setSelected(new Set());
      setTargetName("");
      onChanged();
    } finally {
      setMerging(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input
          className="input min-w-0 flex-1"
          placeholder="Filter merchants… (select 2+ to merge them)"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {selected.size >= 2 && (
          <>
            <input
              className="input w-44"
              placeholder="Merged name"
              value={targetName}
              onChange={(e) => setTargetName(e.target.value)}
            />
            <button className="btn-primary" onClick={merge} disabled={merging || !targetName.trim()}>
              Merge {selected.size}
            </button>
          </>
        )}
      </div>
      <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <div className="overflow-x-auto">
          {/* Scrolls sideways rather than squashing. On a phone these columns are
              wider than the screen, and a table that drags the whole page into
              horizontal scrolling is the worse of the two failures. */}
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {shown.map((m) => (
                <tr
                  key={m.id}
                  className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  onClick={() => toggle(m.id, m.name)}
                >
                  <td className="td w-8">
                    <input type="checkbox" readOnly checked={selected.has(m.id)} />
                  </td>
                  <td className="td">{m.name}</td>
                  <td className="td text-right text-xs text-slate-400">{m._count.transactions} txns</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-xs text-slate-500">
        Tick the variants of the same merchant, give them one name, and merge. "Auto-merge similar"
        handles the obvious ones (location suffixes, Zara/Zara Usa, WM Supercenter/Walmart…).
      </p>
    </div>
  );
}

/** The same words the import dialog uses for the account types. */
const ACCOUNT_TYPE_LABELS = [
  { value: "checking", label: "Checking" },
  { value: "savings", label: "Savings" },
  { value: "credit", label: "Credit card" },
  { value: "loan", label: "Loan" },
] as const;

function AccountsEditor({ accounts, onChanged }: { accounts: AccountDTO[]; onChanged: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState("checking");
  return (
    <div className="space-y-2">
      {accounts.map((a) => (
        <div key={a.id} className="flex items-center justify-between text-sm">
          <span>{a.name} <span className="text-xs text-slate-400">({ACCOUNT_TYPE_LABELS.find((t) => t.value === a.type)?.label ?? a.type})</span></span>
          <span className="tabular-nums text-slate-500">{a.balance != null && a.balance.toLocaleString("en-US", { style: "currency", currency: "USD" })}</span>
        </div>
      ))}
      <div className="flex flex-wrap gap-2 pt-1">
        <input className="input min-w-0 flex-1" placeholder="New account name" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
          {ACCOUNT_TYPE_LABELS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <button
          className="btn-primary"
          disabled={!name.trim()}
          onClick={async () => { await api.post("/api/accounts", { name: name.trim(), type }); setName(""); onChanged(); }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

function CategoriesEditor({ categories, onChanged }: { categories: CategoryDTO[]; onChanged: () => void }) {
  const [name, setName] = useState("");
  // A new category is a category, not income — it shouldn't be handed the
  // money-in green as its default swatch.
  const [color, setColor] = useState("#3a6098");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {categories.map((c) => <Badge key={c.id} color={c.color}>{c.name}</Badge>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <input className="input min-w-0 flex-1" placeholder="New category name" value={name} onChange={(e) => setName(e.target.value)} />
        <input type="color" className="input !p-1" value={color} onChange={(e) => setColor(e.target.value)} />
        <button
          className="btn-primary"
          disabled={!name.trim()}
          onClick={async () => { await api.post("/api/categories", { name: name.trim(), color, type: "expense" }); setName(""); onChanged(); }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

function RulesEditor({ rules, categories, onChanged }: {
  rules: RuleDTO[]; categories: CategoryDTO[]; onChanged: () => void;
}) {
  const [keyword, setKeyword] = useState("");
  const [categoryId, setCategoryId] = useState<number | "">("");
  const [filter, setFilter] = useState("");
  const shown = rules.filter(
    (r) => !filter || r.keyword.toLowerCase().includes(filter.toLowerCase()) || r.categoryName?.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input className="input min-w-0 flex-1" placeholder='Match phrase, e.g. "STARBUCKS"' value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : "")}>
          <option value="">Category…</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button
          className="btn-primary"
          disabled={!keyword.trim() || !categoryId}
          onClick={async () => {
            await api.post("/api/rules", { keyword: keyword.trim(), categoryId: Number(categoryId) });
            setKeyword("");
            onChanged();
          }}
        >
          Add
        </button>
      </div>
      <input className="input w-full" placeholder="Filter rules…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <div className="overflow-x-auto">
          {/* Scrolls sideways rather than squashing. On a phone these columns are
              wider than the screen, and a table that drags the whole page into
              horizontal scrolling is the worse of the two failures. */}
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="td font-mono text-xs">{r.keyword}</td>
                  <td className="td">→ {r.categoryName}</td>
                  <td className="td text-xs text-slate-400">{r.source}</td>
                  <td className="td text-right">
                    <button
                      className="btn-ghost tap-size justify-center !px-2 !py-0.5 text-xs"
                      aria-label={`Delete rule ${r.keyword}`}
                      onClick={async () => { await api.delete(`/api/rules/${r.id}`); onChanged(); }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
