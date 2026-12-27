/**
 * Demo-mode UI.
 *
 *  - `DemoBanner`   — a persistent, unmissable strip shown on every screen
 *                     while a demo profile is active. Mount it in the shell.
 *  - `DemoModeCard` — installed build, Settings: load demo data, with an
 *                     honest explanation of where it goes.
 *  - `SampleDataCard` — browser build, Settings: try the sample data, or
 *                     swap it for your own.
 *  - `useDemoStatus` — shared fetch, in case anything else needs to know.
 *
 * Two rules shape the styling:
 *  1. State is never signalled by colour alone (WCAG 1.4.1). The banner says
 *     the words "SAMPLE DATA" in a chip, plus a sentence of plain English. Strip
 *     every colour out and it still reads correctly.
 *  2. Only existing Tailwind tokens, no hex. The pairs used here were measured
 *     against WCAG AA (4.5:1) and are pinned by assertions in
 *     server/src/tests/demo-data.test.ts:
 *       light  amber-800 on amber-50   7.67:1   heading
 *              slate-700 on amber-50   7.17:1   body
 *              white     on amber-800  8.25:1   chip
 *              amber-600 on amber-50   4.39:1   1px border (non-text, needs 3:1)
 *       dark   amber-300 on slate-900  8.13:1   heading
 *              slate-300 on slate-900 11.19:1   body
 *              slate-950 on amber-300  8.93:1   chip
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import type {
  BrowserOtherTabNotice, BrowserReadOnlyState, BrowserStorageStatus, DemoLoadResultDTO, DemoStatusDTO,
} from "@shared/demo";
import { api } from "../lib/api";
import { DATA_CHANGED_EVENT, saveBackupFile } from "../lib/browserBackup";
import { IMPORT_DIALOG_EVENT, isImportDialogOpen, setBackupReminderShown } from "../lib/appEvents";
import {
  NUDGE_DISMISSED_KEY, NUDGE_DISMISSED_PENDING, backupNudge, nudgeFingerprint, stripSavedLine,
} from "../lib/backupNudge";
import { watchFocus } from "../lib/focus";
import { onIos } from "../lib/installOffer";
import { APP_PATH, IS_HOSTED_DEMO } from "../lib/build";
import RestoreOverDamaged from "./RestoreOverDamaged";
import { RESET_SAMPLE_CONFIRM, START_OWN_CONFIRM, USE_APP_LABEL } from "../lib/sampleDataCopy";
import { TRY_SAMPLE_CONFIRM, sampleCardKind } from "../lib/settingsCopy";
import { useFetch } from "../hooks/useFetch";
import { Card, ConfirmDialog, ErrorNote, Spinner } from "./ui";
import InstallCard from "./InstallCard";

export function useDemoStatus() {
  const status = useFetch<DemoStatusDTO>("/api/demo/status");
  const { refresh } = status;
  useEffect(() => {
    window.addEventListener(DATA_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, refresh);
  }, [refresh]);
  return status;
}

/** The chip that carries the actual word. Reused by the banner and the card. */
function DemoChip({ children = "SAMPLE DATA" }: { children?: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-chrome bg-amber-800 px-2 py-0.5 text-[12px] font-extrabold uppercase tracking-[0.14em] text-white dark:bg-amber-300 dark:text-slate-950">
      {children}
    </span>
  );
}

/**
 * Shown on every screen while the active profile holds generated data.
 * Renders nothing at all in a normal profile, so the cost of demo mode to a
 * real user is exactly zero pixels.
 */
export default function DemoBanner() {
  const { data, refresh } = useDemoStatus();
  if (!data) return null;
  // Said above everything else: what this tab shows just changed under the
  // person's feet, and they should know why.
  return (
    <>
      {data.browserStorage?.otherTab && <OtherTabNotice notice={data.browserStorage.otherTab} />}
      <BannerBody data={data} refresh={refresh} />
    </>
  );
}

