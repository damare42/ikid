/**
 * Checks shared by verify-demo-build.mjs and verify-app-build.mjs: what the
 * browser builds promise about themselves (server/src/services/shellSecurity.ts).
 *
 *  - index.html declares a strict Content-Security-Policy, before anything it
 *    would need to cover, with no third-party origin and no inline script or
 *    eval allowed;
 *  - index.html holds nothing that policy would block (an inline script, an
 *    event-handler attribute, a style block or attribute);
 *  - sw.js carries a precache list naming every emitted asset — the pdf.js
 *    worker included, or a PDF can't be imported offline.
 *
 * Plain JavaScript, because the verifiers run on Node 20 with no TypeScript
 * loader. The tests (server/src/tests/shell-security.test.ts) run these same
 * functions against the engine's policy, so the two can't drift.
 */
import fs from "node:fs";
import path from "node:path";

/** The policy in a page's CSP meta tag, or null. */
export function readCsp(html) {
  const m = html.match(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="([^"]*)"/i);
  return m ? m[1] : null;
}

/** What's wrong with a policy, as sentences; empty if nothing. */
export function cspProblems(policy) {
  const problems = [];
  const directives = new Map(
    policy.split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
      const [name, ...sources] = d.split(/\s+/);
      return [name.toLowerCase(), sources];
    }),
  );
  const expect = (name, sources) => {
    const got = directives.get(name);
    if (!got || got.join(" ") !== sources) problems.push(`${name} should be ${sources}, is ${got ? got.join(" ") : "missing"}`);
  };
  expect("default-src", "'self'");
  expect("object-src", "'none'");
  expect("base-uri", "'self'");
  const script = directives.get("script-src") ?? directives.get("default-src") ?? [];
  for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "data:", "blob:"]) {
    if (script.includes(bad)) problems.push(`script-src allows ${bad}`);
  }
  for (const [name, sources] of directives) {
    for (const s of sources) {
      if (s === "*" || /^(https?|wss?):/i.test(s) || /^[a-z0-9-]+\.[a-z0-9.-]+/i.test(s)) {
        problems.push(`${name} allows another origin (${s})`);
      }
    }
  }
  return problems;
}

/**
 * Anything in a page that a policy without 'unsafe-inline' would refuse: a
 * <script> with no src, an on…= handler, a javascript: URL, a <style> block
 * or a style= attribute. Comments are skipped.
 */
export function findInlineCode(html) {
  // Drop comments until none are left, so an overlapping "<!-<!---->-->"
  // can't leave a fresh "<!--" behind.
  let markup = html;
  for (let prev = ""; prev !== markup; ) {
    prev = markup;
    markup = markup.replace(/<!--[\s\S]*?-->/g, "");
  }
  const found = [];
  for (const m of markup.matchAll(/<script\b([^>]*)>/gi)) {
    if (!/\bsrc\s*=/i.test(m[1])) found.push(`inline <script${m[1]}>`);
  }
  for (const m of markup.matchAll(/<[a-z][^>]*?\s(on[a-z]+)\s*=/gi)) found.push(`${m[1]}= handler`);
  if (/(?:href|src)\s*=\s*["']?\s*javascript:/i.test(markup)) found.push("javascript: URL");
  if (/<style\b/i.test(markup)) found.push("<style> block");
  if (/<[a-z][^>]*\sstyle\s*=/i.test(markup)) found.push("style= attribute");
  return found;
}

/** The precache manifest written into a built sw.js, or null. */
export function readPrecache(workerSource) {
  const m = workerSource.match(/const PRECACHE = (\{.*\}); \/\/ ikid:precache/);
  return m ? JSON.parse(m[1]) : null;
}

/** Run every check on a built browser app or demo in `dir`. */
export function checkShell(dir, { pass, fail }) {
  const indexFile = path.join(dir, "index.html");
  const html = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : "";
  if (!html) return;

  // --- a strict policy, declared before anything it governs ---
  const policy = readCsp(html);
  if (!policy) {
    fail("index.html has no Content-Security-Policy meta tag.");
  } else {
    const problems = cspProblems(policy);
    const metaAt = html.search(/<meta\s+http-equiv=["']Content-Security-Policy/i);
    const firstLoad = html.search(/<(?:script|link)\b/i);
    if (firstLoad !== -1 && firstLoad < metaAt) problems.push("it comes after a script or link it should cover");
    if (problems.length) fail(`The Content-Security-Policy is too loose: ${problems.join("; ")}.`);
    else pass(`strict Content-Security-Policy (${policy})`);
  }

  // --- and nothing in the page it would block ---
  const inline = findInlineCode(html);
  if (inline.length) fail(`index.html has inline code the policy would block: ${inline.join(", ")}`);
  else pass("no inline scripts or styles in index.html");

  // --- every emitted asset precached, the pdf.js worker included ---
  const swFile = path.join(dir, "sw.js");
  if (!fs.existsSync(swFile)) return; // the verifier reports a missing worker itself
  const manifest = readPrecache(fs.readFileSync(swFile, "utf8"));
  if (!manifest || !Array.isArray(manifest.files) || !manifest.id) {
    fail("sw.js has no precache list — the build didn't write one, so nothing works offline.");
    return;
  }
  const listed = new Set(manifest.files);
  const assets = fs.readdirSync(path.join(dir, "assets")).filter((f) => !f.endsWith(".map"));
  const missing = [...assets.map((f) => `./assets/${f}`), "./"].filter((u) => !listed.has(u));
  const absent = manifest.files.filter((u) => !fs.existsSync(path.join(dir, u === "./" ? "index.html" : u)));
  const pdfWorker = assets.filter((f) => /^pdf\.worker/.test(f));
  if (missing.length) fail(`sw.js doesn't precache ${missing.join(", ")}.`);
  else if (absent.length) fail(`sw.js precaches files the build doesn't have: ${absent.join(", ")}.`);
  else if (!pdfWorker.length) fail("No pdf.js worker was emitted — PDF import would fail.");
  else pass(`sw.js precaches all ${manifest.files.length} files, the pdf.js worker included`);
}
