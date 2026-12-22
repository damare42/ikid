#!/usr/bin/env node
/**
 * Checks the built demo before it can be deployed.
 *
 * This exists because of a specific failure: the demo build ran from the repo
 * root, Tailwind resolved its config and content globs against the working
 * directory, found nothing, and emitted a stylesheet with no utility classes.
 * The build succeeded. The bundle was valid. The deployed app was a column of
 * unstyled text — and nothing in the pipeline noticed, because "it compiled"
 * and "it looks right" are different questions.
 *
 * So these assertions are about the output a visitor actually receives.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkShell } from "./lib/shell-checks.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "site", "demo");
const assets = path.join(dir, "assets");

// The same file vite.config.ts reads for the demo's `base`. Read rather than
// repeated, so this check can't quietly go on asserting the old path after a
// move to a custom domain — which is precisely when it is most needed.
const siteConfig = JSON.parse(fs.readFileSync(path.join(root, "site.config.json"), "utf8"));
const demoAssetPath = `${siteConfig.base}demo/assets/`;

const problems = [];
const ok = [];

function fail(msg) { problems.push(msg); }
function pass(msg) { ok.push(msg); }

// --- the build produced something at all ---
if (!fs.existsSync(path.join(dir, "index.html"))) {
  fail("site/demo/index.html is missing — the demo build didn't run.");
} else {
  pass("index.html present");
}
if (!fs.existsSync(assets)) {
  console.error("✗ site/demo/assets is missing — nothing to check.");
  process.exit(1);
}

const files = fs.readdirSync(assets);
const css = files.filter((f) => f.endsWith(".css")).map((f) => path.join(assets, f));
const js = files.filter((f) => f.endsWith(".js")).map((f) => path.join(assets, f));

// --- the stylesheet is real ---
if (css.length === 0) {
  fail("No CSS was emitted.");
} else {
  const text = css.map((f) => fs.readFileSync(f, "utf8")).join("");
  // A handful of utilities the app cannot render without. Checking for classes
  // rather than a byte size, because a size threshold is a guess and this is a
  // fact: if `.flex` isn't in the stylesheet, the layout is gone.
  const required = ["flex", "grid", "rounded", "text-sm", "tabular-nums"];
  const missing = required.filter((c) => !text.includes(`.${c}`));
  if (missing.length) {
    fail(
      `The stylesheet is missing utility classes (${missing.join(", ")}). ` +
      "Tailwind almost certainly didn't find its content globs — check the build's working directory.",
    );
  } else {
    pass(`stylesheet has utilities (${(text.length / 1024).toFixed(0)}KB)`);
  }
}

// --- the demo API is in there, and the server is not ---
const bundle = js.map((f) => fs.readFileSync(f, "utf8")).join("");
if (!bundle.includes("Northbrook")) {
  fail("The generated demo data isn't in the bundle — the demo would load empty.");
} else {
  pass("demo dataset present");
}
if (/PrismaClient|@prisma\/client/.test(bundle)) {
  fail("Server database code leaked into the demo bundle; it would throw for every visitor.");
} else {
  pass("no server database code");
}

// A Node built-in has no browser equivalent: an import of one either breaks
// the bundle at load or was quietly aliased to a stand-in, which is how the
// demo once hashed real transactions with a fake SHA-256.
const nodeImport = bundle.match(/(?:from\s*|import\s*\(\s*|require\s*\(\s*)["']node:[a-z_/]+["']/);
if (nodeImport) {
  fail(`A Node built-in is imported by the demo bundle — found: ${nodeImport[0]} — and it can't run in a browser.`);
} else {
  pass("no Node built-in imports");
}

// --- asset URLs match where this is actually served from ---
const html = fs.existsSync(path.join(dir, "index.html"))
  ? fs.readFileSync(path.join(dir, "index.html"), "utf8")
  : "";
if (html && !html.includes(demoAssetPath)) {
  fail(`index.html doesn't reference ${demoAssetPath} — the base is wrong, so nothing will load.`);
} else if (html) {
  pass(`asset paths match the deploy base (${demoAssetPath})`);
}

// --- the demo is not installable ---
// The manifest is what lets a browser offer "Add to Home Screen". An icon on a
// home screen is divorced from the banner explaining that none of this data is
// real, so someone would install what they took to be the app and then find
// their money is somebody else's. vite.config.ts strips the manifest link for
// the demo build; this checks it actually went.
if (html && /<link rel="manifest"/.test(html)) {
  fail("The demo links a web manifest — it would offer to install itself as the real app.");
} else if (html) {
  pass("not installable (manifest stripped)");
}

if (fs.existsSync(path.join(dir, "manifest.webmanifest"))) {
  fail("site/demo/manifest.webmanifest exists — the demo ships no manifest (vite.config.ts removes it).");
} else if (html) {
  pass("no manifest file");
}

// --- the demo keeps nothing, under its own names ---
// It shares an origin with the app at ../app/. Its storage names come from
// server/src/services/storageNamespace.ts via lib/build.ts, and the build
// passes its namespace in resolved, so the bundle should hold the demo's and
// never the app's. Same strings as the engine's; a test holds them together.
const DEMO_NS = "ikid-demo";
const APP_NS = "ikid-app";
if (!bundle.includes(`"${DEMO_NS}"`)) {
  fail(`The demo's storage namespace ("${DEMO_NS}") isn't in the bundle — it may be using another build's names.`);
} else if (bundle.includes(`"${APP_NS}"`)) {
  fail(`The app's storage namespace ("${APP_NS}") is in the demo bundle — the two would share browser storage.`);
} else {
  pass(`storage namespace is the demo's (${DEMO_NS})`);
}
// With the build flag set to the demo, the store never creates a persistence
// backend, so the IndexedDB code isn't reachable and is dropped from the
// bundle. If it's here, the flag didn't take and the demo could keep data.
if (/\bindexedDB\b/.test(bundle)) {
  fail("The demo bundle uses IndexedDB — persistence is switched on, so the demo would keep what people enter.");
} else {
  pass("no IndexedDB: nothing is kept across a reload");
}

// --- strict CSP, no inline code, everything precached (lib/shell-checks.mjs) ---
checkShell(dir, { pass, fail });

for (const m of ok) console.log(`  ok   ${m}`);
for (const m of problems) console.error(`  FAIL ${m}`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s) with the demo build — not safe to deploy.`);
  process.exit(1);
}
console.log("\nDemo build looks deployable.");
