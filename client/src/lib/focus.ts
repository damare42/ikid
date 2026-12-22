/**
 * Where keyboard focus goes when the thing holding it goes away.
 *
 * A button that removes itself (the install card's Not now, the backup
 * strip's Save) used to drop focus to `<body>`: a screen reader went quiet
 * and the next Tab started again from the top of the page. Now focus moves
 * to the page's main heading, but only when the button that went away had
 * focus and nothing else has taken it since — a click with the mouse while
 * typing somewhere else never pulls focus away.
 *
 * DOM only, no React; the document and the scheduler are parameters so the
 * rules can be tested without a browser.
 */

/** The parts of `document` these helpers read. */
export type FocusDoc = {
  activeElement: Element | null;
  body: Element | null;
  documentElement: Element | null;
  querySelector(selector: string): Element | null;
};

type Focusable = Element & {
  tabIndex?: number;
  focus?: (options?: { preventScroll?: boolean }) => void;
  hasAttribute?: (name: string) => boolean;
  setAttribute?: (name: string, value: string) => void;
};

/** True when nothing useful has focus: `<body>`, nothing, a removed or a disabled element. */
export function focusLost(doc: FocusDoc = document): boolean {
  const active = doc.activeElement as (Element & { disabled?: boolean }) | null;
  if (!active || active === doc.body || active === doc.documentElement) return true;
  if (!active.isConnected) return true;
  return active.disabled === true;
}

/**
 * Focuses the page's main heading (`main h1`, else the first `h1`) without
 * scrolling. A heading isn't focusable, so it gets `tabindex="-1"`: reachable
 * from script, never a Tab stop. Returns the heading, or null if there's none.
 */
export function focusMainHeading(doc: FocusDoc = document): Element | null {
  const h1 = (doc.querySelector("main h1") ?? doc.querySelector("h1")) as Focusable | null;
  if (!h1 || typeof h1.focus !== "function") return null;
  if (h1.hasAttribute && !h1.hasAttribute("tabindex")) h1.setAttribute?.("tabindex", "-1");
  h1.focus({ preventScroll: true });
  return h1;
}

/** Runs after React has drawn the change: the next frame, then the next task. */
function afterRender(fn: () => void): void {
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => setTimeout(fn, 0));
  } else {
    setTimeout(fn, 0);
  }
}

/**
 * Call when a button is pressed that may remove itself; call what it returns
 * once the action has finished (straight away, or after an `await`). If the
 * button had focus, has gone from the page, and focus is now nowhere, the
 * main heading gets it.
 */
export function watchFocus(
  trigger: Element | null,
  { doc = document as FocusDoc, schedule = afterRender }: {
    doc?: FocusDoc; schedule?: (fn: () => void) => void;
  } = {},
): () => void {
  const active = doc.activeElement;
  const hadFocus = trigger != null && active != null && (active === trigger || trigger.contains(active));
  return () => {
    if (!hadFocus || !trigger) return;
    schedule(() => {
      if (trigger.isConnected) return;
      if (!focusLost(doc)) return;
      focusMainHeading(doc);
    });
  };
}
