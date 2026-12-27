/**
 * App lock's screens (phase3-spec §7 item 4): the gate in App.tsx, Lock now
 * in every tab, auto-lock, nothing of the data left in memory once locked,
 * and the §4 wording.
 *
 * The screens are React, and this suite has no browser; what decides
 * anything is pure and tested here (lib/appGate.ts, lib/autoLock.ts,
 * lib/lockCopy.ts), the store is driven for real, and the components are
 * held to the rules by reading their source.
 *
 * "Two tabs" are two copies of the in-browser store (`vi.resetModules`),
 * sharing one saved record and talking over BroadcastChannel, as two tabs do.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { slow } from "./timeouts.js";
import { appGate } from "../../../client/src/lib/appGate.js";
import {
  AUTO_LOCK_CHOICES, DEFAULT_AUTO_LOCK_MINUTES, parseAutoLockMinutes, startAutoLock, type AutoLockClock,
} from "../../../client/src/lib/autoLock.js";
import * as copy from "../../../client/src/lib/lockCopy.js";
import { LOCKED_EVENT } from "../../../client/src/lib/appEvents.js";
import { STORAGE } from "../../../client/src/lib/build.js";
import { isDarkTheme } from "../../../client/src/lib/theme.js";

type Demo = typeof import("../../../client/src/demo/index.js");
type Core = typeof import("../services/lockCore.js");
type Persist = typeof import("../../../client/src/demo/persist.js");

const PHRASE = "our kitchen table";
const client = (p: string) => readFileSync(path.resolve(__dirname, "../../../client", p), "utf8");

/** A fresh copy of the in-browser store — a tab — with fast PBKDF2. */
async function newTab(): Promise<{ demo: Demo; core: Core; persist: Persist }> {
  vi.resetModules();
  const demo = await import("../../../client/src/demo/index.js");
  const core = await import("../services/lockCore.js");
  const persist = await import("../../../client/src/demo/persist.js");
  core.setIterationsForTests(2_000);
  return { demo, core, persist };
}

/** Own data with one goal, with App lock turned on through the real steps. */
async function ownDataLocked(demo: Demo, backend: object): Promise<void> {
  demo.setPersistBackend(backend as never);
  await demo.startEmpty();
  await demo.handle("POST", "/api/goals", { name: "MY REAL GOAL", targetAmount: 100 });
  await demo.flush();
  const prep = await demo.prepareLock(PHRASE);
  if (!prep.ok) throw new Error(prep.reason);
  const out = await demo.confirmLock(prep.recoveryCode.slice(-4));
  if (!out.ok) throw new Error(out.reason);
}

