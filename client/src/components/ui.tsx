import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useChartColors } from "../lib/chartColors";
import { createPortal } from "react-dom";
import { isTriggerVisible, menuPosition } from "../lib/menuPosition";

export function Card({ title, action, children, className = "" }: {
  title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <div className={`card ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between">
          {title && <h3 className="font-heading text-[15px] font-bold tracking-tight text-slate-800 dark:text-slate-100">{title}</h3>}
          {action}
        </div>
      )}
      {children}
    </div>
  );
}

/**
 * A card that starts folded, with a one-line summary of what's inside.
 *
 * Measured across the app, the pages people bounce off are the ones that put
 * every control on screen at once: Retirement asked for seventeen numbers over
 * 2,130px — 2.6 phone screens — before showing a single result, and Settings
 * renders 266 controls in one page. Both are *dense*, not complicated; the
 * information is fine, it just all arrives at once.
 *
 * The summary line is what makes folding honest rather than hiding. A section
 * you can't see and can't tell the contents of is worse than a long page; a
 * section that says "Retire at 45 · $48,000/yr · 5% real" tells you whether you
 * need to open it.
 */
export function FoldingCard({
  title, summary, children, defaultOpen = false, className = "",
}: {
  title: ReactNode;
  /** What the section currently says, so it can stay shut. */
  summary?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`card ${className}`}>
      <button
        className="flex w-full items-center justify-between gap-3 text-left"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="min-w-0">
          <span className="block font-heading text-[15px] font-bold tracking-tight text-slate-800 dark:text-slate-100">
            {title}
          </span>
          {!open && summary && (
            <span className="mt-0.5 block truncate text-xs text-slate-500 dark:text-slate-400">{summary}</span>
          )}
        </span>
        <span
          className={`shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          ▾
        </span>
      </button>
      {open && <div className="mt-3">{children}</div>}
    </div>
  );
}

export function StatCard({ label, value, sub, tone = "default" }: {
  label: string; value: string; sub?: string; tone?: "default" | "good" | "bad";
}) {
  const toneCls =
    tone === "good" ? "text-emerald-600 dark:text-emerald-400"
    : tone === "bad" ? "text-brand-600 dark:text-brand-400"
    : "text-slate-900 dark:text-slate-100";
  return (
    // h-full so a card stretches to its row when the parent is a flex strip
    // (the dashboard's single-row layout); harmless in a plain grid.
    <div className="card h-full min-w-0 !p-2.5">
      {/* One line, always. Reserving two lines for every label (so the wrapping
          ones lined up) made every card taller than its contents needed and
          pushed the charts below off the fold. Tight tracking at 10px fits
          "Budget Status" on one line even in the seven-across layout, so the
          cards align because nothing wraps — not because space was padded. */}
      <div
        className="truncate text-[11px] font-semibold uppercase leading-[14px] tracking-[0.07em] text-slate-500 dark:text-slate-400"
        title={label}
      >
        {label}
      </div>
      {/* Fluid and nowrap. A value like "+$1,057.95" was being clipped at a
          fixed text-3xl; shrinking is the right failure, since a slightly
          smaller number is readable and half a number is not.
          The floor is 1.25rem rather than 1.125: the cards sit two-across on a
          phone now instead of five-in-a-scroller, so there is room for the
          number to be a headline again rather than a compromise. */}
      <div
        className={`whitespace-nowrap font-heading font-extrabold leading-[1.15] tracking-tight tabular-nums ${toneCls}`}
        style={{ fontSize: "clamp(1.25rem, 1.4vw + 0.35rem, 1.625rem)" }}
      >
        {value}
      </div>
      {sub && <div className="truncate text-[10px] leading-[14px] text-slate-500 dark:text-slate-400">{sub}</div>}
    </div>
  );
}

export function ProgressBar({ pct, color }: { pct: number; color?: string }) {
  const c = useChartColors();
  const clamped = Math.min(100, Math.max(0, pct));
  // Under budget is the ordinary case and gets the neutral series colour, not
  // green. Green in this app means money came in; a budget bar sitting at 40%
  // is not income, and spending green next to income green trains the reader
  // to read green as "good" — which is exactly what made the charts lie.
  // Amber still means "getting close" and crimson means "spent past the plan",
  // which is money out beyond what you allowed for.
  const barColor = color ?? (pct > 100 ? c.out : pct > 85 ? "#9a6a10" : c.series[0]);
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
      <div className="h-full rounded-full transition-all" style={{ width: `${clamped}%`, backgroundColor: barColor }} />
    </div>
  );
}

