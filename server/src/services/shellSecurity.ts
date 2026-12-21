/**
 * What the browser builds (the demo at `<base>demo/` and the app at
 * `<base>app/`) promise the browser about themselves, and the offline copy
 * their service worker keeps. Used by client/vite.config.ts at build time and
 * checked by the tests; pure, so it runs in either place.
 *
 * Two parts:
 *
 * **A Content-Security-Policy.** A static host can't send headers, so the
 * policy goes in a `<meta http-equiv>` at the top of index.html. It tells the
 * browser to load and run nothing that didn't come from this site: no inline
 * script, no eval, no other origin at all. If the host were ever compromised
 * into injecting a script tag, or a bug let some imported text end up as
 * markup, the browser would refuse to run it. (It can't stop a compromised
 * host from replacing the bundle itself — nothing in a page can.)
 *
 * Every directive is as tight as the app allows, and each exception says why:
 *
 *  - `img-src data:` — the favicon is an inline SVG data URL.
 *
 * Nothing else is relaxed. In particular:
 *
 *  - no `'unsafe-inline'` for styles: React's `style` props are set through
 *    the CSSOM, which a policy doesn't govern, and the build emits no style
 *    attributes or `<style>` blocks;
 *  - no `'wasm-unsafe-eval'` or `blob:` workers: pdf.js runs in a worker loaded
 *    from this site's own URL (so `worker-src 'self'`), and a worker loaded
 *    from a URL takes its policy from its own response, not from this page.
 *    The page itself never compiles WebAssembly, and pdf.js is told not to
 *    eval (`isEvalSupported: false`).
 *
 * `frame-ancestors` can't be set from a meta tag; browsers ignore it there.
 *
 * scripts/lib/shell-checks.mjs checks the built pages against this: the
 * policy is present and strict, and nothing in the page needs it relaxed.
 *
 * **A precache list.** The service worker installs every file a build emitted
 * — including the pdf.js worker, so a statement can be imported with the
 * network off — into a cache named for that build. The page keeps running the
 * version its worker holds until the person accepts an update
 * (client/src/lib/shellUpdate.ts), so a deploy never swaps code under them.
 */

/** Each directive and its sources, in the order they're written out. */
export const CSP_DIRECTIVES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["default-src", ["'self'"]],
  ["script-src", ["'self'"]],
  ["style-src", ["'self'"]],
  ["img-src", ["'self'", "data:"]],
  ["font-src", ["'self'"]],
  ["connect-src", ["'self'"]],
  ["worker-src", ["'self'"]],
  ["object-src", ["'none'"]],
  ["base-uri", ["'self'"]],
  ["form-action", ["'none'"]],
];

/** The policy as the browser reads it. */
export function contentSecurityPolicy(
  directives: ReadonlyArray<readonly [string, readonly string[]]> = CSP_DIRECTIVES,
): string {
  return directives.map(([name, sources]) => `${name} ${sources.join(" ")}`).join("; ");
}

/**
 * index.html with the policy as its first element after the charset — before
 * any script or stylesheet, which a policy declared later wouldn't cover.
 * Throws if there's no charset meta to anchor on, rather than quietly shipping
 * a page with no policy.
 */
export function injectCsp(html: string, policy: string = contentSecurityPolicy()): string {
  if (/http-equiv=["']Content-Security-Policy["']/i.test(html)) {
    throw new Error("index.html already declares a Content-Security-Policy.");
  }
  const charset = html.match(/<meta charset=[^>]*>/i);
  if (!charset || charset.index === undefined) {
    throw new Error("index.html has no <meta charset>; can't place the Content-Security-Policy.");
  }
  const at = charset.index + charset[0].length;
  const tag = `\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`;
  return html.slice(0, at) + tag + html.slice(at);
}

// ---------------------------------------------------------------------------
// Precache
// ---------------------------------------------------------------------------

export interface PrecacheManifest {
  /** Changes whenever any file's contents do; names this build's cache. */
  id: string;
  /** URLs relative to the worker; `./` is index.html. */
  files: string[];
}

/** One emitted file: its path under the build directory, and a hash of its bytes. */
export interface EmittedFile {
  path: string;
  hash: string;
}

/**
 * Not precached: the worker itself (the browser fetches that on its own terms),
 * source maps, and the unused brand artwork in public/brand.
 */
function precached(file: string): boolean {
  return file !== "sw.js" && !file.endsWith(".map") && !file.startsWith("brand/");
}

/** FNV-1a, 32 bits, from a given seed. Enough for a cache version; not a security hash. */
function fnv1a(text: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Every file the worker should install, and an id that changes with any of them. */
export function precacheManifest(emitted: readonly EmittedFile[]): PrecacheManifest {
  const kept = emitted
    .map((f) => ({ path: f.path.replace(/\\/g, "/").replace(/^\.?\//, ""), hash: f.hash }))
    .filter((f) => precached(f.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const key = kept.map((f) => `${f.path}\0${f.hash}`).join("\n");
  return {
    id: fnv1a(key, 0x811c9dc5) + fnv1a(key, 0x2f1b3c4d),
    files: kept.map((f) => (f.path === "index.html" ? "./" : `./${f.path}`)),
  };
}

/** The line in client/public/sw.js the build replaces. */
export const PRECACHE_MARKER = "const PRECACHE = null; // ikid:precache";

/** The worker's source with this build's manifest written in. Throws if the marker is gone. */
export function injectPrecache(workerSource: string, manifest: PrecacheManifest): string {
  if (!workerSource.includes(PRECACHE_MARKER)) {
    throw new Error("sw.js has no precache marker; the service worker wouldn't know what to keep offline.");
  }
  return workerSource.replace(PRECACHE_MARKER, () => `const PRECACHE = ${JSON.stringify(manifest)}; // ikid:precache`);
}

