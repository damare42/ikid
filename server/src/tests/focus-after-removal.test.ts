/**
 * The two items the Phase 2 design check left open
 * (docs/reviews/2026-12-no-install-app/design-ux-phase2.md, m4 and m6):
 *
 * - m4: focus fell to <body> after picking a file and after the install
 *   card's and backup strip's buttons took themselves away. It now goes to
 *   the import review's summary, or the page's main heading — and never
 *   moves when the button that went away didn't have it.
 * - m6: the update notice floated over the dashboard totals on a phone. It
 *   is now a strip in the page's flow there.
 *
 * lib/focus.ts is tested with a fake document; the wiring is checked in the
 * source (there's no DOM in these tests; the behaviour was checked with
 * Playwright at iPhone 13).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { focusLost, focusMainHeading, watchFocus, type FocusDoc } from "../../../client/src/lib/focus.js";

type FakeEl = Element & {
  name: string; isConnected: boolean; disabled?: boolean; attrs: Record<string, string>;
  focused: { preventScroll?: boolean }[]; children: FakeEl[];
};

function el(name: string, children: FakeEl[] = []): FakeEl {
  const e = {
    name, isConnected: true, attrs: {} as Record<string, string>, focused: [] as { preventScroll?: boolean }[],
    children,
    contains(other: unknown): boolean {
      return other === e || children.some((c) => c.contains(other as Element));
    },
    hasAttribute(n: string) { return n in e.attrs; },
    setAttribute(n: string, v: string) { e.attrs[n] = v; },
    focus(options?: { preventScroll?: boolean }) { e.focused.push(options ?? {}); doc.activeElement = e as unknown as Element; },
  };
  return e as unknown as FakeEl;
}

let doc: FocusDoc & { headings: Record<string, FakeEl | null> };
function fakeDoc(headings: Record<string, FakeEl | null> = {}) {
  const body = el("body");
  doc = {
    activeElement: body, body, documentElement: el("html"), headings,
    querySelector: (s: string) => headings[s] ?? null,
  };
  return doc;
}
/** Runs the deferred check straight away. */
const now = (fn: () => void) => fn();

describe("focusLost", () => {
  it("is true on <body>, nothing, a removed or a disabled element", () => {
    const d = fakeDoc();
    expect(focusLost(d)).toBe(true);
    d.activeElement = null;
    expect(focusLost(d)).toBe(true);
    const gone = el("button");
    gone.isConnected = false;
    d.activeElement = gone;
    expect(focusLost(d)).toBe(true);
    const off = el("button");
    off.disabled = true;
    d.activeElement = off;
    expect(focusLost(d)).toBe(true);
  });

  it("is false on a control that's still there", () => {
    const d = fakeDoc();
    d.activeElement = el("input");
    expect(focusLost(d)).toBe(false);
  });
});

describe("focusMainHeading", () => {
  it("prefers the h1 inside <main>, makes it focusable from script, and doesn't scroll", () => {
    const main = el("main h1");
    const d = fakeDoc({ "main h1": main, h1: el("other h1") });
    expect(focusMainHeading(d)).toBe(main);
    expect(main.attrs.tabindex).toBe("-1");
    expect(main.focused).toEqual([{ preventScroll: true }]);
    expect(d.activeElement).toBe(main);
  });

  it("falls back to any h1, and leaves a tabindex it already has", () => {
    const h1 = el("h1");
    h1.attrs.tabindex = "0";
    const d = fakeDoc({ h1 });
    expect(focusMainHeading(d)).toBe(h1);
    expect(h1.attrs.tabindex).toBe("0");
  });

  it("does nothing on a page without a heading", () => {
    expect(focusMainHeading(fakeDoc())).toBeNull();
  });
});

describe("watchFocus: a button that takes itself away", () => {
  it("hands focus to the heading when it had focus and has gone", () => {
    const h1 = el("h1");
    const d = fakeDoc({ "main h1": h1 });
    const button = el("button");
    d.activeElement = button;
    const settle = watchFocus(button, { doc: d, schedule: now });
    button.isConnected = false;
    d.activeElement = d.body;
    settle();
    expect(d.activeElement).toBe(h1);
  });

  it("waits for the scheduled moment (after React has drawn the change)", () => {
    const h1 = el("h1");
    const d = fakeDoc({ "main h1": h1 });
    const button = el("button");
    d.activeElement = button;
    let later: (() => void) | null = null;
    const settle = watchFocus(button, { doc: d, schedule: (fn) => { later = fn; } });
    settle();
    expect(h1.focused).toHaveLength(0);
    button.isConnected = false;
    d.activeElement = d.body;
    later!();
    expect(d.activeElement).toBe(h1);
  });

  it("never moves focus when the button didn't have it", () => {
    const h1 = el("h1");
    const d = fakeDoc({ "main h1": h1 });
    const button = el("button");
    // Focus was on <body> (a tap in Safari doesn't focus a button).
    const settle = watchFocus(button, { doc: d, schedule: now });
    button.isConnected = false;
    settle();
    expect(h1.focused).toHaveLength(0);
    // Or on a field elsewhere, clicked away from with the mouse.
    const field = el("input");
    d.activeElement = field;
    const settle2 = watchFocus(el("button"), { doc: d, schedule: now });
    settle2();
    expect(d.activeElement).toBe(field);
  });

  it("leaves focus alone when the button is still there (Install answered No, a save that failed)", () => {
    const h1 = el("h1");
    const d = fakeDoc({ "main h1": h1 });
    const button = el("button");
    d.activeElement = button;
    watchFocus(button, { doc: d, schedule: now })();
    expect(d.activeElement).toBe(button);
    expect(h1.focused).toHaveLength(0);
  });

  it("leaves focus alone when something else has taken it since", () => {
    const h1 = el("h1");
    const d = fakeDoc({ "main h1": h1 });
    const button = el("button");
    d.activeElement = button;
    const settle = watchFocus(button, { doc: d, schedule: now });
    button.isConnected = false;
    const dialogButton = el("button");
    d.activeElement = dialogButton;
    settle();
    expect(d.activeElement).toBe(dialogButton);
  });

  it("counts focus inside the trigger as the trigger's", () => {
    const h1 = el("h1");
    const d = fakeDoc({ "main h1": h1 });
    const inner = el("span");
    const card = el("section", [inner]);
    d.activeElement = inner;
    const settle = watchFocus(card, { doc: d, schedule: now });
    card.isConnected = false;
    d.activeElement = d.body;
    settle();
    expect(d.activeElement).toBe(h1);
  });
});

