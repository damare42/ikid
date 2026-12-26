/**
 * When the browser app offers to be installed, and how.
 *
 * Ikid in a browser keeps its data in that browser. Installed, it opens like
 * an app, works offline, and, on iPhone and iPad, is no longer a website
 * Safari can clear after 7 days without a visit. So it is worth saying
 * once, at a moment it means something: after the first statement goes in.
 *
 *  - Chrome, Edge and Android hand over a real install dialog
 *    (`beforeinstallprompt`), which the card's Install button opens.
 *  - iOS has no such thing; the card shows "Share, then Add to Home Screen".
 *    The welcome screen also offers it there *before* any data goes in,
 *    because a Home Screen app keeps its own data, separate from Safari's.
 *  - Anywhere else (Firefox, desktop Safari) there is nothing to offer, so
 *    nothing is shown.
 *
 * Asked at most twice: after the first import, and once more after a later
 * import at least a week after "Not now". Never while the backup reminder
 * is up (a backup matters more), never when already installed, and only in
 * the `app` build: the demo isn't installable and the installed Ikid is
 * already installed.
 *
 * Pure, so the rules are tested without a browser (server/src/tests).
 */
import { STORAGE } from "./build";

const DAY_MS = 86_400_000;
/** "Not now" holds the card back at least this long before it may come back. */
export const INSTALL_ASK_AGAIN_DAYS = 7;
/** How many times the card is ever shown. */
export const INSTALL_MAX_OFFERS = 2;

/** localStorage key for what the card remembers. Per build, like every key. */
export const INSTALL_STATE_KEY = STORAGE.key("installPrompt");

export interface PlatformInput {
  userAgent: string;
  /** `navigator.platform`, where it still exists. */
  platform?: string;
  maxTouchPoints?: number;
}

/**
 * iPhone, iPod or iPad, in Safari or any other iOS browser (they're all
 * Safari underneath, and none of them gets `beforeinstallprompt`).
 *
 * iPadOS asks for desktop sites by default and then says it's a Mac. A Mac
 * has no touch screen, so a "Macintosh" with touch points is an iPad.
 */
export function isIos({ userAgent, platform = "", maxTouchPoints = 0 }: PlatformInput): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent) || /^(iPhone|iPad|iPod)/.test(platform)) return true;
  const saysMac = /Macintosh/.test(userAgent) || platform === "MacIntel";
  return saysMac && maxTouchPoints > 1;
}

export interface StandaloneInput {
  /** `matchMedia("(display-mode: standalone)").matches` (and friends). */
  displayModeStandalone: boolean;
  /** iOS's own flag, `navigator.standalone`. */
  navigatorStandalone?: boolean;
}

/** Already opened from the Home Screen or as an installed app. */
export function isStandalone({ displayModeStandalone, navigatorStandalone }: StandaloneInput): boolean {
  return displayModeStandalone || navigatorStandalone === true;
}

/** What the card can offer here: the browser's own dialog, iOS steps, or nothing. */
export type InstallWay = "prompt" | "ios" | null;

export function installWay(opts: {
  build: string;
  ios: boolean;
  standalone: boolean;
  /** A `beforeinstallprompt` event is being held. */
  canPrompt: boolean;
}): InstallWay {
  if (opts.build !== "app" || opts.standalone) return null;
  if (opts.canPrompt) return "prompt";
  if (opts.ios) return "ios";
  return null;
}

/** What the card remembers between visits. */
export interface InstallPromptState {
  /** Installed (or the browser's dialog was accepted): never ask again. */
  installed: boolean;
  /** Times an import has made the card due (it is never due more than twice). */
  offers: number;
  /**
   * Due: it shows at the next moment it may, and keeps showing, on any
   * screen and after a reload, until Install or "Not now".
   */
  pending: boolean;
  /** When "Not now" (or the browser dialog's cancel) was last chosen. */
  dismissedAt: string | null;
  /** What the browser's install dialog last answered, for the record. */
  outcome: "accepted" | "dismissed" | null;
}

export const INITIAL_INSTALL_STATE: InstallPromptState = {
  installed: false, offers: 0, pending: false, dismissedAt: null, outcome: null,
};

