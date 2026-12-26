#!/usr/bin/env node
/**
 * Checks the built browser app (site/app/) before it can be deployed.
 *
 * The same idea as verify-demo-build.mjs: "it compiled" and "a visitor gets a
 * working app" are different questions, so the assertions are about the
 * output. The app adds three of its own, because it is the build that holds
 * real data:
 *
 *  - it is installable, and what gets installed is the app and only the app
 *    (manifest scope and start_url are `<base>app/`, not the site or the demo
 *    beside it on the same origin);
 *  - it keeps data, under its own storage namespace — never the demo's, which
 *    shares the origin;
 *  - it makes no third-party requests (the webfonts are stripped).
 *
 * Both browser builds also get the checks in lib/shell-checks.mjs: a strict
 * Content-Security-Policy, no inline code, and every file precached.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkShell } from "./lib/shell-checks.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "site", "app");
const assets = path.join(dir, "assets");

// The same file vite.config.ts reads for the app's `base`, so a domain move
// can't leave this checking the old path.
const siteConfig = JSON.parse(fs.readFileSync(path.join(root, "site.config.json"), "utf8"));
const appPath = `${siteConfig.base}app/`;
const appAssetPath = `${appPath}assets/`;

// The engine's names (server/src/services/storageNamespace.ts); a test holds
// these strings to it.
const APP_NS = "ikid-app";
const DEMO_NS = "ikid-demo";

const problems = [];
const ok = [];

function fail(msg) { problems.push(msg); }
function pass(msg) { ok.push(msg); }

// --- the build produced something at all ---
const indexFile = path.join(dir, "index.html");
if (!fs.existsSync(indexFile)) {
  fail("site/app/index.html is missing — the app build didn't run.");
} else {
  pass("index.html present");
}
if (!fs.existsSync(assets)) {
  console.error("✗ site/app/assets is missing — nothing to check.");
  process.exit(1);
}

const files = fs.readdirSync(assets);
const css = files.filter((f) => f.endsWith(".css")).map((f) => path.join(assets, f));
const js = files.filter((f) => f.endsWith(".js")).map((f) => path.join(assets, f));

// --- the stylesheet is real (see verify-demo-build.mjs for why classes, not size) ---
if (css.length === 0) {
  fail("No CSS was emitted.");
} else {
  const text = css.map((f) => fs.readFileSync(f, "utf8")).join("");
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

// --- the in-browser API is in there, and the server is not ---
const bundle = js.map((f) => fs.readFileSync(f, "utf8")).join("");
if (!bundle.includes("Northbrook")) {
  fail("The sample data isn't in the bundle — \"Try with sample data\" would load nothing.");
} else {
  pass("sample data present (offered, never loaded unasked)");
}
if (/PrismaClient|@prisma\/client/.test(bundle)) {
  fail("Server database code leaked into the app bundle; it would throw for every visitor.");
} else {
  pass("no server database code");
}
const nodeImport = bundle.match(/(?:from\s*|import\s*\(\s*|require\s*\(\s*)["']node:[a-z_/]+["']/);
if (nodeImport) {
  fail(`A Node built-in is imported by the app bundle — found: ${nodeImport[0]} — and it can't run in a browser.`);
} else {
  pass("no Node built-in imports");
}

// --- it keeps data, under its own names ---
if (!bundle.includes(`"${APP_NS}"`)) {
  fail(`The app's storage namespace ("${APP_NS}") isn't in the bundle — it may be using another build's names.`);
} else if (bundle.includes(`"${DEMO_NS}"`)) {
  fail(`The demo's storage namespace ("${DEMO_NS}") is in the app bundle — the two would share browser storage.`);
} else {
  pass(`storage namespace is the app's (${APP_NS})`);
}
if (!/indexedDB\.open\(/.test(bundle)) {
  fail("The app bundle never opens IndexedDB — nothing anyone enters would be kept.");
} else {
  pass("saves to IndexedDB");
}

// --- asset URLs match where this is served from ---
const html = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : "";
if (html && !html.includes(appAssetPath)) {
  fail(`index.html doesn't reference ${appAssetPath} — the base is wrong, so nothing will load.`);
} else if (html) {
  pass(`asset paths match the deploy base (${appAssetPath})`);
}

// --- no third-party requests from the page ---
const offsite = [...html.matchAll(/<(?:link|script)[^>]*(?:href|src)="(https?:[^"]+)"/g)].map((m) => m[1]);
if (offsite.length) {
  fail(`index.html loads from another site: ${offsite.join(", ")}`);
} else if (html) {
  pass("no third-party URLs in index.html");
}

// --- installable, as the app and only the app ---
if (html && !/<link rel="manifest" href="manifest\.webmanifest"/.test(html)) {
  fail("index.html doesn't link manifest.webmanifest — the app can't be installed.");
} else if (html) {
  pass("manifest linked");
}
const manifestFile = path.join(dir, "manifest.webmanifest");
if (!fs.existsSync(manifestFile)) {
  fail("site/app/manifest.webmanifest is missing.");
} else {
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  } catch (e) {
    fail(`manifest.webmanifest isn't valid JSON: ${e.message}`);
  }
  if (manifest) {
    for (const key of ["id", "start_url", "scope"]) {
      if (manifest[key] !== appPath) {
        fail(`manifest ${key} is ${JSON.stringify(manifest[key])}, expected "${appPath}" — an install would open the wrong page.`);
      }
    }
    if (["id", "start_url", "scope"].every((k) => manifest[k] === appPath)) pass(`manifest id, start_url and scope are ${appPath}`);
    const missingIcons = (manifest.icons ?? [])
      .map((i) => i.src.replace(/^\.\//, ""))
      .filter((src) => !fs.existsSync(path.join(dir, src)));
    if (!manifest.icons?.length) fail("The manifest lists no icons; browsers won't offer to install.");
    else if (missingIcons.length) fail(`Manifest icons missing from the build: ${missingIcons.join(", ")}`);
    else pass(`manifest icons present (${manifest.icons.length})`);
  }
}
if (!fs.existsSync(path.join(dir, "sw.js"))) {
  fail("site/app/sw.js is missing — no service worker, so no install prompt and no offline start.");
} else {
  pass("service worker present");
}

// --- strict CSP, no inline code, everything precached (lib/shell-checks.mjs) ---
checkShell(dir, { pass, fail });

for (const m of ok) console.log(`  ok   ${m}`);
for (const m of problems) console.error(`  FAIL ${m}`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s) with the app build — not safe to deploy.`);
  process.exit(1);
}
console.log("\nApp build looks deployable.");
