/**
 * The browser app's install card (NO-INSTALL-PLAN item 15).
 *
 *  - Which platform gets what: the browser's own Install dialog, the iOS
 *    "Share, then Add to Home Screen" steps, or nothing (pure rules in
 *    client/src/lib/installPrompt.ts).
 *  - When: after the first import, once more after a later import at least a
 *    week after "Not now", then never; never once installed.
 *  - Never beside the backup reminder or the import dialog.
 *  - The `app` build only: not the demo, not the installed (server) build.
 *  - The browser side (lib/installOffer.ts) against a small fake window.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  INITIAL_INSTALL_STATE, INSTALL_ASK_AGAIN_DAYS, INSTALL_COPY, INSTALL_STATE_KEY, afterDismiss, afterImport,
  afterInstalled, installWay, iosCardStep, isIos, isStandalone, offerInstallFirst, parseInstallState, showInstallCard,
  type InstallPromptState,
} from "../../../client/src/lib/installPrompt.js";
import { backupSavedToday, stripSavedLine } from "../../../client/src/lib/backupNudge.js";

const DAY = 86_400_000;
const NOW = new Date("2026-12-21T12:00:00Z");
const later = (days: number) => new Date(NOW.getTime() + days * DAY);

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  ipadOld: "Mozilla/5.0 (iPad; CPU OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1",
  // iPadOS asks for desktop sites by default: it says it's a Mac.
  ipadDesktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36",
  chromeDesktop: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  chromeIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0 Mobile/15E148 Safari/604.1",
};

describe("isIos", () => {
  it("knows an iPhone and an iPad, in Safari or any other iOS browser", () => {
    expect(isIos({ userAgent: UA.iphone, platform: "iPhone", maxTouchPoints: 5 })).toBe(true);
    expect(isIos({ userAgent: UA.ipadOld, platform: "iPad", maxTouchPoints: 5 })).toBe(true);
    expect(isIos({ userAgent: UA.chromeIos, platform: "iPhone", maxTouchPoints: 5 })).toBe(true);
  });

  it("knows an iPad asking for desktop sites by its touch screen", () => {
    expect(isIos({ userAgent: UA.ipadDesktop, platform: "MacIntel", maxTouchPoints: 5 })).toBe(true);
  });

  it("a Mac without a touch screen is a Mac", () => {
    expect(isIos({ userAgent: UA.mac, platform: "MacIntel", maxTouchPoints: 0 })).toBe(false);
    expect(isIos({ userAgent: UA.mac, platform: "MacIntel" })).toBe(false);
  });

  it("Android and desktop Chrome aren't iOS", () => {
    expect(isIos({ userAgent: UA.android, platform: "Linux armv8l", maxTouchPoints: 5 })).toBe(false);
    expect(isIos({ userAgent: UA.chromeDesktop, platform: "Linux x86_64", maxTouchPoints: 0 })).toBe(false);
  });
});

describe("isStandalone", () => {
  it("is the display mode, or iOS's own flag", () => {
    expect(isStandalone({ displayModeStandalone: true })).toBe(true);
    expect(isStandalone({ displayModeStandalone: false, navigatorStandalone: true })).toBe(true);
    expect(isStandalone({ displayModeStandalone: false, navigatorStandalone: false })).toBe(false);
    expect(isStandalone({ displayModeStandalone: false })).toBe(false);
  });
});

describe("installWay: what the card can offer", () => {
  const base = { build: "app", ios: false, standalone: false, canPrompt: false };

  it("the browser's own dialog when one is held, the iOS steps on iOS", () => {
    expect(installWay({ ...base, canPrompt: true })).toBe("prompt");
    expect(installWay({ ...base, ios: true })).toBe("ios");
  });

  it("nothing where there's nothing to offer (Firefox, desktop Safari)", () => {
    expect(installWay(base)).toBeNull();
  });

  it("nothing once installed", () => {
    expect(installWay({ ...base, canPrompt: true, standalone: true })).toBeNull();
    expect(installWay({ ...base, ios: true, standalone: true })).toBeNull();
  });

  it("nothing in the demo or the installed Ikid's server build", () => {
    for (const build of ["demo", "server"]) {
      expect(installWay({ ...base, build, canPrompt: true })).toBeNull();
      expect(installWay({ ...base, build, ios: true })).toBeNull();
    }
  });
});

describe("when the card is due", () => {
  it("not before any import", () => {
    expect(INITIAL_INSTALL_STATE.pending).toBe(false);
  });

  it("after the first import", () => {
    const s = afterImport(INITIAL_INSTALL_STATE, NOW);
    expect(s.pending).toBe(true);
    expect(s.offers).toBe(1);
  });

  it("a second import while it's still waiting doesn't use up another chance", () => {
    const s = afterImport(afterImport(INITIAL_INSTALL_STATE, NOW), later(10));
    expect(s.offers).toBe(1);
  });

  it("after Not now, an import within a week doesn't bring it back", () => {
    const dismissed = afterDismiss(afterImport(INITIAL_INSTALL_STATE, NOW), NOW);
    expect(dismissed.pending).toBe(false);
    expect(afterImport(dismissed, later(1)).pending).toBe(false);
    expect(afterImport(dismissed, later(INSTALL_ASK_AGAIN_DAYS - 0.01)).pending).toBe(false);
  });

  it("an import a week or more later brings it back once", () => {
    const dismissed = afterDismiss(afterImport(INITIAL_INSTALL_STATE, NOW), NOW);
    const again = afterImport(dismissed, later(INSTALL_ASK_AGAIN_DAYS));
    expect(again.pending).toBe(true);
    expect(again.offers).toBe(2);
  });

  it("then never again, however long after", () => {
    let s: InstallPromptState = afterImport(INITIAL_INSTALL_STATE, NOW);
    s = afterDismiss(s, NOW);
    s = afterImport(s, later(8));
    s = afterDismiss(s, later(8));
    expect(afterImport(s, later(30)).pending).toBe(false);
    expect(afterImport(s, later(400)).pending).toBe(false);
  });

  it("never once installed", () => {
    const s = afterInstalled(afterImport(INITIAL_INSTALL_STATE, NOW));
    expect(s.pending).toBe(false);
    expect(s.installed).toBe(true);
    expect(afterImport(s, later(30)).pending).toBe(false);
  });

  it("cancel in the browser's own dialog counts as Not now, and is recorded", () => {
    const s = afterDismiss(afterImport(INITIAL_INSTALL_STATE, NOW), NOW, "dismissed");
    expect(s.pending).toBe(false);
    expect(s.outcome).toBe("dismissed");
    expect(afterImport(s, later(2)).pending).toBe(false);
    expect(afterImport(s, later(7)).pending).toBe(true);
  });

  it("accepting is recorded", () => {
    expect(afterInstalled(INITIAL_INSTALL_STATE).outcome).toBe("accepted");
  });
});

describe("parseInstallState", () => {
  it("starts fresh from nothing or from rubbish", () => {
    for (const raw of [null, "", "{", "null", "42", '"x"']) expect(parseInstallState(raw)).toEqual(INITIAL_INSTALL_STATE);
  });

  it("round-trips what it wrote, and drops what it doesn't know", () => {
    const s = afterDismiss(afterImport(INITIAL_INSTALL_STATE, NOW), NOW, "dismissed");
    expect(parseInstallState(JSON.stringify(s))).toEqual(s);
    expect(parseInstallState('{"offers":-3,"installed":"yes","outcome":"maybe"}')).toEqual(INITIAL_INSTALL_STATE);
  });
});

describe("showInstallCard: never beside something that matters more", () => {
  const due = afterImport(INITIAL_INSTALL_STATE, NOW);
  const opts = { state: due, way: "prompt" as const, importDialogOpen: false, backupReminderShown: false };

  it("shows when due and nothing else is up", () => {
    expect(showInstallCard(opts)).toBe(true);
    expect(showInstallCard({ ...opts, way: "ios" })).toBe(true);
  });

  it("waits behind the backup reminder, then shows once it's gone", () => {
    expect(showInstallCard({ ...opts, backupReminderShown: true })).toBe(false);
    expect(showInstallCard({ ...opts, backupReminderShown: false })).toBe(true);
  });

  it("waits behind the import dialog", () => {
    expect(showInstallCard({ ...opts, importDialogOpen: true })).toBe(false);
  });

  it("not on Settings, which has its own Save a backup file; back on the next screen", () => {
    expect(showInstallCard({ ...opts, way: "ios", onSettings: true })).toBe(false);
    expect(showInstallCard({ ...opts, onSettings: true })).toBe(false);
    expect(showInstallCard({ ...opts, way: "ios", onSettings: false })).toBe(true);
  });

  it("not when not due, installed, or with nothing to offer", () => {
    expect(showInstallCard({ ...opts, state: INITIAL_INSTALL_STATE })).toBe(false);
    expect(showInstallCard({ ...opts, state: afterDismiss(due, NOW) })).toBe(false);
    expect(showInstallCard({ ...opts, state: afterInstalled(due) })).toBe(false);
    expect(showInstallCard({ ...opts, way: null })).toBe(false);
  });
});

describe("offerInstallFirst: the welcome screen's iOS link", () => {
  it("iOS, in the app, not yet installed", () => {
    expect(offerInstallFirst({ build: "app", ios: true, standalone: false })).toBe(true);
    expect(offerInstallFirst({ build: "app", ios: true, standalone: true })).toBe(false);
    expect(offerInstallFirst({ build: "app", ios: false, standalone: false })).toBe(false);
    expect(offerInstallFirst({ build: "demo", ios: true, standalone: false })).toBe(false);
    expect(offerInstallFirst({ build: "server", ios: true, standalone: false })).toBe(false);
  });
});

const all = () => Object.values(INSTALL_COPY).join(" ");

describe("the words", () => {
  it("are plain: no jargon", () => {
    const all = Object.values(INSTALL_COPY).join(" ");
    expect(all).not.toMatch(/PWA|progressive|web app|manifest|service worker|IndexedDB|evict/i);
    // The same "7 days" as Settings' "Where is my data?".
    expect(INSTALL_COPY.iosReason).toBe(
      "Safari can clear websites' data after 7 days without a visit. Added to your Home Screen, Ikid keeps it.",
    );
    expect(all).not.toMatch(/few weeks/);
  });

  it("iOS: one line and two buttons; the desktop card says what it installs", () => {
    expect(`${INSTALL_COPY.iosTitle} ${INSTALL_COPY.iosLine}`).toBe(
      "Add Ikid to your Home Screen so Safari can't clear your data",
    );
    expect(INSTALL_COPY.iosShowMe).toBe("Show me how");
    expect(INSTALL_COPY.promptTitle).toBe("Install Ikid as an app");
    // "One tap away… works offline" is gone from iOS.
    expect(all()).not.toMatch(/one tap away/i);
  });

  it("the storage key is this build's own", () => {
    expect(INSTALL_STATE_KEY).toMatch(/installPrompt$/);
    expect(INSTALL_STATE_KEY).not.toBe("installPrompt");
  });
});

// ---- After a backup: never asked to save what was just saved --------------

describe("the iOS card after a backup file is saved", () => {
  // Local times: "today" is the device's own day.
  const local = (d: number, h: number, m = 0, sec = 0) => new Date(2026, 11, d, h, m, sec);
  const today = local(21, 9).toISOString();
  const now = local(21, 12);

  it("no backup yet: asks for one before moving to the Home Screen", () => {
    expect(backupSavedToday({ lastExportAt: null, lastSavedAt: today, newSinceBackup: 15 }, now)).toBe(false);
    expect(iosCardStep(false)).toEqual({ line: INSTALL_COPY.iosMoveData, action: "save" });
    expect(INSTALL_COPY.iosMoveData).toMatch(/Save a backup file here first/);
  });

  it("a backup saved today with nothing since: says so, with one Done button", () => {
    // Recording the backup time is itself a save, a moment later.
    const saved = { lastExportAt: today, lastSavedAt: local(21, 9, 0, 2).toISOString(), newSinceBackup: 0 };
    expect(backupSavedToday(saved, now)).toBe(true);
    expect(iosCardStep(true)).toEqual({
      line: 'You saved a backup today. After adding Ikid, open it from your Home Screen and choose "I have a backup file".',
      action: "done",
    });
  });

  it("anything added or changed since, or a backup from another day: Save again", () => {
    expect(backupSavedToday({ lastExportAt: today, lastSavedAt: today, newSinceBackup: 3 }, now)).toBe(false);
    expect(backupSavedToday({ lastExportAt: today, lastSavedAt: local(21, 10).toISOString(), newSinceBackup: 0 }, now))
      .toBe(false);
    expect(backupSavedToday({ lastExportAt: local(19, 9).toISOString(), lastSavedAt: null, newSinceBackup: 0 }, now))
      .toBe(false);
    expect(backupSavedToday(undefined, now)).toBe(false);
    expect(backupSavedToday({ lastExportAt: "rubbish", lastSavedAt: null, newSinceBackup: 0 }, now)).toBe(false);
  });

  it("the reminder strip answers its own save, and says where the file went", () => {
    expect(stripSavedLine("ikid-backup-2026-12-21.json", true))
      .toBe("Backup file ready: ikid-backup-2026-12-21.json. Check it's in Files → Downloads.");
    expect(stripSavedLine("ikid-backup-2026-12-21.json", false))
      .toBe("Backup file ready: ikid-backup-2026-12-21.json. Check it's in your Downloads.");
  });
});

// ---- The browser side, against a small fake window ------------------------

class FakeInstallEvent extends Event {
  prevented = false;
  prompted = 0;
  constructor(private answer: "accepted" | "dismissed") { super("beforeinstallprompt", { cancelable: true }); }
  preventDefault() { this.prevented = true; super.preventDefault(); }
  prompt() { this.prompted++; return Promise.resolve(); }
  get userChoice() { return Promise.resolve({ outcome: this.answer }); }
}

function fakeBrowser({ userAgent = UA.chromeDesktop, standalone = false, maxTouchPoints = 0, platform = "Linux x86_64" } = {}) {
  const target = new EventTarget();
  const store = new Map<string, string>();
  const win = Object.assign(target, {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
    matchMedia: (q: string) => ({ matches: standalone && q === "(display-mode: standalone)" }),
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("navigator", { userAgent, platform, maxTouchPoints });
  return { win, store };
}

async function freshOffer(build = "app") {
  vi.stubGlobal("__IKID_BUILD__", build);
  vi.resetModules();
  return import("../../../client/src/lib/installOffer.js");
}

describe("installOffer in a browser", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("holds the browser's install dialog back, then offers it after the first import", async () => {
    const { win, store } = fakeBrowser();
    const { captureInstallPrompt, installOffer } = await freshOffer();
    captureInstallPrompt();
    expect(installOffer.way()).toBeNull();

    const e = new FakeInstallEvent("accepted");
    win.dispatchEvent(e);
    expect(e.prevented).toBe(true);
    expect(installOffer.way()).toBe("prompt");
    expect(installOffer.state().pending).toBe(false);

    installOffer.noteImport(NOW);
    expect(installOffer.state().pending).toBe(true);
    expect(store.has(INSTALL_STATE_KEY)).toBe(true);

    await installOffer.install(NOW);
    expect(e.prompted).toBe(1);
    expect(installOffer.state()).toMatchObject({ installed: true, pending: false, outcome: "accepted" });
    expect(installOffer.way()).toBeNull(); // the event is used up
  });

  it("Not now hides it and is remembered", async () => {
    fakeBrowser();
    const { installOffer } = await freshOffer();
    installOffer.noteImport(NOW);
    installOffer.notNow(NOW);
    const { installOffer: reloaded } = await freshOffer();
    expect(reloaded.state()).toMatchObject({ pending: false, offers: 1, dismissedAt: NOW.toISOString() });
  });

  it("appinstalled hides it for good", async () => {
    const { win } = fakeBrowser();
    const { captureInstallPrompt, installOffer } = await freshOffer();
    captureInstallPrompt();
    installOffer.noteImport(NOW);
    win.dispatchEvent(new Event("appinstalled"));
    expect(installOffer.state().installed).toBe(true);
  });

  it("opened from the Home Screen counts as installed", async () => {
    fakeBrowser({ userAgent: UA.iphone, platform: "iPhone", maxTouchPoints: 5, standalone: true });
    const { captureInstallPrompt, installOffer } = await freshOffer();
    captureInstallPrompt();
    expect(installOffer.state().installed).toBe(true);
    expect(installOffer.way()).toBeNull();
  });

  it("iOS in Safari gets the steps, without any browser event", async () => {
    fakeBrowser({ userAgent: UA.ipadDesktop, platform: "MacIntel", maxTouchPoints: 5 });
    const { captureInstallPrompt, installOffer } = await freshOffer();
    captureInstallPrompt();
    expect(installOffer.way()).toBe("ios");
  });

  it("the demo and the server build leave the browser's own offer alone and never come due", async () => {
    for (const build of ["demo", "server"]) {
      const { win, store } = fakeBrowser({ userAgent: UA.iphone, platform: "iPhone", maxTouchPoints: 5 });
      const { captureInstallPrompt, installOffer } = await freshOffer(build);
      captureInstallPrompt();
      const e = new FakeInstallEvent("accepted");
      win.dispatchEvent(e);
      expect(e.prevented).toBe(false);
      installOffer.noteImport(NOW);
      expect(store.size).toBe(0);
      expect(installOffer.way()).toBeNull();
      vi.unstubAllGlobals();
    }
  });
});

// ---- Wiring (source checks: there's no DOM in these tests) ----------------

const ROOT = path.resolve(__dirname, "../../..");
const src = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("wiring", () => {
  it("the prompt is caught before the first render", () => {
    const main = src("client/src/main.tsx");
    expect(main.indexOf("captureInstallPrompt();")).toBeGreaterThan(-1);
    expect(main.indexOf("captureInstallPrompt();")).toBeLessThan(main.indexOf("ReactDOM.createRoot"));
  });

  it("an import that added something makes the card due", () => {
    expect(src("client/src/components/ImportDialog.tsx")).toMatch(/if \(res\.created > 0\) installOffer\.noteImport\(\)/);
  });

  it("the card sits after the backup reminder, in the own-data banner only", () => {
    const banner = src("client/src/components/DemoBanner.tsx");
    const own = banner.slice(banner.indexOf("if (!data.isDemo)"), banner.indexOf("async function startOwn"));
    expect(own.indexOf("<BackupReminder")).toBeGreaterThan(-1);
    expect(own.indexOf("<InstallCard storage={data.browserStorage} />")).toBeGreaterThan(own.indexOf("<BackupReminder"));
    expect(banner).toMatch(/setBackupReminderShown\(shown\)/);
  });

  it("the strip's save shows its confirmation in place, and holds the card until the next screen", () => {
    const banner = src("client/src/components/DemoBanner.tsx");
    const strip = banner.slice(banner.indexOf("function BackupReminder"), banner.indexOf("function StorageWarning"));
    expect(strip).toMatch(/setSavedFile\(\{ name, path: pathname \}\)/);
    expect(strip).toMatch(/const confirming = savedFile != null && savedFile\.path === pathname/);
    // `shown` holds the install card back while the confirmation is up.
    expect(strip).toMatch(/const shown = !importOpen &&\s*\(confirming \|\|/);
    expect(strip).toMatch(/role="status"[^>]*>\s*<span aria-hidden="true">✓ <\/span>\{stripSavedLine\(savedFile\.name, onIos\(\)\)\}/);
  });

  it("the iOS card starts closed, hides on Settings, and Done is recorded like Not now", () => {
    const card = src("client/src/components/InstallCard.tsx");
    expect(card).toMatch(/const \[open, setOpen\] = useState\(false\)/);
    expect(card).toMatch(/\{open && \(/);
    expect(card).toMatch(/aria-expanded=\{open\}/);
    expect(card).toMatch(/onSettings = pathname === "\/settings"/);
    // Done and Not now both go through dismiss(), which records "not now"
    // (and hands focus on: lib/focus.ts).
    expect(card).toMatch(/function dismiss\(button: Element\) \{[\s\S]*?installOffer\.notNow\(\);/);
    expect(card).toMatch(/step\.action === "done"[\s\S]*?dismiss\(e\.currentTarget\)[\s\S]*?Done/);
    // The neutral panel, not the pink-and-red that read as an error.
    expect(card).toMatch(/border-slate-300 bg-white/);
    expect(card).not.toMatch(/bg-brand-50/);
  });

  it("the welcome screen offers install first", () => {
    expect(src("client/src/pages/Start.tsx")).toMatch(/<InstallFirst \/>/);
  });

  it("the card draws its pictures inline, with no style attributes", () => {
    const card = src("client/src/components/InstallCard.tsx");
    expect(card).not.toMatch(/style=|<img|https?:\/\/(?!www\.w3)/);
  });
});
