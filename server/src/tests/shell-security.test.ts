/**
 * Strict CSP and service-worker hardening for the browser builds (the demo and
 * the app). What these pin:
 *
 *  - the policy allows nothing from another site, no inline script and no
 *    eval, and goes in index.html before anything it has to cover;
 *  - the page it goes into has nothing that policy would block;
 *  - the build's precache list names every file (the pdf.js worker included),
 *    and a built service worker installs all of them under a cache named for
 *    that build, serves the page from it, and cleans up only on activate;
 *  - the worker never takes over on its own: only the page's "Update now"
 *    message makes it skip waiting, and the page reloads once, after saving,
 *    and only then.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  CSP_DIRECTIVES, contentSecurityPolicy, injectCsp, injectPrecache, PRECACHE_MARKER, precacheManifest,
  type PrecacheManifest,
} from "../services/shellSecurity.js";
import { storageFor } from "../services/storageNamespace.js";
import { cspProblems, findInlineCode, readCsp, readPrecache } from "../../../scripts/lib/shell-checks.mjs";
import { APPLY_UPDATE_MESSAGE, watchShellUpdates, type UpdateDeps } from "../../../client/src/lib/shellUpdate.js";

const ROOT = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("Content-Security-Policy", () => {
  const policy = contentSecurityPolicy();

  it("passes the build verifier's own checks", () => {
    expect(cspProblems(policy)).toEqual([]);
  });

  it("allows nothing from another site, no inline script and no eval", () => {
    expect(policy).not.toMatch(/https?:|\*|unsafe-inline|unsafe-eval|wasm-unsafe-eval|blob:/);
    const directive = (name: string) => CSP_DIRECTIVES.find(([n]) => n === name)?.[1];
    expect(directive("default-src")).toEqual(["'self'"]);
    expect(directive("script-src")).toEqual(["'self'"]);
    expect(directive("style-src")).toEqual(["'self'"]);
    expect(directive("connect-src")).toEqual(["'self'"]);
    expect(directive("worker-src")).toEqual(["'self'"]);
    expect(directive("object-src")).toEqual(["'none'"]);
    expect(directive("form-action")).toEqual(["'none'"]);
    // The favicon is a data: URL; that's the one exception.
    expect(directive("img-src")).toEqual(["'self'", "data:"]);
    // Ignored in a meta tag, so not pretended.
    expect(directive("frame-ancestors")).toBeUndefined();
  });

  it("the verifier catches a loose policy", () => {
    expect(cspProblems("default-src 'self'; script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'"))
      .toContain("script-src allows 'unsafe-inline'");
    expect(cspProblems("default-src 'self' https://cdn.example.com; object-src 'none'; base-uri 'self'").join(" "))
      .toMatch(/another origin/);
    expect(cspProblems("script-src 'self'").join(" ")).toMatch(/default-src/);
  });

  it("goes first in the head, before any script or stylesheet", () => {
    const built = injectCsp(read("client/index.html"));
    expect(readCsp(built)).toBe(policy);
    const meta = built.indexOf("Content-Security-Policy");
    expect(meta).toBeGreaterThan(built.indexOf("<meta charset"));
    expect(meta).toBeLessThan(built.search(/<(script|link)\b/));
  });

  it("refuses a page with no charset to anchor on, or a second policy", () => {
    expect(() => injectCsp("<html><head></head></html>")).toThrow(/charset/);
    expect(() => injectCsp(injectCsp(read("client/index.html")))).toThrow(/already/);
  });

  it("the page holds nothing the policy would block", () => {
    expect(findInlineCode(injectCsp(read("client/index.html")))).toEqual([]);
  });

  it("the verifier finds inline code, and skips comments and script files", () => {
    expect(findInlineCode('<script type="module" src="/a.js"></script><!-- <script>x</script> -->')).toEqual([]);
    expect(findInlineCode("<script>alert(1)</script>")).toHaveLength(1);
    expect(findInlineCode('<img src="a.png" onerror="x()">')).toEqual(["onerror= handler"]);
    expect(findInlineCode('<a href="javascript:void(0)">')).toEqual(["javascript: URL"]);
    expect(findInlineCode("<style>body{}</style>")).toEqual(["<style> block"]);
    expect(findInlineCode('<div style="color:red">')).toEqual(["style= attribute"]);
  });

  it("is only added to the browser builds, never the dev server", () => {
    const config = read("client/vite.config.ts");
    expect(config).toMatch(/ctx\.server \? html : injectCsp\(html\)/);
    expect(config).toMatch(/hosted \? \[hostedHtml\(hosted\), hostedOutput\(hosted/);
  });

  it("both build verifiers run the checks", () => {
    for (const f of ["scripts/verify-app-build.mjs", "scripts/verify-demo-build.mjs"]) {
      expect(read(f), f).toMatch(/checkShell\(dir, \{ pass, fail \}\)/);
    }
  });

  it("zod doesn't probe for eval, which the policy would report on every load", () => {
    expect(read("client/src/main.tsx")).toMatch(/zodConfig\(\{ jitless: true \}\)/);
  });
});

describe("precache list", () => {
  const emitted = [
    { path: "index.html", hash: "h1" },
    { path: "assets/index-abc.js", hash: "h2" },
    { path: "assets/pdf.worker.min-xyz.mjs", hash: "h3" },
    { path: "assets/index-abc.js.map", hash: "h4" },
    { path: "sw.js", hash: "h5" },
    { path: "brand/logo.svg", hash: "h6" },
    { path: "icons/icon-192.png", hash: "h7" },
    { path: "manifest.webmanifest", hash: "h8" },
  ];

  it("lists every file the page can use, the pdf.js worker included", () => {
    expect(precacheManifest(emitted).files).toEqual([
      "./assets/index-abc.js",
      "./assets/pdf.worker.min-xyz.mjs",
      "./icons/icon-192.png",
      "./",
      "./manifest.webmanifest",
    ]);
  });

  it("leaves out the worker itself, source maps and unused artwork", () => {
    const files = precacheManifest(emitted).files.join(" ");
    expect(files).not.toMatch(/sw\.js|\.map|brand\//);
  });

  it("has an id that changes with any file and not with the order they're listed in", () => {
    const a = precacheManifest(emitted).id;
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(precacheManifest([...emitted].reverse()).id).toBe(a);
    const changed = emitted.map((f) => (f.path === "index.html" ? { ...f, hash: "other" } : f));
    expect(precacheManifest(changed).id).not.toBe(a);
    // A source map isn't served offline, so it doesn't make a new version.
    const mapOnly = emitted.map((f) => (f.path.endsWith(".map") ? { ...f, hash: "other" } : f));
    expect(precacheManifest(mapOnly).id).toBe(a);
  });

  it("is written into the real sw.js, where the verifier reads it back", () => {
    const src = read("client/public/sw.js");
    expect(src).toContain(PRECACHE_MARKER);
    expect(readPrecache(src)).toBeNull();
    const manifest = precacheManifest(emitted);
    expect(readPrecache(injectPrecache(src, manifest))).toEqual(manifest);
  });

  it("fails the build rather than ship a worker with no list", () => {
    expect(() => injectPrecache("self.addEventListener('fetch', () => {});", precacheManifest(emitted))).toThrow(/marker/);
  });
});

/**
 * Runs sw.js (as built, if given a manifest) against a fake worker global.
 * Records the caches opened, filled and deleted, and calls to skipWaiting.
 */