const ROOT = path.resolve(__dirname, "../../..");
const src = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("where focus goes (source checks)", () => {
  it("the import review's summary takes focus once per file, without scrolling", () => {
    const s = src("client/src/components/ImportDialog.tsx");
    expect(s).toMatch(/<div ref=\{summaryRef\} tabIndex=\{-1\} className="text-sm" role="status">/);
    expect(s).toMatch(/focusedPreview\.current === preview\) return;/);
    expect(s).toMatch(/summaryRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  });

  it("the install card's Install, Not now and Done hand focus on", () => {
    const s = src("client/src/components/InstallCard.tsx");
    expect(s).toMatch(/import \{ watchFocus \} from "\.\.\/lib\/focus"/);
    expect(s).not.toMatch(/onClick=\{\(\) => installOffer\.notNow\(\)\}/);
    expect(s.match(/onClick=\{\(e\) => dismiss\(e\.currentTarget\)\}/g)).toHaveLength(2);
    expect(s).toMatch(/onClick=\{\(e\) => void install\(e\.currentTarget\)\}/);
    expect(s.match(/const settle = watchFocus\(button\)/g)).toHaveLength(2);
  });

  it("the backup strip's Save and Not now hand focus on", () => {
    const s = src("client/src/components/DemoBanner.tsx");
    expect(s).toMatch(/onClick=\{\(e\) => void save\(e\.currentTarget\)\}/);
    expect(s).toMatch(/onClick=\{\(e\) => notNow\(e\.currentTarget\)\}/);
    expect(s.match(/const settle = watchFocus\(button\)/g)).toHaveLength(2);
  });

  it("the welcome screen's error takes focus if a failed choice left it nowhere", () => {
    const s = src("client/src/pages/Start.tsx");
    expect(s).toMatch(/if \(error && focusLost\(\)\) errorRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
    expect(s).toMatch(/ref=\{errorRef\}\s+tabIndex=\{-1\}\s+role="alert"/);
  });
});

describe("the update notice on a phone (m6)", () => {
  const s = src("client/src/components/UpdateNotice.tsx");
  const classes = (name: string) => s.match(new RegExp(`const ${name} =\\s*"([^"]+)"`))?.[1].split(/\s+/) ?? [];

  it("is in the page's flow below sm, so it can't sit on the totals", () => {
    const phone = classes("PHONE_STRIP");
    expect(phone.length).toBeGreaterThan(0);
    expect(phone).not.toContain("fixed");
    expect(phone).not.toContain("absolute");
    expect(phone).not.toContain("sticky");
    // Nothing unprefixed positions it out of the flow anywhere in the file.
    expect(s).not.toMatch(/["\s`]fixed\s/);
    expect(s).not.toMatch(/["\s`]bottom-\d/);
  });

  it("floats at the bottom from sm up, as before", () => {
    const wide = classes("WIDE_FLOAT");
    expect(wide).toEqual(expect.arrayContaining(["sm:fixed", "sm:bottom-6", "sm:max-w-md", "sm:shadow-lg"]));
    expect(wide.every((c) => c.startsWith("sm:"))).toBe(true);
    expect(s).toMatch(/className=\{`\$\{PHONE_STRIP\} \$\{WIDE_FLOAT\}/);
  });

  it("Later hands focus on when it takes the notice away", () => {
    expect(s).toMatch(/const done = watchFocus\(e\.currentTarget\);\s*update\.later\(\);\s*done\(\);/);
  });

  it("keeps its words, its role and its tap-sized buttons", () => {
    expect(s).toContain("A new version of Ikid is ready. Your data stays as it is.");
    expect(s).toMatch(/role="status"/);
    expect(s.match(/className="btn-[a-z]+ tap-size"/g)?.length).toBe(3);
    expect(s).not.toMatch(/style=/);
  });
});
