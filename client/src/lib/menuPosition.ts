/**
 * Where a row-action menu should open.
 *
 * Pulled out of the component because it is the part that can be quietly wrong.
 * A menu that renders off the bottom of the window, or half off the right edge,
 * still "works" — the click handlers fire, nothing errors, and the last rows of
 * a long table simply have no visible menu. That is a bug you only find by
 * scrolling to the end of a page and looking, which is exactly the check that
 * doesn't happen. Arithmetic in a file with no imports can be tested instead.
 *
 * Coordinates are viewport coordinates, for a `position: fixed` element. Fixed
 * rather than absolute because the transactions table sits inside
 * `overflow-x-auto`, and CSS promotes the *other* axis to `auto` as soon as one
 * is not `visible` — so an absolutely-positioned menu is clipped by the scroll
 * container on precisely the rows where it opens downward.
 */

export interface Rect { top: number; bottom: number; right: number }
export interface Viewport { width: number; height: number }

/** Keeps the menu off the exact edge of the window. */
export const MENU_MARGIN = 8;
/** Height of one item, and the menu's own vertical padding. */
export const MENU_ITEM_HEIGHT = 40;
export const MENU_PADDING = 16;
/** Gap between the trigger and the menu below it. */
export const MENU_GAP = 4;

export function menuHeight(itemCount: number): number {
  return itemCount * MENU_ITEM_HEIGHT + MENU_PADDING;
}

export interface MenuPosition {
  /** Viewport y for the menu's top edge. */
  top: number;
  /** Viewport inset from the right, since the menu is right-aligned to its trigger. */
  right: number;
  /** True when it opened upward because there wasn't room below. */
  flipped: boolean;
}

/**
 * Whether the trigger is still on screen.
 *
 * An open menu follows its trigger while the page scrolls, which is nicer than
 * closing — but only while there is something to follow. Once the row has
 * scrolled past, the menu would sit pinned to the top or bottom edge next to an
 * unrelated row, which is worse than having closed.
 *
 * Partially visible counts as visible: a trigger half-hidden under the sticky
 * header is still the row you were working on.
 */
export function isTriggerVisible(trigger: Rect, viewport: Viewport): boolean {
  return trigger.bottom > 0 && trigger.top < viewport.height;
}

export function menuPosition(trigger: Rect, viewport: Viewport, itemCount: number): MenuPosition {
  const height = menuHeight(itemCount);
  const roomBelow = viewport.height - trigger.bottom;
  // `height + MENU_GAP`, not `height`. The gap is part of what has to fit: with
  // a bare `roomBelow < height` a trigger with exactly enough room below stays
  // unflipped, and the 4px gap then pushes the last 4px of the menu past the
  // bottom of the window. Found by a test sweeping every trigger position
  // rather than spot-checking a few, which is the only way this boundary shows
  // up — it is off by the size of a gap, at one specific offset.
  const flipped = roomBelow < height + MENU_GAP;

  // Flipped, the menu ends just above the trigger. Clamped at the margin so a
  // menu taller than the space above it is merely cropped at the top rather
  // than positioned off-screen entirely — the items nearest the trigger, which
  // are the ones being aimed at, stay visible.
  const top = flipped
    ? Math.max(MENU_MARGIN, trigger.top - height)
    : trigger.bottom + MENU_GAP;

  return {
    top,
    right: Math.max(MENU_MARGIN, viewport.width - trigger.right),
    flipped,
  };
}
