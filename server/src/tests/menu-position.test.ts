/**
 * Where a row-action menu opens.
 *
 * The transactions table replaced per-row Edit and Delete buttons with a single
 * "⋯" menu. The failure mode of a menu is quiet: if it renders below the fold
 * or past the right edge, every handler still fires and nothing throws — there
 * is simply nothing on screen. You would only notice by scrolling to the last
 * row of a long table and clicking, which is the check nobody runs.
 *
 * So the geometry is a pure function and these are its cases.
 */
import { describe, expect, it } from "vitest";
import {
  MENU_MARGIN, isTriggerVisible, menuHeight, menuPosition,
} from "../../../client/src/lib/menuPosition.js";

/** A trigger 32px tall, `fromBottom` pixels above the bottom of the viewport. */
const laptop = { width: 1440, height: 900 };
const trigger = (fromBottom: number, right = 1400) => ({
  bottom: laptop.height - fromBottom,
  top: laptop.height - fromBottom - 32,
  right,
});

describe("opening downward", () => {
  it("sits just under the trigger when there is room", () => {
    const t = trigger(600);
    const p = menuPosition(t, laptop, 2);
    expect(p.flipped).toBe(false);
    expect(p.top).toBeGreaterThan(t.bottom);
    expect(p.top - t.bottom).toBeLessThan(10);
  });

  it("stays inside the window", () => {
    const p = menuPosition(trigger(600), laptop, 2);
    expect(p.top + menuHeight(2)).toBeLessThanOrEqual(laptop.height);
  });
});

describe("flipping upward", () => {
  it("opens above the trigger for a row near the bottom", () => {
    // The case that matters: the last row of a full page of transactions.
    const t = trigger(20);
    const p = menuPosition(t, laptop, 2);
    expect(p.flipped).toBe(true);
    expect(p.top).toBeLessThan(t.top);
    expect(p.top + menuHeight(2)).toBeLessThanOrEqual(t.top + 1);
  });

  it("never lets the menu run off the bottom", () => {
    // Every plausible trigger position, both menu sizes. A loop rather than a
    // few spot checks, because the boundary is exactly where this goes wrong.
    for (let fromBottom = 0; fromBottom <= 400; fromBottom += 4) {
      for (const items of [2, 3, 4]) {
        const p = menuPosition(trigger(fromBottom), laptop, items);
        expect(p.top + menuHeight(items)).toBeLessThanOrEqual(laptop.height);
        expect(p.top).toBeGreaterThanOrEqual(MENU_MARGIN);
      }
    }
  });

  it("crops at the top rather than going off-screen when space is tight", () => {
    // A short viewport with no room either side. Better to lose the top of the
    // menu than to position it where none of it can be reached — the items
    // nearest the trigger are the ones being aimed at.
    const tiny = { width: 375, height: 200 };
    const p = menuPosition({ top: 150, bottom: 182, right: 360 }, tiny, 4);
    expect(p.top).toBe(MENU_MARGIN);
  });
});

describe("horizontal placement", () => {
  it("right-aligns to the trigger", () => {
    const p = menuPosition(trigger(600, 1400), laptop, 2);
    expect(p.right).toBe(laptop.width - 1400);
  });

  it("keeps a margin when the trigger is hard against the edge", () => {
    // A phone, where the actions column ends at the screen edge.
    const phone = { width: 375, height: 812 };
    const p = menuPosition({ top: 300, bottom: 332, right: 375 }, phone, 2);
    expect(p.right).toBe(MENU_MARGIN);
  });

  it("never returns a negative inset", () => {
    // A right edge past the viewport (a horizontally scrolled table) would
    // otherwise compute a negative inset and push the menu off-screen.
    const p = menuPosition({ top: 300, bottom: 332, right: 1600 }, laptop, 2);
    expect(p.right).toBeGreaterThanOrEqual(MENU_MARGIN);
  });
});

describe("height", () => {
  it("grows with the number of actions", () => {
    expect(menuHeight(3)).toBeGreaterThan(menuHeight(2));
  });

  it("is what the flip decision is actually based on", () => {
    // A four-item menu needs to flip further from the bottom than a two-item
    // one. If the height were hardcoded, one of these would be wrong.
    const twoFits = menuPosition(trigger(110), laptop, 2);
    const fourDoesNot = menuPosition(trigger(110), laptop, 4);
    expect(twoFits.flipped).toBe(false);
    expect(fourDoesNot.flipped).toBe(true);
  });
});

describe("following the trigger while the page scrolls", () => {
  // The menu used to close on any scroll. It now moves with its row, which is
  // only right while the row is still on screen — pinned beside an unrelated
  // row it would be worse than closed.
  const vp = { width: 1440, height: 900 };

  it("stays open for a trigger anywhere in view", () => {
    expect(isTriggerVisible({ top: 0, bottom: 32, right: 100 }, vp)).toBe(true);
    expect(isTriggerVisible({ top: 868, bottom: 900, right: 100 }, vp)).toBe(true);
  });

  it("counts a partly hidden trigger as visible", () => {
    // Half under the sticky header, or half off the bottom. Still the row you
    // were working on.
    expect(isTriggerVisible({ top: -16, bottom: 16, right: 100 }, vp)).toBe(true);
    expect(isTriggerVisible({ top: 890, bottom: 922, right: 100 }, vp)).toBe(true);
  });

  it("closes once the trigger has scrolled away entirely", () => {
    expect(isTriggerVisible({ top: -64, bottom: -32, right: 100 }, vp)).toBe(false);
    expect(isTriggerVisible({ top: 940, bottom: 972, right: 100 }, vp)).toBe(false);
  });
});