function BannerBody({ data, refresh }: { data: DemoStatusDTO; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"startOwn" | "reset" | null>(null);

  // Saved data this page can't use. Says so and offers a reload — and, when
  // it is damaged, restoring a backup file over it (the damaged record kept
  // aside first). Nothing else: no reset, no "start with my own data".
  if (data.browserStorage?.readOnly) return <ReadOnlyNotice state={data.browserStorage.readOnly} />;
  // Browser version holding the visitor's own data: no demo strip, but still
  // say so if nothing is being saved.
  if (!data.isDemo) {
    return (
      <>
        <StorageWarning storage={data.browserStorage} standalone />
        <BackupReminder status={data} />
        {/* After the first import, in the same slot, and only while the
            backup reminder isn't showing (components/InstallCard.tsx). */}
        <InstallCard storage={data.browserStorage} />
      </>
    );
  }

  async function startOwn() {
    setAsking(null);
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/demo/start-own");
      window.location.hash = "#/";
      window.location.reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      refresh();
    }
  }

  async function reset() {
    setAsking(null);
    setBusy(true);
    setError(null);
    try {
      await api.post<DemoLoadResultDTO>("/api/demo/reset");
      window.location.reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      refresh();
    }
  }

  return (
    // `relative` so the ⓘ panel can be positioned against the banner rather
    // than inserted into it — see DetailToggle.
    <div className="no-print relative border border-amber-600 bg-amber-50 px-4 py-2 dark:border-amber-300 dark:bg-slate-900">
      <div
        role="status"
        className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center gap-x-2 gap-y-1"
      >
        {/* Two groups that wrap as units: what this is, then what to do.
            On a phone the actions drop to a second row together instead of
            squeezing the sentence into a sliver beside them. */}
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-2">
          <DemoChip />
          {/* One line, always. The full paragraph moved behind the ⓘ: the banner
              has to be on every screen, and a five-line block of explanation
              repeated on every screen stops being read and starts being scrolled
              past — on a phone it was consuming the entire first viewport.
              What survives here is the only sentence that must land. */}
          <span className="min-w-0 flex-1 text-[13px] font-bold text-amber-800 dark:text-amber-300">
            None of these numbers are real.
          </span>
          <DetailToggle profile={data.profile} range={data.range} storage={data.browserStorage} />
        </div>
        {/* Not shrink-0: on a phone the two buttons are wider than the
            banner, and wrap rather than run past its edge. */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <button className="btn-ghost shrink-0 !py-1 text-xs" onClick={() => setAsking("reset")} disabled={busy}>
            {busy ? "Working…" : "↺ Start the sample over"}
          </button>
          {IS_HOSTED_DEMO ? (
            // The demo keeps nothing, so it never takes anyone's own data:
            // that's what the app is for, on the same site.
            <a className="btn-primary shrink-0 !py-1 text-xs" href={APP_PATH}>
              {USE_APP_LABEL}
            </a>
          ) : data.browserStorage && (
            <button className="btn-primary shrink-0 !py-1 text-xs" onClick={() => setAsking("startOwn")} disabled={busy}>
              Start with my own data →
            </button>
          )}
        </div>
      </div>
      {asking === "startOwn" && (
        <ConfirmDialog
          {...START_OWN_CONFIRM}
          onConfirm={() => void startOwn()}
          onCancel={() => setAsking(null)}
        />
      )}
      {asking === "reset" && (
        <ConfirmDialog
          {...RESET_SAMPLE_CONFIRM}
          onConfirm={() => void reset()}
          onCancel={() => setAsking(null)}
        />
      )}
      {error && (
        <div className="mx-auto mt-2 w-full max-w-[1200px]">
          <ErrorNote message={error} />
        </div>
      )}
      <StorageWarning storage={data.browserStorage} />
    </div>
  );
}

/**
 * Browser version, when the saved data was written by a newer Ikid or couldn't
 * be read. The page is empty and changes are refused, so this has to explain
 * why — in words for someone who has never heard of a snapshot version — and
 * reassure them their data is still there. Reload is the only action: it
 * picks up an update, or retries a read that failed for a passing reason.
 */
function ReadOnlyNotice({ state }: { state: BrowserReadOnlyState }) {
  return (
    <div className="no-print border border-amber-600 bg-amber-50 px-4 py-2 dark:border-amber-300 dark:bg-slate-900">
      <div
        role="alert"
        className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center gap-x-3 gap-y-1 text-[13px]"
      >
        <DemoChip>Read-only</DemoChip>
        <span className="min-w-0 flex-1 text-slate-700 dark:text-slate-300">
          <b className="text-amber-800 dark:text-amber-300">
            {state.reason === "newer" ? "Your data is safe, but this page is out of date." : "Your data hasn't been changed."}
          </b>{" "}
          {state.message}
          {state.detail && <span className="text-slate-600 dark:text-slate-400"> (Details: {state.detail})</span>}
        </span>
        {/* Damaged data: the message says to restore a backup file, so the
            notice offers it (replace only; the damaged record is kept aside). */}
        {state.reason === "unreadable" && <RestoreOverDamaged />}
        <button className="btn-primary shrink-0 !py-1 text-xs" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    </div>
  );
}

/**
 * Browser version, when another tab of the same browser saved changes and
 * this tab reloaded them. Plain words, once, dismissible — and honest when a
 * change made here at the same moment couldn't be kept. Refresh re-draws the
 * current screen from the data now loaded.
 */
function OtherTabNotice({ notice }: { notice: BrowserOtherTabNotice }) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (dismissed === notice.at) return null;
  return (
    <div className="no-print border border-amber-600 bg-amber-50 px-4 py-2 dark:border-amber-300 dark:bg-slate-900">
      <div
        role={notice.lostChange ? "alert" : "status"}
        className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center gap-x-3 gap-y-1 text-[13px]"
      >
        <span className="min-w-0 flex-1 text-slate-700 dark:text-slate-300">
          <b className="text-amber-800 dark:text-amber-300">
            {notice.lostChange ? "Your last change wasn't saved." : "Updated from another tab."}
          </b>{" "}
          {notice.message}
        </span>
        <button className="btn-primary shrink-0 !py-1 text-xs" onClick={() => window.location.reload()}>
          Refresh
        </button>
        <button className="btn-ghost shrink-0 !py-1 text-xs" onClick={() => setDismissed(notice.at)}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

/** "Not now" on the backup reminder: hidden while the reminder stays the same. */
function readDismissed(): string | null {
  try {
    return window.sessionStorage.getItem(NUDGE_DISMISSED_KEY);
  } catch {
    return null;
  }
}

/**
 * Browser version, own data: remind about a backup file when there's
 * something new to lose — never backed up, transactions added since, or a
 * week-old backup with changes since (rules in lib/backupNudge.ts). Browser
 * storage is one "clear site data" away from gone, and the person is
 * unlikely to know that unless told. Quiet when nothing has changed, however
 * long ago the backup was.
 */
function BackupReminder({ status }: { status: DemoStatusDTO }) {
  const { pathname } = useLocation();
  // "Save a backup file" worked: said in the strip's place until the next
  // screen, and the install card waits until then too, so a save is never
  // answered by another request to save.
  const [savedFile, setSavedFile] = useState<{ name: string; path: string } | null>(null);
  const confirming = savedFile != null && savedFile.path === pathname;
  useEffect(() => {
    if (savedFile && savedFile.path !== pathname) setSavedFile(null);
  }, [savedFile, pathname]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(readDismissed);
  // Hidden behind an open import dialog: its done step makes the same offer.
  const [importOpen, setImportOpen] = useState(isImportDialogOpen);
  useEffect(() => {
    const sync = () => {
      setImportOpen(isImportDialogOpen());
      setDismissed(readDismissed()); // the done step's "Not now" may have set it
    };
    window.addEventListener(IMPORT_DIALOG_EVENT, sync);
    return () => window.removeEventListener(IMPORT_DIALOG_EVENT, sync);
  }, []);
  const storage = status.browserStorage;
  const input = storage ? { transactions: status.counts.transactions, storage } : null;
  const nudge = input && storage?.enabled && !storage.firstRun ? backupNudge(input, new Date()) : null;
  const fingerprint = input && nudge ? nudgeFingerprint(input, nudge) : null;
  const shown = !importOpen &&
    (confirming || (fingerprint != null && dismissed !== fingerprint && dismissed !== NUDGE_DISMISSED_PENDING));
  // The install card waits while this is up (lib/appEvents.ts). Before paint,
  // so the card never flashes up for a frame beside it.
  useLayoutEffect(() => setBackupReminderShown(shown), [shown]);
  useLayoutEffect(() => () => setBackupReminderShown(false), []);
  if (importOpen) return null;
  if (confirming && savedFile) {
    return (
      <div className="no-print border border-emerald-300 bg-emerald-50 px-4 py-2 dark:border-emerald-800 dark:bg-emerald-950">
        <p role="status" className="mx-auto w-full max-w-[1200px] text-[13px] text-emerald-900 dark:text-emerald-100">
          <span aria-hidden="true">✓ </span>{stripSavedLine(savedFile.name, onIos())}
        </p>
      </div>
    );
  }
  if (!input || !nudge || fingerprint == null) return null;
  const shownFingerprint: string = fingerprint;
  if (dismissed === fingerprint) return null;
  // "Not now" in the import's done step: this is the reminder it turned down.
  if (dismissed === NUDGE_DISMISSED_PENDING) {
    adoptDismissal(fingerprint);
    return null;
  }

  function adoptDismissal(fp: string) {
    try {
      window.sessionStorage.setItem(NUDGE_DISMISSED_KEY, fp);
    } catch {
      /* hidden for this page view only */
    }
    queueMicrotask(() => setDismissed(fp));
  }

  // Both buttons take the strip's buttons away (Save leaves a line saying the
  // file is ready); focus then goes to the page's heading (lib/focus.ts).
  function notNow(button: Element) {
    const settle = watchFocus(button);
    try {
      window.sessionStorage.setItem(NUDGE_DISMISSED_KEY, shownFingerprint);
    } catch {
      /* hidden for this page view only */
    }
    setDismissed(shownFingerprint);
    settle();
  }

  async function save(button: Element) {
    const settle = watchFocus(button);
    setBusy(true);
    setError(null);
    try {
      const name = await saveBackupFile(); // announces the change; the banner refetches
      setSavedFile({ name, path: pathname });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      settle();
    }
  }

  return (
    <div className="no-print border border-amber-600 bg-amber-50 px-4 py-2 dark:border-amber-300 dark:bg-slate-900">
      {/* On a phone the sentence sits above the buttons rather than being
          squeezed into a narrow column beside them. */}
      <div role="status" className="mx-auto flex w-full max-w-[1200px] flex-col gap-2 text-[13px] sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-1">
        <span className="min-w-0 flex-1 text-slate-700 dark:text-slate-300">{nudge.text}</span>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button className="btn-primary shrink-0 !py-1 text-xs" onClick={(e) => void save(e.currentTarget)} disabled={busy}>
            {busy ? "Preparing…" : "Save a backup file"}
          </button>
          <button className="btn-ghost shrink-0 !py-1 text-xs" onClick={(e) => notNow(e.currentTarget)} disabled={busy}>
            Not now
          </button>
        </div>
      </div>
      {error && <div className="mx-auto mt-2 w-full max-w-[1200px]"><ErrorNote message={error} /></div>}
    </div>
  );
}

/**
 * Said out loud, because the alternative is someone spending an evening
 * entering budgets and finding them gone on reload. Renders nothing on an
 * install (no `storage`) or while saving works.
 */
function StorageWarning({ storage, standalone = false }: {
  storage?: BrowserStorageStatus; standalone?: boolean;
}) {
  // The demo keeps nothing on purpose, and says so in its own banner.
  if (!storage || storage.ephemeral || (storage.enabled && !storage.error)) return null;
  const text = (
    <p role="alert" className="mx-auto mt-1 w-full max-w-[1200px] text-[13px] font-bold text-slate-700 dark:text-slate-300">
      ⚠ Changes aren't being saved in this browser
      {storage.error ? ` (${storage.error})` : " (browser storage is unavailable here, e.g. a private window)"}
      {" "}— they'll be lost when you close or reload the page.
    </p>
  );
  return standalone ? (
    <div className="no-print border border-amber-600 bg-amber-50 px-4 py-2 dark:border-amber-300 dark:bg-slate-900">{text}</div>
  ) : text;
}

/**
 * The ⓘ that holds the rest of the explanation.
 *
 * Hover alone would have been wrong. A phone has no hover, and the phone is
 * where the space was being wasted — so the detail would have become
 * unreachable on exactly the device the change was made for. This opens on
 * hover *and* on click/tap, and closes on Escape, which is also what WCAG
 * 1.4.13 asks of content shown on hover: dismissible, hoverable, persistent.
 *
 * The panel is positioned against the banner instead of being inserted into
 * it, and that is not a stylistic preference — the first version expanded
 * inline and flickered violently on hover. Opening made the banner taller,
 * which moved the button out from under the cursor, which fired mouseleave,
 * which closed it, which moved the button back under the cursor, which fired
 * mouseenter. A hover that changes the layout containing the thing being
 * hovered is a feedback loop, and it will oscillate at frame rate.
 *
 * So: `absolute`, taking no space, leaving the button exactly where it was.
 * The short close delay is belt and braces for the gap between the icon and
 * the panel, and it keeps the panel reachable with the pointer.
 */
function DetailToggle({ profile, range, storage }: {
  profile: string; range?: { from: string; to: string } | null; storage?: BrowserStorageStatus;
}) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);

  const show = () => { window.clearTimeout(closeTimer.current); setOpen(true); };
  const hide = () => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 120);
  };
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  return (
    <>
      {/* The pill is drawn inside the button rather than being it, so on a
          touch screen the button grows to 44px (`tap-size`) and the pill
          stays the size it is. */}
      <button
        type="button"
        className="tap-size group inline-flex shrink-0 items-center justify-center"
        aria-expanded={open}
        aria-label={open ? "Hide sample data details" : "What is sample data?"}
        onClick={() => (open ? setOpen(false) : show())}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
      >
        <span
          aria-hidden="true"
          className="rounded-full border border-amber-800/40 px-[7px] text-[12px] font-bold leading-[18px] text-amber-800 group-hover:bg-amber-800 group-hover:text-white dark:border-amber-300/40 dark:text-amber-300 dark:group-hover:bg-amber-300 dark:group-hover:text-slate-950"
        >
          i
        </span>
      </button>
      {open && (
        <p
          role="tooltip"
          onMouseEnter={show}
          onMouseLeave={hide}
          className="absolute left-0 right-0 top-full z-30 border border-amber-600 bg-amber-50 px-4 py-2 text-[13px] text-slate-700 shadow-lg dark:border-amber-300 dark:bg-slate-900 dark:text-slate-300"
        >
          {storage ? (
            <>
              This is sample data: made-up accounts and shops, created in this browser.{" "}
              {storage.ephemeral
                ? <>The demo keeps nothing: reload and it starts over. To use your own data, open Ikid itself.</>
                : storage.enabled
                ? <>Changes you make are kept only in this browser.</>
                : <>This browser can't keep anything for this page, so changes last until you reload.</>}
            </>
          ) : (
            <>
              This is sample data: made-up accounts and shops, created on this computer in the{" "}
              <b>{profile}</b> profile{range && <>, covering {range.from} to {range.to}</>}. Your own data
              is in a separate file and is untouched.
            </>
          )}
        </p>
      )}
    </>
  );
}

