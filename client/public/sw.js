/**
 * Service worker — app shell only. Never financial data.
 *
 * This exists because Chromium will not offer to install a web app unless a
 * service worker with a real fetch handler is controlling the page. On its own
 * that's a box to tick; a service worker in a finance app is also a way to
 * leave someone's transactions sitting in a browser cache on a shared laptop,
 * long after they've logged out. So the rule here is narrow and absolute:
 *
 *   **Nothing under /api is ever read from, or written to, the cache.**
 *
 * What is cached is the shell — the HTML, the hashed JS and CSS, the icons.
 * Those are identical for every user and contain no account data. The benefit
 * is real: the app opens instantly, and the demo works with the network off,
 * which for an app that claims your data never leaves your machine is a
 * demonstration rather than a promise.
 *
 * Two ways of running, depending on whether the build wrote in a precache list:
 *
 * **The browser builds (demo and app) — a pinned shell.** vite.config.ts
 * replaces PRECACHE below with every file the build emitted, the pdf.js worker
 * included, and an id that changes with any of them. On install the worker
 * stores all of them (fetched past the HTTP cache) in a cache named for that
 * id, or doesn't install at all: a half-stored version is never used. The
 * page, and everything it loads, then comes from that cache — so the app
 * opens and imports a PDF with the network off, and a deploy never swaps code
 * under someone halfway through something.
 *
 * A deploy changes the id, so the browser sees a new sw.js, installs it
 * beside the old one, and leaves it *waiting*. There is no skipWaiting() on
 * install. The page notices the waiting worker and asks (lib/shellUpdate.ts);
 * only when the person says "Update now" does it post `ikid:apply-update`,
 * which is the one thing that makes this worker skip waiting. The page then
 * saves, and reloads once into the new version. "Later" leaves it waiting
 * until every Ikid tab has closed, as any browser would.
 *
 * **The installed app (no list) — network first.** It talks to its own server,
 * and a cached page held back from a server that has been upgraded would be
 * talking to an API it doesn't know. So the document is network-first with a
 * cache fallback, hashed assets cache-first, and the shell is best-effort.
 *
 * Either way, old caches of this namespace are deleted on activate and only
 * then — never on install, while the old version may still be running.
 *
 * Bumping SHELL_CACHE_VERSION below is what evicts everything from the
 * previous version.
 *
 * Namespaced per build. The demo and the app are served from one origin
 * (`<base>demo/` and `<base>app/`), and Cache Storage is per origin, not per
 * worker scope — so one fixed name would be one cache, and each worker's
 * clean-up on activate deleted the other's. The page registers this file as
 * `sw.js?ns=<namespace>` (lib/installable.ts, with the namespace from
 * lib/build.ts), and the cache is `<namespace>-shell-v<version>`, the same
 * shape server/src/services/storageNamespace.ts gives `shellCache` — with
 * `-<build id>` after it for a pinned shell. Clean-up touches only this
 * namespace's caches.
 */

const SHELL_CACHE_VERSION = 1;
const NS = (() => {
  const ns = new URL(self.location.href).searchParams.get("ns");
  // A name, never a path or anything odd; the installed app registers without one.
  return ns && /^[a-z0-9-]{1,40}$/.test(ns) ? ns : "ikid";
})();
// Replaced at build time by the browser builds; see above.
const PRECACHE = null; // ikid:precache
const CACHE_PREFIX = `${NS}-shell-v`;
// A pinned shell is named for its build, so a waiting worker's files never
// mix with the running version's.
const CACHE = PRECACHE
  ? `${CACHE_PREFIX}${SHELL_CACHE_VERSION}-${PRECACHE.id}`
  : `${CACHE_PREFIX}${SHELL_CACHE_VERSION}`;
// The demo's cache from before namespacing. On the hosted site only the demo
// ever wrote it, so the demo's worker clears it.
const LEGACY_DEMO_CACHE = "ikid-shell-v1";

// Resolved against the worker's own URL, so this works unchanged whether the
// app is served from a server root or the demo from /ikid/demo/.
const SHELL = ["./", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png"];

// The document itself, which a hash-routed app only ever navigates to.
const SCOPE_PATH = new URL("./", self.location.href).pathname;
const isShellPage = (url) => url.pathname === SCOPE_PATH || url.pathname === `${SCOPE_PATH}index.html`;

/** Past the HTTP cache, so a just-deployed index.html is never stored stale. */
const fresh = (url) => new Request(new URL(url, self.location.href), { cache: "reload" });

self.addEventListener("install", (event) => {
  if (PRECACHE) {
    // All or nothing: if any file fails, this version doesn't install, the
    // running one carries on, and the browser tries again on a later visit.
    event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.files.map(fresh))));
    return;
  }
  // Best-effort: a failed precache must not stop the worker from installing,
  // or a single 404 leaves the app with no worker at all and no install
  // prompt. The fetch handler fills the cache as things are used anyway.
  event.waitUntil(
    caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))),
  );
});

// Sent by the page, and only after the person chose "Update now".
// Only this origin's own pages can reach a service worker, but check anyway.
self.addEventListener("message", (event) => {
  const from = event.source && "url" in event.source ? new URL(event.source.url).origin : event.origin;
  if (from !== self.location.origin) return;
  if (event.data && event.data.type === "ikid:apply-update") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      // Only this build's older shells. Another build's cache on the same
      // origin is not ours to delete.
      .then((keys) => Promise.all(
        keys.filter((k) => (k.startsWith(CACHE_PREFIX) && k !== CACHE) || (NS === "ikid-demo" && k === LEGACY_DEMO_CACHE))
          .map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

/**
 * Look only in this build's cache. Matching on `caches` itself searches every cache
 * on the origin, which includes the other build's.
 */
function fromCache(request) {
  return caches.open(CACHE).then((c) => c.match(request));
}

/** Anything that could carry account data. Never cached, in either direction. */
function isPrivate(url) {
  return url.pathname.includes("/api/");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only ever touch same-origin GETs. A POST is a write; a cross-origin
  // request is someone else's server and not ours to cache.
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (isPrivate(url)) return; // straight to the network, uncached

  // A pinned shell serves the page it was built with, so the version only
  // changes when the person accepts an update. Network only if it's missing.
  if (PRECACHE && request.mode === "navigate" && isShellPage(url)) {
    event.respondWith(fromCache("./").then((hit) => hit || fetch(request)));
    return;
  }

  // The document: network first, so a deploy lands immediately.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
          return res;
        })
        .catch(() => fromCache(request).then((hit) => hit || fromCache("./"))),
    );
    return;
  }

  // Everything else is a hashed asset or an icon: cache first.
  event.respondWith(
    fromCache(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((res) => {
        // Don't cache errors or opaque responses — an opaque response has an
        // unknown status, so caching one can pin a failure in place.
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
        }
        return res;
      });
    }),
  );
});