/**
 * A category chip: a coloured dot and a readable label.
 *
 * The label used to be painted in the category's own colour, which is a colour
 * the *user* picks. Measured on the live dashboard that produced a wall of
 * WCAG failures — Transportation at 2.15:1, Groceries 2.28, Utilities 2.77,
 * Dining 2.80 — because the shipped defaults are stock Tailwind hues and stock
 * Tailwind hues are not text colours. The app rebuilt its own ramps for exactly
 * this reason and then handed the category defaults a way around it.
 *
 * No amount of curating the defaults fixes it, either: the colour is
 * user-editable, so any rule that depends on it being legible is a rule the
 * user can break with a colour picker.
 *
 * So the dot carries the colour and the label carries the meaning. The dot is a
 * graphical object needing 3:1, and it sits on a 13%-tint of itself, which any
 * hue clears comfortably. The label inherits normal body text.
 *
 * Default is the warm neutral from the app's ramp, not Tailwind's stock cool
 * slate — the two are visibly different next to everything else on the page.
 */
export function Badge({ children, color = "#767272" }: { children: ReactNode; color?: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-chrome px-2 py-0.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
      style={{ backgroundColor: color + "22" }}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      {children}
    </span>
  );
}

export function Modal({ title, onClose, children, wide = false }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12" onClick={onClose}>
      <div
        className={`card w-full ${wide ? "max-w-5xl" : "max-w-lg"} shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="btn-ghost !px-2" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex justify-center p-8">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" />
    </div>
  );
}

export function EmptyState({ icon, title, hint }: { icon: string; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 p-10 text-center">
      <div className="text-4xl">{icon}</div>
      <div className="font-medium">{title}</div>
      {hint && <div className="max-w-sm text-sm text-slate-500 dark:text-slate-400">{hint}</div>}
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  // Modernist error device: 2px accent left rule on a tinted panel, square.
  return (
    <div role="alert" className="border-l-2 border-brand-600 bg-brand-50 py-3 pl-6 pr-3 text-sm text-brand-800 dark:bg-brand-900/20 dark:text-brand-200">
      {message}
    </div>
  );
}

/**
 * A short-lived bar at the bottom of the screen with one action on it.
 *
 * Built for undo after a delete, which is the only irreversible thing the app
 * does. The constraints that shaped it:
 *
 * - **It does not steal focus.** `role="status"` rather than `alert`: a screen
 *   reader hears it at the next pause instead of being interrupted, and the
 *   keyboard stays wherever the person left it.
 * - **It waits longer than feels necessary.** Ten seconds, not three. The
 *   moment you realise you deleted the wrong row is the moment after you look
 *   at the list again, and a toast that has already gone is the same as no
 *   toast. The cost of it lingering is a strip of screen.
 * - **The timer stops on hover or focus.** Reaching for Undo shouldn't be a
 *   race, and on a slow pointer or a phone it otherwise is.
 * - **It sits above the mobile navigation**, which is fixed to the bottom of
 *   the viewport on small screens and would otherwise cover the one button
 *   this exists for.
 */
export function UndoToast({ message, actionLabel = "Undo", onAction, onDismiss, ms = 10_000 }: {
  message: string;
  actionLabel?: string;
  onAction: () => void;
  onDismiss: () => void;
  ms?: number;
}) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const t = setTimeout(onDismiss, ms);
    return () => clearTimeout(t);
  }, [paused, ms, onDismiss]);

  return (
    <div
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="fixed inset-x-3 bottom-20 z-50 mx-auto flex max-w-md items-center gap-3 rounded-surface bg-slate-900 px-4 py-3 text-sm text-white shadow-lg sm:bottom-6 dark:bg-slate-800"
    >
      <span className="flex-1">{message}</span>
      <button
        className="shrink-0 rounded-chrome px-2 py-1 font-semibold text-brand-200 underline-offset-2 hover:underline"
        onClick={onAction}
      >
        {actionLabel}
      </button>
      <button aria-label="Dismiss" className="shrink-0 text-slate-400 hover:text-white" onClick={onDismiss}>
        ✕
      </button>
    </div>
  );
}

/**
 * A trigger that opens a small menu of actions for one row.
 *
 * Replaces side-by-side Edit and Delete buttons. Two buttons per row is
 * twenty-five pairs on a page of transactions, which is a lot of visual weight
 * for things you do occasionally — and it puts a destructive action
 * permanently one mis-aimed tap from a routine one.
 *
 * **The menu is portalled to `document.body`.** The first version rendered it
 * as a sibling of the trigger, and it opened about two table rows too low —
 * intermittently, which made it look like a measurement bug. It wasn't. The
 * table lives inside `.card`, and `.card` runs `animation: rise` on mount,
 * which animates `transform`. A transformed element becomes the containing
 * block for `position: fixed` descendants, so for the 0.35s that animation
 * runs, a "fixed" menu positioned from `getBoundingClientRect()` — viewport
 * coordinates — is resolved against the *card* instead, landing offset by the
 * card's distance from the top of the window. Roughly the header plus the page
 * padding. Roughly two rows.
 *
 * Re-renders restart that animation, so it happened after every refresh, not
 * just on first load. Portalling out of the card removes the whole class of
 * problem: nothing between the menu and `<body>` can establish a containing
 * block, clip it, or trap it in a stacking context. It is also what every
 * mature menu component does, for exactly these reasons.
 *
 * Fixed positioning is still what keeps it out of the table's `overflow-x-auto`
 * wrapper — CSS promotes the other axis to `auto` too, so an absolutely
 * positioned menu would be clipped on the last rows.
 *
 * On scroll the menu follows its trigger rather than closing, and closes only
 * once the trigger leaves the viewport. Escape closes and returns focus;
 * outside clicks close; the first item takes focus on open, with
 * `preventScroll` so opening a menu can never scroll the page under it.
 */
export interface RowAction {
  label: string;
  onSelect: () => void;
  /** Renders in the destructive colour and sits after a divider. */
  destructive?: boolean;
}

export function RowMenu({ label, actions }: { label: string; actions: RowAction[] }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!isTriggerVisible(r, { width: innerWidth, height: innerHeight })) {
      setOpen(false);
      return;
    }
    setAt(menuPosition(r, { width: innerWidth, height: innerHeight }, actions.length));
  }, [actions.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    // Capture, so scrolling the table's own container counts too.
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    // preventScroll: without it, focusing an item can scroll an ancestor, and
    // a menu that stays put while the page moves under it is the same bug this
    // component already had once.
    menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, close, place]);

  function toggle() {
    if (open) return close();
    place();
    setOpen(true);
  }

  const menu = open && at ? (
    <div
      ref={menuRef}
      role="menu"
      style={{ top: at.top, right: at.right }}
      className="fixed z-50 min-w-36 rounded-surface border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
    >
      {actions.map((a, i) => (
        <div key={a.label}>
          {a.destructive && i > 0 && (
            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => { setOpen(false); a.onSelect(); }}
            className={`block w-full px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800 ${
              a.destructive ? "text-rose-600 dark:text-rose-400" : ""
            }`}
          >
            {a.label}
          </button>
        </div>
      ))}
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        // A caret, not a bare "⋯". The ellipsis is a conventional overflow
        // affordance but says nothing about *how* it opens; the caret is the
        // thing people already read as "a list drops down from here".
        className="inline-flex h-8 items-center gap-0.5 rounded-chrome px-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
      >
        <span aria-hidden="true" className="text-base leading-none">⋯</span>
        <span aria-hidden="true" className={`text-[10px] leading-none transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
      </button>
      {menu && createPortal(menu, document.body)}
    </>
  );
}