/**
 * Browser build, Settings: the way into sample data, or out of it. Shown
 * only when there is something to offer: Ikid is empty (try the sample), or
 * it is showing the sample (start with your own). Hidden once your own data
 * is here, rather than showing a button that can't be pressed.
 */
export function SampleDataCard() {
  const { data, refresh } = useDemoStatus();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The demo is sample data and nothing else; there's no way in or out of it.
  if (!data || IS_HOSTED_DEMO) return null;
  const kind = sampleCardKind(data);
  if (!kind) return null;

  async function go() {
    setAsking(false);
    setBusy(true);
    setFailure(null);
    try {
      await api.post(kind === "sample" ? "/api/demo/start-own" : "/api/demo/load", kind === "sample" ? undefined : { target: "current" });
      window.location.hash = "#/";
      window.location.reload();
    } catch (e) {
      setFailure((e as Error).message);
      setBusy(false);
      refresh();
    }
  }

  return (
    <Card title="Sample data">
      {failure && <div className="mb-3"><ErrorNote message={failure} /></div>}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-slate-700 dark:text-slate-300">
          {kind === "sample" ? "You're looking at sample data." : "Want to look around first?"}
        </span>
        <button className="btn-primary" onClick={() => setAsking(true)} disabled={busy}>
          {busy ? "Working…" : kind === "sample" ? "Start with my own data" : "Try with sample data"}
        </button>
      </div>
      {asking && (
        <ConfirmDialog
          {...(kind === "sample" ? START_OWN_CONFIRM : TRY_SAMPLE_CONFIRM)}
          onConfirm={() => void go()}
          onCancel={() => setAsking(false)}
        />
      )}
    </Card>
  );
}