function builtWorker(manifest: PrecacheManifest | null, href: string, existing: string[] = []) {
  const raw = read("client/public/sw.js");
  const src = manifest ? injectPrecache(raw, manifest) : raw;
  const handlers: Record<string, (e: unknown) => void> = {};
  const rec = { opened: [] as string[], added: [] as string[], deleted: [] as string[], skipWaiting: 0, fetched: [] as string[] };
  const store = new Map<string, Response>();
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => { handlers[type] = fn; },
    location: { origin: new URL(href).origin, href },
    clients: { claim: () => Promise.resolve() },
    skipWaiting: () => { rec.skipWaiting++; return Promise.resolve(); },
  };
  const key = (r: Request | string) => new URL(typeof r === "string" ? r : r.url, href).href;
  const caches = {
    open: (name: string) => {
      rec.opened.push(name);
      return Promise.resolve({
        addAll: (reqs: Request[]) => {
          for (const r of reqs) {
            expect(r.cache, "precache must skip the HTTP cache").toBe("reload");
            rec.added.push(key(r));
            store.set(key(r), new Response(`cached ${key(r)}`));
          }
          return Promise.resolve();
        },
        add: () => Promise.resolve(),
        put: () => Promise.resolve(),
        match: (r: Request | string) => Promise.resolve(store.get(key(r))?.clone()),
      });
    },
    keys: () => Promise.resolve(existing),
    delete: (name: string) => { rec.deleted.push(name); return Promise.resolve(true); },
  };
  const fetchFn = (r: Request | string) => { rec.fetched.push(key(r)); return Promise.resolve(new Response("network")); };
  new Function("self", "caches", "fetch", "Request", src)(self, caches, fetchFn, Request);
  return { handlers, rec };
}

async function lifecycle(handlers: Record<string, (e: unknown) => void>, type: string, extra: object = {}) {
  let waited: Promise<unknown> = Promise.resolve();
  handlers[type]({ ...extra, waitUntil: (p: Promise<unknown>) => { waited = p; } });
  await waited;
}