const status = async (demo: Demo) =>
  ((await demo.handle("GET", "/api/demo/status", undefined)) as { browserStorage: { lock: "off" | "locked" | "unlocked"; firstRun: boolean } }).browserStorage;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the gate in App.tsx", () => {
  it("shows the lock screen while locked, whatever else is said, and never the welcome screen", () => {
    expect(appGate({ isDemo: true, checked: true, storage: { lock: "locked", firstRun: false } })).toBe("lock");
    // The store never says both; if anything did, locked wins.
    expect(appGate({ isDemo: true, checked: true, storage: { lock: "locked", firstRun: true } })).toBe("lock");
    expect(appGate({ isDemo: true, checked: true, storage: { lock: "off", firstRun: true } })).toBe("start");
    expect(appGate({ isDemo: true, checked: true, storage: { lock: "unlocked", firstRun: false } })).toBe("app");
    expect(appGate({ isDemo: true, checked: false, storage: null })).toBe("wait");
    expect(appGate({ isDemo: false, checked: true, storage: null })).toBe("app");
  });

  it("after a locked backup restored with its recovery code, a new phrase comes before the app — never instead of the lock screen", () => {
    const unlocked = { lock: "unlocked", firstRun: false } as const;
    expect(appGate({ isDemo: true, checked: true, storage: unlocked, choosingPhrase: true })).toBe("newPhrase");
    expect(appGate({ isDemo: true, checked: true, storage: unlocked, choosingPhrase: false })).toBe("app");
    // Locked meanwhile (Lock now in another tab): the lock screen, not a phrase form.
    expect(appGate({ isDemo: true, checked: true, storage: { lock: "locked", firstRun: false }, choosingPhrase: true })).toBe("lock");
    // Not unlocked (yet): nothing to choose a phrase for.
    expect(appGate({ isDemo: true, checked: true, storage: { lock: "off", firstRun: true }, choosingPhrase: true })).toBe("start");
    // While every screen is being put back on the restored data.
    expect(appGate({ isDemo: true, checked: false, storage: unlocked, choosingPhrase: true })).toBe("wait");
  });

  it("a restore reopens the app in this tab: screens taken down and put back, the code kept for the new phrase only", () => {
    const app = client("src/App.tsx");
    expect(app).toMatch(/window\.addEventListener\(RESTORED_EVENT, onRestored\)/);
    expect(app).toMatch(/checked: checked && storageChecked && !reopening/);
    expect(app).toMatch(/choosingPhrase: phraseCode != null/);
    expect(app).toMatch(/if \(gate === "newPhrase"\)[\s\S]*?<LockScreen\s+key="newPhrase"[\s\S]*?choosePhraseWith=\{phraseCode\}/);
    // Locking forgets the code.
    expect(app).toMatch(/const onLocked = \(\) => \{\s*setPhraseCode\(null\);/);
    const lock = client("src/components/LockScreen.tsx");
    expect(lock).toMatch(/useState<View>\(choosePhraseWith \? "newPhrase" : "phrase"\)/);
    expect(lock).toMatch(/useState\(choosePhraseWith \?\? ""\)/);
  });

  it("a reloaded locked page reports locked, never a first run, so the gate opens on the lock screen", async () => {
    const { demo, persist } = await newTab();
    const backend = persist.memoryBackend();
    await ownDataLocked(demo, backend);
    demo.setPersistBackend(backend); // reload
    const s = await status(demo);
    expect(s).toMatchObject({ lock: "locked", firstRun: false });
    expect(appGate({ isDemo: true, checked: true, storage: s })).toBe("lock");
    // Even with the store set to ask on a first visit, a locked record is never one.
    demo.setAskOnFirstVisit(true);
    demo.setPersistBackend(backend);
    expect(appGate({ isDemo: true, checked: true, storage: await status(demo) })).toBe("lock");
  }, slow(30_000));

  it("App.tsx returns the lock screen before any route, so /start and the app's screens never render", () => {
    const app = client("src/App.tsx");
    const lockBranch = app.indexOf('if (gate === "lock")');
    expect(lockBranch).toBeGreaterThan(0);
    expect(app.indexOf("<LockScreen", lockBranch)).toBeGreaterThan(lockBranch);
    // Before the router (and with it /start, the Shell and every page) is built.
    expect(lockBranch).toBeLessThan(app.indexOf("<HashRouter>"));
    expect(app).toMatch(/const firstRun = gate === "start"/);
    // A lock anywhere (Lock now, auto-lock, another tab, a 423) re-gates at once.
    expect(app).toMatch(/addEventListener\(LOCKED_EVENT/);
  });
});

describe("nothing of the data is left in memory once locked", () => {
  it("Lock now empties the store, refuses every read, and tells the screens to go", async () => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    let lockedEvents = 0;
    target.addEventListener(LOCKED_EVENT, () => lockedEvents++);

    const { demo, persist } = await newTab();
    await ownDataLocked(demo, persist.memoryBackend());
    expect(((await demo.handle("GET", "/api/goals", undefined)) as unknown[]).length).toBe(1);

    expect(await demo.lockNow()).toEqual({ ok: true });
    expect(lockedEvents).toBe(1);
    expect(demo.lockState()).toBe("locked");
    const e = await demo.handle("GET", "/api/goals", undefined).then(() => null, (x: unknown) => x);
    expect((e as { status: number }).status).toBe(423);
    const s = demo.persistStatus();
    expect(s.newSinceBackup).toBe(0);
    expect(s.lastSavedAt).toBeNull();
  }, slow(30_000));

  it("a 423 from any request drops every screen too (api.ts), and each screen's fetched data goes with it", () => {
    const api = client("src/lib/api.ts");
    expect(api).toMatch(/e\.status === 423\) announceLocked\(\)/);
    // There is no shared query cache: every screen's data is its own state
    // (hooks/useFetch.ts), so unmounting the Shell drops all of it.
    expect(client("src/hooks/useFetch.ts")).not.toMatch(/^(let|const) \w+ = new Map/m);
    expect(client("package.json")).not.toMatch(/react-query/);
  });
});

