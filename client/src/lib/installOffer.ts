/**
 * The browser side of the install card (rules in lib/installPrompt.ts):
 * holds on to the browser's install dialog, remembers what was answered,
 * and tells the card when any of that changes.
 *
 * `app` build only. The demo isn't installable, and the installed Ikid's
 * server build keeps the browser's own install offer untouched.
 */
import { BUILD } from "./build";
import {
  INSTALL_STATE_KEY, afterDismiss, afterImport, afterInstalled, installWay, isIos, isStandalone, parseInstallState,
  type InstallPromptState, type InstallWay,
} from "./installPrompt";

/** Chromium's `beforeinstallprompt` event; not in the DOM typings. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let held: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
let version = 0;
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};

function readState(): InstallPromptState {
  try {
    return parseInstallState(window.localStorage.getItem(INSTALL_STATE_KEY));
  } catch {
    return parseInstallState(null);
  }
}

function writeState(next: InstallPromptState): void {
  try {
    window.localStorage.setItem(INSTALL_STATE_KEY, JSON.stringify(next));
  } catch {
    /* no localStorage (a private window): the card is just forgotten sooner */
  }
  notify();
}

export function runningStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const mm = (q: string) => typeof window.matchMedia === "function" && window.matchMedia(q).matches;
  return isStandalone({
    displayModeStandalone: mm("(display-mode: standalone)") || mm("(display-mode: fullscreen)") || mm("(display-mode: minimal-ui)"),
    navigatorStandalone: (navigator as Navigator & { standalone?: boolean }).standalone,
  });
}

export function onIos(): boolean {
  return isIos({ userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints });
}

/**
 * Called once at start-up, before anything renders: Chromium fires
 * `beforeinstallprompt` early, and only once per page load.
 */
export function captureInstallPrompt(): void {
  if (BUILD !== "app" || typeof window === "undefined") return;
  window.addEventListener("beforeinstallprompt", (e) => {
    // Keep the browser's own mini-bar quiet; Ikid asks at a better moment.
    e.preventDefault();
    held = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    held = null;
    writeState(afterInstalled(readState()));
  });
  // Opened installed: nothing to offer, ever again in this browser.
  if (runningStandalone() && !readState().installed) writeState(afterInstalled(readState()));
}

export const installOffer = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Changes whenever anything the card reads changes. */
  version: () => version,
  state: readState,
  way(): InstallWay {
    return installWay({ build: BUILD, ios: onIos(), standalone: runningStandalone(), canPrompt: held != null });
  },
  /** A statement went in. */
  noteImport(now = new Date()): void {
    if (BUILD !== "app") return;
    const before = readState();
    const after = afterImport(before, now);
    if (after !== before) writeState(after);
  },
  notNow(now = new Date()): void {
    writeState(afterDismiss(readState(), now));
  },
  /** Opens the browser's own install dialog and records the answer. */
  async install(now = new Date()): Promise<void> {
    const e = held;
    if (!e) return;
    held = null; // a held event can be used once
    try {
      await e.prompt();
      const { outcome } = await e.userChoice;
      writeState(outcome === "accepted" ? afterInstalled(readState()) : afterDismiss(readState(), now, "dismissed"));
    } catch {
      writeState(afterDismiss(readState(), now, "dismissed"));
    }
  },
};