/** Reads stored state, forgiving anything missing or malformed. */
export function parseInstallState(raw: string | null): InstallPromptState {
  if (!raw) return { ...INITIAL_INSTALL_STATE };
  try {
    const v = JSON.parse(raw) as Partial<InstallPromptState> | null;
    if (!v || typeof v !== "object") return { ...INITIAL_INSTALL_STATE };
    return {
      installed: v.installed === true,
      offers: typeof v.offers === "number" && v.offers >= 0 ? Math.floor(v.offers) : 0,
      pending: v.pending === true,
      dismissedAt: typeof v.dismissedAt === "string" ? v.dismissedAt : null,
      outcome: v.outcome === "accepted" || v.outcome === "dismissed" ? v.outcome : null,
    };
  } catch {
    return { ...INITIAL_INSTALL_STATE };
  }
}

/**
 * A statement was imported. The first one makes the card due; after "Not
 * now", only an import at least a week later does, and only once.
 */
export function afterImport(state: InstallPromptState, now: Date): InstallPromptState {
  if (state.installed || state.pending || state.offers >= INSTALL_MAX_OFFERS) return state;
  const due = { ...state, pending: true, offers: state.offers + 1 };
  if (state.offers === 0) return due;
  const dismissed = state.dismissedAt ? Date.parse(state.dismissedAt) : NaN;
  if (Number.isNaN(dismissed)) return state;
  if (now.getTime() - dismissed < INSTALL_ASK_AGAIN_DAYS * DAY_MS) return state;
  return due;
}

/** "Not now", or cancel in the browser's own dialog. */
export function afterDismiss(state: InstallPromptState, now: Date, outcome: "dismissed" | null = null): InstallPromptState {
  return { ...state, pending: false, dismissedAt: now.toISOString(), outcome: outcome ?? state.outcome };
}

/** Installed: by the card, the browser's own menu, or found running installed. */
export function afterInstalled(state: InstallPromptState): InstallPromptState {
  return { ...state, installed: true, pending: false, outcome: state.installed ? state.outcome : "accepted" };
}

/**
 * Whether the card shows right now. Waits behind the import dialog and the
 * backup reminder: if both are due, the backup goes first and this comes at
 * the next moment nothing more important is on screen.
 */
export function showInstallCard(opts: {
  state: InstallPromptState;
  way: InstallWay;
  importDialogOpen: boolean;
  backupReminderShown: boolean;
  /**
   * Settings has its own "Save a backup file" and "Where is my data?": the
   * card there made two Save buttons on one screen. It waits for the next.
   */
  onSettings?: boolean;
}): boolean {
  const { state, way } = opts;
  if (!way || state.installed || !state.pending) return false;
  if (opts.importDialogOpen || opts.backupReminderShown || opts.onSettings) return false;
  return true;
}

/**
 * The iOS card's last step, once opened: save a backup file to bring over,
 * or, with one saved today and nothing changed since, just "Done" (which is
 * recorded like "Not now").
 */
export function iosCardStep(backupSavedToday: boolean): { line: string; action: "save" | "done" } {
  return backupSavedToday
    ? { line: INSTALL_COPY.iosMoveDataSaved, action: "done" }
    : { line: INSTALL_COPY.iosMoveData, action: "save" };
}

/** Whether the welcome screen offers "Add to Home Screen first". iOS only. */
export function offerInstallFirst(opts: { build: string; ios: boolean; standalone: boolean }): boolean {
  return opts.build === "app" && opts.ios && !opts.standalone;
}

/** The card's words, in one place. */
export const INSTALL_COPY = {
  /** Chrome, Edge and Android: the browser's own Install dialog. */
  promptTitle: "Install Ikid as an app",
  promptBody: "It opens in its own window and works offline. Your data stays on this device.",
  /** iOS, closed: one line and two buttons. */
  iosTitle: "Add Ikid to your Home Screen",
  iosLine: "so Safari can't clear your data",
  iosShowMe: "Show me how",
  iosReason: "Safari can clear websites' data after 7 days without a visit. Added to your Home Screen, Ikid keeps it.",
  /** iOS gives a Home Screen app its own storage, separate from Safari's. */
  iosMoveData:
    "The Home Screen Ikid starts empty: it can't see what's in Safari. Save a backup file here first, then open Ikid " +
    "from your Home Screen and choose \"I have a backup file\".",
  /** …when a backup saved today already has everything in it. */
  iosMoveDataSaved:
    "You saved a backup today. After adding Ikid, open it from your Home Screen and choose \"I have a backup file\".",
  iosBeforeData:
    "Do it before you add anything: Ikid on your Home Screen keeps its own data, separate from Safari.",
  installFirstLink: "On iPhone or iPad? Add Ikid to your Home Screen first",
} as const;