describe("Lock now in one tab locks the others", () => {
  it("tab A's Lock now locks tab B, and the message carries nothing but that", async () => {
    const shared = (await newTab()).persist.memoryBackend();
    const a = await newTab();
    await ownDataLocked(a.demo, shared);
    const b = await newTab();
    b.demo.setPersistBackend(shared as never);
    expect(await b.demo.unlock({ phrase: PHRASE })).toEqual({ ok: true });
    expect(b.demo.lockState()).toBe("unlocked");

    const heard: unknown[] = [];
    const listener = new BroadcastChannel(STORAGE.channel);
    listener.onmessage = (ev) => heard.push(ev.data);
    try {
      expect(await a.demo.lockNow()).toEqual({ ok: true });
      await vi.waitFor(() => expect(b.demo.lockState()).toBe("locked"), { timeout: 5_000 });
      await vi.waitFor(() => expect(heard.some((m) => (m as { type?: string }).type === "lock")).toBe(true));
      const lock = heard.find((m) => (m as { type?: string }).type === "lock") as Record<string, unknown>;
      expect(Object.keys(lock).sort()).toEqual(["from", "type"]);
      expect(JSON.stringify(heard)).not.toContain(PHRASE);
      // B locked because it was told to; it doesn't tell anyone again.
      expect(heard.filter((m) => (m as { type?: string }).type === "lock")).toHaveLength(1);
    } finally {
      listener.close();
    }
  }, slow(30_000));

  it("auto-lock locks only its own tab", async () => {
    const shared = (await newTab()).persist.memoryBackend();
    const a = await newTab();
    await ownDataLocked(a.demo, shared);
    const b = await newTab();
    b.demo.setPersistBackend(shared as never);
    expect(await b.demo.unlock({ phrase: PHRASE })).toEqual({ ok: true });

    expect(await a.demo.lockNow({ thisTabOnly: true })).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(b.demo.lockState()).toBe("unlocked");
  }, slow(30_000));

  it("a tab told to lock saves its own last change first", async () => {
    const shared = (await newTab()).persist.memoryBackend();
    const a = await newTab();
    await ownDataLocked(a.demo, shared);
    const b = await newTab();
    b.demo.setPersistBackend(shared as never);
    expect(await b.demo.unlock({ phrase: PHRASE })).toEqual({ ok: true });
    await b.demo.handle("POST", "/api/goals", { name: "MADE IN B", targetAmount: 5 });

    await a.demo.lockNow();
    await vi.waitFor(() => expect(b.demo.lockState()).toBe("locked"), { timeout: 5_000 });
    const c = await newTab();
    c.demo.setPersistBackend(shared as never);
    expect(await c.demo.unlock({ phrase: PHRASE })).toEqual({ ok: true });
    const names = ((await c.demo.handle("GET", "/api/goals", undefined)) as { name: string }[]).map((g) => g.name);
    expect(names).toContain("MADE IN B");
  }, slow(30_000));
});