/**
 * Installed build, Settings: load demo data into a separate profile (or this
 * one, while it's empty) and an honest explanation of where it goes.
 */
export function DemoModeCard() {
  const { data, loading, error, refresh } = useDemoStatus();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  // With accounts enabled the server refuses to switch profiles at all, so
  // the only available destination is this profile — which the server will
  // still refuse unless it is empty.
  const target = data?.authEnabled ? "current" : "demo";

  async function load() {
    setAsking(false);
    setBusy(true);
    setFailure(null);
    try {
      await api.post<DemoLoadResultDTO>("/api/demo/load", { target });
      // The active profile changed, so reload rather than trying to invalidate
      // every cached page — this is what the profile switcher already does.
      window.location.reload();
    } catch (e) {
      setFailure((e as Error).message);
      setBusy(false);
      refresh();
    }
  }

  if (loading) return <Spinner />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;

  return (
    <Card title="Demo mode">
      {failure && (
        <div className="mb-3">
          <ErrorNote message={failure} />
        </div>
      )}

      {data.isDemo ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <DemoChip>Active</DemoChip>
          <span className="text-slate-700 dark:text-slate-300">
            This profile holds generated data (seed <b>{data.seed}</b>
            {data.generatedAt && <>, made {data.generatedAt.slice(0, 10)}</>}). Use the banner at the
            top of the page to regenerate it.
          </span>
        </div>
      ) : (
        <>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            Fill a profile with {" "}
            <b>two years of invented transactions</b> — fake banks, fake merchants, fake salary — so
            every screen has something to show before you import a real statement. It is generated
            locally from a fixed seed, so it is the same every time.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-400">
            <li>
              {data.authEnabled ? (
                <>Goes into this profile, and only while it is completely empty.</>
              ) : (
                <>
                  Goes into a separate <b>demo</b> profile with its own database file — your data is
                  never written over.
                </>
              )}
            </li>
            <li>Delete it any time by switching profiles; reset it from the demo banner.</li>
          </ul>

          {!data.canLoadHere && data.authEnabled && (
            <p className="mt-3 border-l-2 border-amber-600 bg-amber-50 py-2 pl-4 pr-3 text-sm text-slate-700 dark:border-amber-300 dark:bg-slate-800 dark:text-slate-300">
              <b className="text-amber-800 dark:text-amber-300">Not available here.</b>{" "}
              {data.blockedReason}
            </p>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="btn-primary"
              onClick={() => setAsking(true)}
              disabled={busy || (data.authEnabled && !data.canLoadHere)}
            >
              {busy ? "Generating…" : "Explore with demo data"}
            </button>
          </div>
        </>
      )}
      {asking && (
        <ConfirmDialog
          title={target === "demo" ? "Switch to the demo profile?" : "Fill this profile with demo data?"}
          body={target === "demo"
            ? 'Create (or refresh) the separate "demo" profile and switch to it? Your own data stays where it is.'
            : "Fill this profile with generated demo data? This only works while the profile is empty."}
          confirmLabel="Explore with demo data"
          onConfirm={() => void load()}
          onCancel={() => setAsking(false)}
        />
      )}
    </Card>
  );
}
