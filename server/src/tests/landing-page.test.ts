/**
 * The landing page (site/index.html) on a phone: the hero keeps its side
 * padding, and the header's "Use Ikid" stays light on red (`.nav a` used to
 * win over `.btn-primary` and draw it dark, 3.0:1).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const html = readFileSync(path.resolve(__dirname, "../../../site/index.html"), "utf8");
const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));

describe("landing page", () => {
  it("the hero keeps the page's side padding", () => {
    expect(css).toMatch(/\.hero\{padding:72px 24px 56px;/);
    expect(css).not.toMatch(/\.hero\{padding:\d+px 0 /);
  });

  it("the header's primary button keeps the button's text colour, light and dark", () => {
    const navRule = css.indexOf(".nav a{");
    const fix = css.indexOf(".nav a.btn-primary,.nav a.btn-primary:hover{color:#fff}");
    expect(fix).toBeGreaterThan(navRule);
    expect(css).toMatch(/prefers-color-scheme: dark\)\{ \.btn-primary,\.nav a\.btn-primary,\.nav a\.btn-primary:hover\{color:#201e1d\} \}/);
  });

  it("the way to the installed Ikid says it's the advanced route", () => {
    expect(html).toContain("Install it yourself (advanced)");
    expect(html).not.toContain("Install it on your computer");
    // No desktop installer is published yet, so the button can't promise one.
    expect(html).not.toContain("Install the desktop version");
  });

  it("a card can shrink, so the install commands scroll inside it on a phone", () => {
    // A grid item won't go below its content's width without this, and the
    // clone command's <pre> pushed the page 74px wider than a 390px phone.
    expect(css).toMatch(/\.card\{[^}]*min-width:0/);
  });

  it("doesn't tell people to sign up where nothing asks them to", () => {
    // A local install and the browser app open straight away; only Docker asks.
    expect(html).not.toMatch(/<li[^>]*>Sign up/);
    expect(html).toContain("Node.js 20.19+");
  });
});