describe("auto-lock", () => {
  const MIN = 60_000;
  let locks: number;
  const clock = (): AutoLockClock => ({
    now: () => Date.now(),
    setTimeout: (run, ms) => setTimeout(run, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:00:00Z"));
    locks = 0;
  });

  it("is 5, 15 or 60 minutes, 15 unless chosen", () => {
    expect([...AUTO_LOCK_CHOICES]).toEqual([5, 15, 60]);
    expect(DEFAULT_AUTO_LOCK_MINUTES).toBe(15);
    expect(parseAutoLockMinutes(null)).toBe(15);
    expect(parseAutoLockMinutes("60")).toBe(60);
    expect(parseAutoLockMinutes("7")).toBe(15);
  });

  it("locks after 15 minutes with nothing touched, and not before", async () => {
    startAutoLock(15, () => { locks++; return true; }, clock());
    await vi.advanceTimersByTimeAsync(15 * MIN - 1_000);
    expect(locks).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(locks).toBe(1);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(locks).toBe(1);
  });

  it("use keeps it open: the 15 minutes start again from the last touch", async () => {
    const auto = startAutoLock(15, () => { locks++; return true; }, clock());
    await vi.advanceTimersByTimeAsync(10 * MIN);
    auto.activity();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(locks).toBe(0);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(locks).toBe(1);
  });

  it("locks on returning after 20 minutes away, even though the timer never ran (iOS)", async () => {
    const auto = startAutoLock(15, () => { locks++; return true; }, clock());
    await vi.advanceTimersByTimeAsync(2 * MIN);
    // In the background: the clock moves, the timers don't.
    vi.setSystemTime(Date.now() + 20 * MIN);
    expect(locks).toBe(0);
    auto.returned();
    await vi.advanceTimersByTimeAsync(0);
    expect(locks).toBe(1);
  });

  it("the tap that wakes a page left too long doesn't keep it open", async () => {
    const auto = startAutoLock(15, () => { locks++; return true; }, clock());
    vi.setSystemTime(Date.now() + 20 * MIN);
    auto.activity();
    await vi.advanceTimersByTimeAsync(0);
    expect(locks).toBe(1);
  });

  it("back after 5 minutes: stays open", async () => {
    const auto = startAutoLock(15, () => { locks++; return true; }, clock());
    vi.setSystemTime(Date.now() + 5 * MIN);
    auto.returned();
    await vi.advanceTimersByTimeAsync(0);
    expect(locks).toBe(0);
  });

  it("a lock refused for an unsaved change is tried again, never forced", async () => {
    let answer = false;
    startAutoLock(5, () => { locks++; return answer; }, clock());
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(locks).toBe(1);
    answer = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(locks).toBe(2);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(locks).toBe(2);
    // And the hook asks this tab only, never forcing.
    const hook = client("src/hooks/useAutoLock.ts");
    expect(hook).toMatch(/lockNow\(\{ thisTabOnly: true \}\)/);
    expect(hook).not.toMatch(/force/);
    expect(hook).toMatch(/"visibilitychange"/);
    expect(hook).toMatch(/"pageshow"/);
  });
});

describe("the words (spec §4)", () => {
  const strings = Object.entries(copy).flatMap(([name, v]) => {
    if (typeof v === "string") return [[name, v] as const];
    return [];
  });

  it("uses the spec's exact words", () => {
    expect(copy.lockStatusLine(false, 15)).toBe("Off. Anyone who opens Ikid in this browser can see your data.");
    expect(copy.lockStatusLine(true, 15)).toBe("On. Locks after 15 minutes away.");
    expect(copy.EXPLAIN_TITLE).toBe("Lock Ikid on this device");
    expect(copy.EXPLAIN_BODY).toBe(
      "You'll type an unlock phrase to open Ikid. Your data and backup files are scrambled so nobody can read them " +
      "without it. We never see your phrase, so we can't reset it. If you forget it, your recovery code is the only way back in.",
    );
    expect(copy.CHOOSE_TITLE).toBe("Choose an unlock phrase");
    expect(copy.CHOOSE_HINT).toBe("A short sentence only you would think of is easiest to remember.");
    expect(copy.PHRASE_MIN).toBe("At least 8 characters.");
    expect(copy.PHRASE_MISMATCH).toBe("The two don't match.");
    expect(copy.CODE_TITLE).toBe("Save your recovery code");
    expect(copy.CODE_BODY).toBe(
      "If you forget your unlock phrase, this code opens Ikid and your locked backups. Write it on paper or keep it " +
      "in a password manager, not in the same folder as your backups.",
    );
    expect(copy.CONFIRM_LABEL).toBe("Type the last 4 characters of your code");
    expect(copy.CONFIRM_SAVED).toBe("I've saved it somewhere other than this device");
    expect(copy.CONFIRM_BUTTON).toBe("Turn on App lock");
    expect(copy.CONFIRM_WRONG).toBe("That's not the end of your code. Check the copy you saved.");
    expect(copy.DONE_TITLE).toBe("App lock is on.");
    expect(copy.DONE_BODY).toBe(
      "Backups you saved before turning on App lock aren't locked. Anyone can open them. Save a locked backup now, " +
      "then delete the old ones (their names don't end in \"-locked\").",
    );
    expect(copy.lockedBackupSavedLine("ikid-backup-2026-12-27-locked.json")).toBe(
      "Locked backup saved: ikid-backup-2026-12-27-locked.json. Now delete the older backup files in your Downloads.",
    );
    expect(copy.CODE_LOSE_BOTH).toBe(
      "If you lose both your phrase and this code, nobody can open your data or your locked backups — not even the " +
      "people who make Ikid. That's what keeps it private.",
    );
    expect(copy.FORGOT_BODY).toBe(
      "Your recovery code is on the paper you printed or in ikid-recovery-code.txt. No code? A backup file brings back what was in it.",
    );
    expect(copy.RESTORED_LOCKED_TAIL).toBe("App lock is on, with the same unlock phrase as this backup.");
    expect(copy.restoredLockedLine("Restored 15 transactions from ikid-backup-2026-12-22-locked.json.")).toBe(
      "Restored 15 transactions from ikid-backup-2026-12-22-locked.json. App lock is on, with the same unlock phrase as this backup.",
    );
    expect(copy.NEW_PHRASE_SAVED).toBe(
      "New unlock phrase saved. Your recovery code hasn't changed. Locked backups you saved before open with your old phrase or this code.",
    );
    expect(copy.CODE_VIEW_TITLE).toBe("Use your recovery code");
    expect(copy.CODE_HINT).toBe("Dashes, spaces and capitals don't matter.");
    expect(copy.codeSavedLine(true)).toBe(
      "Saved in the Files app, in Downloads. Write it on paper or put it in your password manager, then delete the file.",
    );
    expect(copy.CONFIRM_TITLE).toBe("Check your recovery code");
    expect(copy.NEW_PHRASE_LABEL).toBe("New unlock phrase");
    expect(copy.START_OVER_BUTTON_HINT).toBe("Type erase above to turn this on.");
    expect(copy.LOCKED_TITLE).toBe("Ikid is locked");
    expect(copy.PHRASE_LABEL).toBe("Unlock phrase");
    expect(copy.UNLOCK).toBe("Unlock");
    expect(copy.FORGOT_LINK).toBe("Forgot it?");
    expect(copy.LOCKED_FOOTER).toBe("Your data stays on this device.");
    expect(copy.WRONG_PHRASE).toBe("That phrase didn't unlock Ikid. Check caps lock and try again.");
    expect(copy.AUTO_LOCK_LABEL).toBe("Lock when I've been away for");
    expect(copy.LOCK_NOW).toBe("Lock now");
  });

  it("never says password, login, account, vault, encrypt, key or passphrase", () => {
    expect(strings.length).toBeGreaterThan(40);
    for (const [name, text] of strings) {
      if (name === "FORBIDDEN_WORDS") continue;
      expect([name, copy.forbiddenWordIn(text)]).toEqual([name, null]);
    }
    for (const fn of [
      copy.lockStatusLine(true, 5), copy.codeSavedLine(true), copy.codeSavedLine(false), copy.codeFileText("X"),
      copy.lockedBackupSavedLine("x.json"), copy.codeMadeOnLine(new Date()),
    ]) {
      expect(copy.forbiddenWordIn(fn)).toBeNull();
    }
    // The check itself catches them.
    expect(copy.forbiddenWordIn("Enter your password")).toBe("password");
    expect(copy.forbiddenWordIn("your encryption key")).toBe("encrypt");
  });

  it("the screens take their words from lockCopy, with none of the forbidden ones typed in", () => {
    for (const file of [
      "src/components/LockScreen.tsx", "src/components/AppLockCard.tsx", "src/components/LockFields.tsx",
      "src/components/LockedBackupDialog.tsx",
    ]) {
      const src = client(file);
      // Text between tags, and quoted props people read.
      const texts = [...src.matchAll(/>\s*([^<>{}\n]*[A-Za-z][^<>{}\n]*)\s*</g)].map((m) => m[1]);
      const labels = [...src.matchAll(/(?:label|title|aria-label|placeholder)="([^"]+)"/g)].map((m) => m[1]);
      for (const t of [...texts, ...labels]) expect([file, t, copy.forbiddenWordIn(t)]).toEqual([file, t, null]);
    }
  });
});

describe("what App lock doesn't do (spec §5), and the Done screen's warning", () => {
  const lines = copy.notCoveredLines("www.moneychecked.com");

  it("lists every gap the spec names, in plain words", () => {
    expect(copy.NOT_COVERED_TITLE).toBe("What App lock doesn't do");
    const all = lines.join("\n");
    // Each of §5's "Not protected" items, and §5.6's leftover pieces.
    for (const gap of [
      /on the screen while Ikid is unlocked/, // what's on screen
      /Whoever runs www\.moneychecked\.com could change Ikid's code/, // whoever serves the site
      /malware/, /browser extensions/,
      /Bank statement files .* Downloads/,
      /Backups you saved before turning it on aren't locked/,
      /pieces of your data from before the lock/, // fragments the browser keeps
      /theme and whether you've installed Ikid aren't locked/, // localStorage, no money data
      /tell that you use Ikid, and roughly how much data you have/,
    ]) expect(all).toMatch(gap);
    expect(lines).toHaveLength(8);
    // The things to do something about first; whoever serves the site fourth.
    expect(lines.slice(0, 3)).toEqual([copy.NOT_COVERED_SCREEN, copy.NOT_COVERED_STATEMENTS, copy.NOT_COVERED_OLD_BACKUPS]);
    expect(lines[3]).toBe(copy.notCoveredSiteLine("www.moneychecked.com"));
    for (const line of [...lines, copy.notCoveredSiteLine("")]) expect([line, copy.forbiddenWordIn(line)]).toEqual([line, null]);
    expect(copy.notCoveredSiteLine("")).toMatch(/^Whoever runs the site Ikid comes from/);
  });

  it("Settings shows the list on the card and before turning on; the Done screen warns about old backups", () => {
    const card = client("src/components/AppLockCard.tsx");
    expect(card).toMatch(/notCoveredLines\(host\)/);
    expect(card).toMatch(/window\.location\.host/);
    // In the explainer step, and on the card itself.
    expect(card.match(/<NotCovered \/>/g)).toHaveLength(2);
    const done = card.slice(card.indexOf("// Done:"), card.indexOf("/** Asks for the phrase"));
    expect(done).toContain("{DONE_TITLE}");
    expect(done).toContain("{DONE_BODY}");
    expect(done).toContain("SAVE_LOCKED_BACKUP");
    expect(done).toContain("{lockedBackupSavedLine(backupSaved)}");
    expect(copy.SAVE_LOCKED_BACKUP).toBe("Save a locked backup");
  });
});

describe("dark mode before any screen (the lock screen comes before the shell)", () => {
  it("dark, light, or the device's choice", () => {
    expect(isDarkTheme("dark", false)).toBe(true);
    expect(isDarkTheme("light", true)).toBe(false);
    expect(isDarkTheme("system", true)).toBe(true);
    expect(isDarkTheme("system", false)).toBe(false);
    expect(isDarkTheme(null, true)).toBe(true);
  });

  it("main.tsx applies the kept theme before the first render; the shell uses the same", () => {
    const main = client("src/main.tsx");
    const applied = main.indexOf("applyTheme(storedTheme());");
    expect(applied).toBeGreaterThan(0);
    expect(applied).toBeLessThan(main.indexOf("ReactDOM.createRoot"));
    const app = client("src/App.tsx");
    expect(app).not.toMatch(/function applyTheme/);
    expect(app).toMatch(/useState<string>\(storedTheme\)/);
  });
});

describe("the message after a restore", () => {
  it("goes after 8 seconds or on moving to another screen, and its timer isn't restarted by every render", () => {
    const app = client("src/App.tsx");
    expect(app).toMatch(/const dismissFlash = useCallback\(\(\) => setFlash\(null\), \[\]\);/);
    expect(app).toMatch(/<Toast message=\{flash\} onDismiss=\{dismissFlash\} ms=\{8000\} \/>/);
    expect(app).toMatch(/if \(location\.pathname !== flashPath\.current\) setFlash\(null\);/);
  });
});

describe("keyboard, screen reader and the page's rules", () => {
  const lock = client("src/components/LockScreen.tsx");
  const fields = client("src/components/LockFields.tsx");
  const card = client("src/components/AppLockCard.tsx");

  it("the lock screen puts focus in the phrase field, and its fields are labelled with errors announced", () => {
    expect(lock).toMatch(/field\.current\?\.focus/);
    expect(lock).toMatch(/autoComplete="current-password"/);
    expect(fields).toMatch(/<label htmlFor=\{id\}/);
    expect(fields).toMatch(/role="alert"/);
    expect(fields).toMatch(/aria-describedby=\{described\}/);
    expect(fields).toMatch(/aria-invalid/);
    // Choosing a phrase lets a password manager save it.
    expect(card).toMatch(/autoComplete="new-password"/);
  });

  it("every button is tap-sized, and nothing sets an inline style", () => {
    for (const src of [lock, fields, card]) {
      const buttons = [...src.matchAll(/<button[\s\S]*?>/g)].map((m) => m[0]);
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) expect(b).toMatch(/tap-size|\{linkCls\}|\$\{linkCls\}/);
      if (src.includes("{linkCls}")) expect(src).toMatch(/const linkCls =\s*"tap-size /);
      expect(src).not.toMatch(/style=/);
    }
  });

  it("the Keep it safe step offers the lock in one quiet line with a link to the card, only while it's off, and keeps it after saving", () => {
    const keep = client("src/components/KeepItSafe.tsx");
    expect(keep).toMatch(/if \(storage\.lock !== "off"\) return null;/);
    expect(keep).toMatch(/\{KEEP_IT_SAFE_LOCK_LINE\}\{" "\}\s*<Link\s+to=\{LOCK_CARD_PATH\}/);
    expect(keep).toContain("{KEEP_IT_SAFE_LOCK_LINK}");
    // Once in the offer, and again beside "✓ Saved".
    expect(keep.match(/<LockOffer storage=\{storage\} onLeave=\{onLeave\} \/>/g)).toHaveLength(2);
    expect(client("src/components/ImportDialog.tsx")).toMatch(/<KeepItSafe [^\n]*onLeave=\{onClose\} \/>/);
    expect(copy.KEEP_IT_SAFE_LOCK_LINE).toBe("Sharing this device?");
    expect(copy.KEEP_IT_SAFE_LOCK_LINK).toBe("Turn on App lock");
    expect(copy.LOCK_CARD_PATH).toBe("/settings#app-lock");
    // The card has the id, and the link brings it into view.
    const settings = client("src/pages/Settings.tsx");
    expect(settings).toMatch(/<Card title=\{LOCK_TITLE\} id=\{LOCK_CARD_ID\}/);
    expect(settings).toMatch(/hash !== `#\$\{LOCK_CARD_ID\}`/);
    expect(settings).toMatch(/scrollIntoView/);
  });

  it("Settings is named in the header on a wider screen, not only behind the menu", () => {
    const app = client("src/App.tsx");
    expect(app).toMatch(/<NavLink\s+to="\/settings"\s+className="[^"]*hidden[^"]*md:inline-flex[^"]*"[\s\S]*?<span aria-hidden="true">⚙️<\/span> Settings/);
  });

  it("a wrong phrase or code leaves focus in the field: fields go read-only while busy, never disabled", () => {
    // A disabled input drops focus to the page, and focus() on it does nothing.
    expect(fields).toMatch(/readOnly=\{disabled\}/);
    expect(fields).not.toMatch(/\sdisabled=\{disabled\}/);
    expect(lock).toMatch(/setError\(wrong\);\s*field\.current\?\.focus/);
    const dialog = client("src/components/LockedBackupDialog.tsx");
    expect(dialog).toMatch(/setError\(problem\);\s*field\.current\?\.focus/);
    // The erase field too.
    expect(lock).toMatch(/id="start-over-erase"[\s\S]*?readOnly=\{busy\}/);
  });

  it("cancelling the locked-backup dialog puts focus back on what opened it", () => {
    const start = client("src/pages/Start.tsx");
    expect(start).toMatch(/ref=\{o\.key === "backup" \? backupButton : undefined\}/);
    expect(start).toMatch(/onCancel=\{\(\) => \{ setLockedFile\(null\); setDialogClosed\(\(n\) => n \+ 1\); \}\}/);
    expect(start).toMatch(/if \(dialogClosed\) backupButton\.current\?\.focus/);
    expect(lock).toMatch(/onCancel=\{\(\) => \{ setAsking\(null\); setDialogClosed\(\(n\) => n \+ 1\); \}\}/);
    expect(lock).toMatch(/if \(dialogClosed\) fileInput\.current\?\.focus/);
  });

  it("in Settings, cancelling it (Cancel or Escape) puts focus back on the picker it came from, replace or merge", () => {
    const settings = client("src/pages/Settings.tsx");
    // Both restore cards: the browser build's and the installed app's.
    for (const fn of ["function BrowserBackup", "function PortableData"]) {
      const start = settings.indexOf(fn);
      const body = settings.slice(start, settings.indexOf("\nfunction ", start + 1));
      expect(body).toMatch(/<input ref=\{replaceInput\} type="file"[^\n]*className="sr-only"[^\n]*pick\("replace"\)/);
      expect(body).toMatch(/<input ref=\{mergeInput\} type="file"[^\n]*className="sr-only"[^\n]*pick\("merge"\)/);
      // The Modal's Escape and its Cancel button both call onCancel.
      expect(body).toMatch(/onCancel=\{\(\) => \{ setAsking\(null\); setDialogClosed\(\{ mode: asking\.mode \}\); \}\}/);
      expect(body).toMatch(/if \(dialogClosed\) \(dialogClosed\.mode === "replace" \? replaceInput : mergeInput\)\.current\?\.focus/);
      // A display:none input can't take focus.
      expect(body).not.toMatch(/type="file"[^\n]*className="hidden"/);
    }
    expect(client("src/components/LockedBackupDialog.tsx")).toMatch(/<Modal title=\{LOCKED_FILE_TITLE\} onClose=\{onCancel\}/);
  });

  it("the lock screen: logo on the left, no footer under Erase, 24 px links with a mouse, and why Erase is off", () => {
    expect(lock).toMatch(/<IkidLogo height=\{36\} className="self-start" \/>/);
    expect(lock).toMatch(/\{view !== "startOver" && <footer[^>]*>\{LOCKED_FOOTER\}<\/footer>\}/);
    expect(lock).toMatch(/const linkCls =\s*"tap-size inline-flex min-h-\[24px\] items-center py-1 /);
    expect(lock).toMatch(/\{!confirmed && <p id="start-over-hint"[^>]*>\{START_OVER_BUTTON_HINT\}<\/p>\}/);
    expect(lock).toMatch(/aria-describedby=\{confirmed \? undefined : "start-over-hint"\}/);
    expect(lock).toContain("<p className=\"text-sm text-slate-700 dark:text-slate-300\">{FORGOT_BODY}</p>");
    expect(lock).toMatch(/code: CODE_VIEW_TITLE,/);
  });

  it("the recovery code: never a dash at the start of a line, the end that's typed back stands out, and the printout says how to use it", () => {
    expect(copy.codeGroups("ABCD-EFGH-JKMN-PQRS-TVWX-YZ01")).toEqual(["ABCD", "EFGH", "JKMN", "PQRS", "TVWX", "YZ01"]);
    expect(card).not.toMatch(/break-all/);
    expect(card).toMatch(/codeGroups\(code\)\.map/);
    expect(card).toMatch(/whitespace-nowrap \$\{i === all\.length - 1 \? "font-extrabold" : ""\}/);
    expect(card).toMatch(/<wbr \/>/);
    const text = copy.codeFileText("ABCD-EFGH", new Date(2026, 11, 27));
    expect(text.split("\n").slice(0, 2)).toEqual(["Ikid recovery code", "Made on December 27, 2026."]);
    expect(text).toContain("ABCD-EFGH");
    expect(text).toContain("To use it: open Ikid, choose Forgot it?, then Use my recovery code.");
    // The printout carries the same.
    expect(card).toMatch(/print-only[^>]*>\{CODE_FILE_TITLE\}/);
    expect(card).toMatch(/print-only[^>]*>\{codeMadeOnLine\(madeAt\)\}/);
    expect(card).toMatch(/print-only[^>]*>\{CODE_HOW_TO_USE\}/);
    // Said before the lock is on: losing both means nobody can open it.
    const codeStep = card.slice(card.indexOf('step === "code" && code'), card.indexOf('step === "confirm"'));
    expect(codeStep).toContain("{CODE_LOSE_BOTH}");
    const confirmStep = card.slice(card.indexOf('step === "confirm"'), card.indexOf("// Done:"));
    expect(confirmStep).toContain("<StepHeading>{CONFIRM_TITLE}</StepHeading>");
    const change = card.slice(card.indexOf("function ChangePhrase"), card.indexOf("function TurnOff"));
    expect(change).toMatch(/<PhraseField label=\{NEW_PHRASE_LABEL\}/);
  });

  it("Lock now is in the menu while App lock is on", () => {
    const app = client("src/App.tsx");
    expect(app).toMatch(/\{lockOn && \(\s*<button[^>]*onClick=\{\(\) => \{ setOpen\(false\); void lockEverywhere\(\); \}\}/);
  });
});
