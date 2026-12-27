import { useEffect, useState } from "react";
import { AUTO_LOCK_CHANGED_EVENT, readAutoLockMinutes, startAutoLock } from "../lib/autoLock";
import { lockApi } from "../lib/appLock";

/** What counts as using the page. Passive: none of them is ever held up. */
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;

/**
 * While `active` (App lock on and unlocked), lock this tab after the chosen
 * idle time — by the timer while the page is open, and by the clock when it
 * comes back from the background or the back/forward cache (see
 * lib/autoLock.ts). Locks this tab only, and never drops a change: Lock now
 * saves it first, and if it can't, the timer tries again.
 */
export function useAutoLock(active: boolean): void {
  const [minutes, setMinutes] = useState(readAutoLockMinutes);

  useEffect(() => {
    const changed = () => setMinutes(readAutoLockMinutes());
    window.addEventListener(AUTO_LOCK_CHANGED_EVENT, changed);
    return () => window.removeEventListener(AUTO_LOCK_CHANGED_EVENT, changed);
  }, []);

  useEffect(() => {
    if (!active) return;
    const auto = startAutoLock(minutes, async () => {
      const out = await (await lockApi()).lockNow({ thisTabOnly: true });
      return out.ok || out.reason !== "unsaved";
    });
    const onActivity = () => auto.activity();
    const onVisible = () => {
      if (document.visibilityState === "visible") auto.returned();
    };
    const onShow = () => auto.returned();
    for (const type of ACTIVITY) window.addEventListener(type, onActivity, { passive: true, capture: true });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      auto.stop();
      for (const type of ACTIVITY) window.removeEventListener(type, onActivity, { capture: true });
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [active, minutes]);
}