describe("service worker, as the browser builds ship it", () => {
  const manifest = precacheManifest([
    { path: "index.html", hash: "1" },
    { path: "assets/index-abc.js", hash: "2" },
    { path: "assets/pdf.worker.min-xyz.mjs", hash: "3" },
  ]);
  const app = storageFor("app");
  const href = "https://example.com/app/sw.js?ns=ikid-app";

  it("installs every listed file, the pdf.js worker included, into a cache named for this build", async () => {
    const { handlers, rec } = builtWorker(manifest, href);
    await lifecycle(handlers, "install");
    expect(rec.opened).toEqual([`${app.shellCache}-${manifest.id}`]);
    expect(rec.added).toEqual([
      "https://example.com/app/assets/index-abc.js",
      "https://example.com/app/assets/pdf.worker.min-xyz.mjs",
      "https://example.com/app/",
    ]);
  });

  it("waits after installing: it never skips waiting on its own", async () => {
    const { handlers, rec } = builtWorker(manifest, href);
    await lifecycle(handlers, "install");
    await lifecycle(handlers, "activate");
    expect(rec.skipWaiting).toBe(0);
    expect(read("client/public/sw.js").match(/skipWaiting\(\)/g)).toHaveLength(2); // the comment and the message handler
  });

  it("takes over only when the page sends the update message", () => {
    const { handlers, rec } = builtWorker(manifest, href);
    handlers.message({ data: { type: "something-else" } });
    handlers.message({ data: null });
    expect(rec.skipWaiting).toBe(0);
    // From a page on another origin: ignored.
    handlers.message({ data: APPLY_UPDATE_MESSAGE, source: { url: "https://elsewhere.example/app/" } });
    expect(rec.skipWaiting).toBe(0);
    handlers.message({ data: APPLY_UPDATE_MESSAGE, source: { url: new URL("./", href).href } });
    expect(rec.skipWaiting).toBe(1);
  });

  it("deletes this namespace's other versions on activate, and nobody else's", async () => {
    const existing = [
      `${app.shellCache}-${manifest.id}`, `${app.shellCache}-0123456789abcdef`, app.shellCache,
      `${storageFor("demo").shellCache}-0123456789abcdef`, storageFor("server").shellCache, "someone-else",
    ];
    const { handlers, rec } = builtWorker(manifest, href, existing);
    await lifecycle(handlers, "install");
    expect(rec.deleted).toEqual([]); // never on install: the old version may still be running
    await lifecycle(handlers, "activate");
    expect(rec.deleted).toEqual([`${app.shellCache}-0123456789abcdef`, app.shellCache]);
  });

  it("serves the page from the version it holds, not the network", async () => {
    const { handlers, rec } = builtWorker(manifest, href);
    await lifecycle(handlers, "install");
    for (const url of ["https://example.com/app/", "https://example.com/app/index.html", "https://example.com/app/?source=pwa"]) {
      // A plain object: a Request can't be constructed with mode "navigate".
      let response: Promise<Response> | undefined;
      handlers.fetch({
        request: { url, method: "GET", mode: "navigate" },
        respondWith: (p: Promise<Response>) => { response = p; },
      });
      expect(await (await response!).text()).toBe("cached https://example.com/app/");
    }
    expect(rec.fetched.filter((u) => u.endsWith("/app/") || u.includes("index.html"))).toEqual([]);
  });

  it("the installed app's worker (no list) still goes to the network for the page", async () => {
    const { handlers, rec } = builtWorker(null, "https://localhost:3001/sw.js?ns=ikid");
    await lifecycle(handlers, "install");
    expect(rec.opened).toEqual([storageFor("server").shellCache]);
    let response: Promise<Response> | undefined;
    handlers.fetch({
      request: { url: "https://localhost:3001/", method: "GET", mode: "navigate" },
      respondWith: (p: Promise<Response>) => { response = p; },
    });
    expect(await (await response!).text()).toBe("network");
  });
});

// ---------------------------------------------------------------------------
// The page's side: offer, ask, save, reload once.
// ---------------------------------------------------------------------------

function fakeWorker(state: string) {
  const listeners: (() => void)[] = [];
  return {
    state,
    messages: [] as unknown[],
    postMessage(m: unknown) { this.messages.push(m); },
    addEventListener(_t: "statechange", l: () => void) { listeners.push(l); },
    become(s: string) { this.state = s; listeners.forEach((l) => l()); },
  };
}

function fakePage(opts: { controlled: boolean; waiting?: ReturnType<typeof fakeWorker> | null }) {
  const on: Record<string, (() => void)[]> = { controllerchange: [], updatefound: [] };
  const calls: string[] = [];
  const registration = {
    waiting: opts.waiting ?? null,
    installing: null as ReturnType<typeof fakeWorker> | null,
    addEventListener: (t: "updatefound", l: () => void) => { on[t].push(l); },
  };
  let saveResult: Promise<void> = Promise.resolve();
  const deps: UpdateDeps = {
    container: {
      controller: opts.controlled ? {} : null,
      addEventListener: (t: "controllerchange", l: () => void) => { on[t].push(l); },
    },
    registration,
    saveFirst: vi.fn(() => { calls.push("save"); return saveResult; }),
    reload: vi.fn(() => { calls.push("reload"); }),
  };
  return {
    deps,
    calls,
    registration,
    fire: (t: string) => on[t].forEach((l) => l()),
    failSave: () => { saveResult = Promise.reject(new Error("disk full")); },
  };
}

