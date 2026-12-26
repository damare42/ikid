/**
 * Auto-lock (phase3-spec §2): lock when Ikid has been left alone for 5, 15
 * or 60 minutes. Closing the tab or the app needs nothing from here: the
 * means to open the data is only ever in memory, so it goes with the page.
 *
 * Two checks, because one can't be trusted on a phone:
 *
 *  - a timer while the page is open, re-armed for the time left, so a busy
 *    page costs one timer, not one per keystroke;
 *  - the clock, when the page comes back (`visibilitychange`, `pageshow`).
 *    iOS pauses timers in the background, so a phone left for an hour comes
 *    back with the timer still waiting; the clock says it's been an hour,
 *    and it locks before anything is shown.
 *
 * Time away counts as idle time: the person isn't touching a page they
 * can't see. The clock and the timers are parameters, so the rule is tested
 * with fake timers (server/src/tests/lock-screens.test.ts).
 */
import { STORAGE } from "./build";

export const AUTO_LOCK_CHOICES = [5, 15, 60] as const;
export type AutoLockMinutes = (typeof AUTO_LOCK_CHOICES)[number];
export const DEFAULT_AUTO_LOCK_MINUTES: AutoLockMinutes = 15;

/** A preference, not data: kept beside the theme (spec §5 lists what isn't locked). */
const KEY = STORAGE.key("auto-lock");

/** Fired when the setting changes, so the running timer picks it up. */
export const AUTO_LOCK_CHANGED_EVENT = "ikid:auto-lock-changed";

export function parseAutoLockMinutes(raw: unknown): AutoLockMinutes {
  const n = Number(raw);
  return (AUTO_LOCK_CHOICES as readonly number[]).includes(n) ? (n as AutoLockMinutes) : DEFAULT_AUTO_LOCK_MINUTES;
}

export function readAutoLockMinutes(): AutoLockMinutes {
  try {
    return parseAutoLockMinutes(localStorage.getItem(KEY));
  } catch {
    return DEFAULT_AUTO_LOCK_MINUTES;
  }
}

export function saveAutoLockMinutes(minutes: AutoLockMinutes): void {
  try {
    localStorage.setItem(KEY, String(minutes));
  } catch {
    // Storage refused: the choice lasts until reload.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AUTO_LOCK_CHANGED_EVENT));
}

export interface AutoLockClock {
  now(): number;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realClock: AutoLockClock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface AutoLock {
  /** Someone used the page: start the idle time again. */
  activity(): void;
  /**
   * The page is visible again (or back from the back/forward cache): lock
   * now if it's been away too long, whatever the paused timer thinks.
   */
  returned(): void;
  stop(): void;
}

/**
 * Calls `onLock` once the page has been idle for `minutes`, then stops.
 * `onLock` may report that it didn't lock (a change not yet saved: Lock
 * now never drops one); the timer then tries again a little later.
 */
export function startAutoLock(
  minutes: number,
  onLock: () => Promise<boolean> | boolean,
  clock: AutoLockClock = realClock,
): AutoLock {
  const limit = minutes * 60_000;
  let last = clock.now();
  let timer: unknown = null;
  let stopped = false;
  let locking = false;

  const arm = (ms: number) => {
    if (timer != null) clock.clearTimeout(timer);
    timer = stopped ? null : clock.setTimeout(check, Math.max(0, ms));
  };

  async function lock() {
    if (locking || stopped) return;
    locking = true;
    if (timer != null) clock.clearTimeout(timer);
    timer = null;
    let locked = false;
    try {
      locked = await onLock();
    } catch {
      locked = false;
    }
    locking = false;
    if (locked) stopped = true;
    else arm(RETRY_MS);
  }

  function check() {
    timer = null;
    const idle = clock.now() - last;
    if (idle >= limit) void lock();
    else arm(limit - idle);
  }

  arm(limit);
  return {
    activity() {
      if (stopped) return;
      // A page that comes back after too long locks, however it's touched
      // first: the tap that wakes it isn't a reason to stay open.
      if (clock.now() - last >= limit) {
        void lock();
        return;
      }
      last = clock.now();
    },
    returned() {
      if (stopped) return;
      check();
    },
    stop() {
      stopped = true;
      if (timer != null) clock.clearTimeout(timer);
      timer = null;
    },
  };
}

/** How soon to try again when locking was refused. */
const RETRY_MS = 5_000;