describe("update notice", () => {
  it("offers a version already waiting when the page opens", () => {
    const worker = fakeWorker("installed");
    const page = fakePage({ controlled: true, waiting: worker });
    expect(watchShellUpdates(page.deps).state()).toBe("ready");
  });

  it("offers one that arrives while the page is open", () => {
    const page = fakePage({ controlled: true });
    const update = watchShellUpdates(page.deps);
    expect(update.state()).toBe("none");
    const worker = fakeWorker("installing");
    page.registration.installing = worker;
    page.fire("updatefound");
    expect(update.state()).toBe("none");
    worker.become("installed");
    expect(update.state()).toBe("ready");
  });

  it("on a first visit there is nothing to update, and taking control doesn't reload", () => {
    const page = fakePage({ controlled: false });
    const update = watchShellUpdates(page.deps);
    const worker = fakeWorker("installing");
    page.registration.installing = worker;
    page.fire("updatefound");
    worker.become("installed");
    page.fire("controllerchange");
    expect(update.state()).toBe("none");
    expect(page.calls).toEqual([]);
  });

  it("never reloads by itself", () => {
    const worker = fakeWorker("installed");
    const page = fakePage({ controlled: true, waiting: worker });
    watchShellUpdates(page.deps);
    expect(page.deps.reload).not.toHaveBeenCalled();
    expect(worker.messages).toEqual([]);
  });

  it("Update now: saves first, then asks the worker, then reloads once when it has taken over", async () => {
    const worker = fakeWorker("installed");
    const page = fakePage({ controlled: true, waiting: worker });
    const update = watchShellUpdates(page.deps);
    await update.apply();
    expect(update.state()).toBe("applying");
    expect(page.calls).toEqual(["save"]);
    expect(worker.messages).toEqual([APPLY_UPDATE_MESSAGE]);
    page.fire("controllerchange");
    page.fire("controllerchange");
    expect(page.calls).toEqual(["save", "reload"]);
  });

  it("doesn't hand over if the save failed", async () => {
    const worker = fakeWorker("installed");
    const page = fakePage({ controlled: true, waiting: worker });
    page.failSave();
    const update = watchShellUpdates(page.deps);
    await update.apply();
    expect(worker.messages).toEqual([]);
    expect(update.state()).toBe("ready");
    expect(page.deps.reload).not.toHaveBeenCalled();
  });

  it("Later hides it and changes nothing", async () => {
    const worker = fakeWorker("installed");
    const page = fakePage({ controlled: true, waiting: worker });
    const update = watchShellUpdates(page.deps);
    update.later();
    expect(update.state()).toBe("later");
    await update.apply(); // a stale click does nothing
    expect(worker.messages).toEqual([]);
    expect(page.calls).toEqual([]);
  });

  it("says so, and waits to be asked, when another tab applied the update", async () => {
    const page = fakePage({ controlled: true, waiting: fakeWorker("installed") });
    const update = watchShellUpdates(page.deps);
    page.fire("controllerchange");
    expect(update.state()).toBe("elsewhere");
    expect(page.deps.reload).not.toHaveBeenCalled();
    await update.reloadNow();
    expect(page.calls).toEqual(["save", "reload"]);
  });

  it("drops the offer if that version is replaced", () => {
    const worker = fakeWorker("installed");
    const page = fakePage({ controlled: true, waiting: worker });
    const update = watchShellUpdates(page.deps);
    worker.become("redundant");
    expect(update.state()).toBe("none");
  });

  it("tells subscribers when the state changes", () => {
    const page = fakePage({ controlled: true, waiting: fakeWorker("installed") });
    const update = watchShellUpdates(page.deps);
    const seen: string[] = [];
    update.subscribe(() => seen.push(update.state()));
    update.later();
    expect(seen).toEqual(["later"]);
  });

  it("the notice is plain, uses tap-sized buttons, and hides during an import", () => {
    const src = read("client/src/components/UpdateNotice.tsx");
    expect(src).toContain("A new version of Ikid is ready. Your data stays as it is.");
    expect(src).toMatch(/Update now/);
    expect(src).toMatch(/Later/);
    expect(src.match(/tap-size/g)?.length).toBeGreaterThanOrEqual(3);
    expect(src).toMatch(/if \(!update \|\| importing\) return null/);
  });
});
