/**
 * The demo and the browser app share one origin (`<base>demo/` and
 * `<base>app/`), so they share every kind of browser storage unless the names
 * differ. And only the app keeps anything: the demo is sample data in memory,
 * gone on reload, so nobody's real finances end up in a page that looks like
 * Ikid but forgets.
 *
 * What these pin:
 *  - each build's storage names are its own (database, channel, lock, cache, keys);
 *  - nothing in client/src names browser storage except through them;
 *  - the build verifiers expect the same namespaces the engine hands out;
 *  - the demo build never touches IndexedDB, opens on sample data, refuses
 *    anyone's own data, and regenerates on reload;
 *  - the app build (what every other browser test runs as) keeps data and
 *    asks on a first visit.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { namespaceFor, parseBuild, storageFor, type ClientBuild } from "../services/storageNamespace.js";

const ROOT = path.resolve(__dirname, "../../..");
const BUILDS: ClientBuild[] = ["server", "demo", "app"];

describe("storage names per build", () => {
  it("gives the demo, the app and the installed app different namespaces", () => {
    const names = BUILDS.map(namespaceFor);
    expect(new Set(names).size).toBe(3);
    expect(namespaceFor("demo")).not.toBe(namespaceFor("app"));
  });

  it("makes every name differ between the demo and the app", () => {
    const demo = storageFor("demo");
    const app = storageFor("app");
    for (const k of ["database", "channel", "writeLock", "shellCache"] as const) {
      expect(demo[k], k).not.toBe(app[k]);
    }
    expect(demo.key("theme")).not.toBe(app.key("theme"));
    expect(demo.key("flash")).not.toBe(app.key("flash"));
    // No name of one build is any name of another.
    const all = (b: ClientBuild) => {
      const s = storageFor(b);
      return [s.database, s.channel, s.writeLock, s.shellCache, s.key("theme"), s.key("flash")];
    };
    const seen = new Set<string>();
    for (const b of BUILDS) for (const n of all(b)) {
      expect(seen.has(n), `${n} is shared between builds`).toBe(false);
      seen.add(n);
    }
  });

  it("keeps the installed app's names where they were, so its saved theme survives", () => {
    const s = storageFor("server");
    expect(s.database).toBe("ikid");
    expect(s.key("theme")).toBe("ikid-theme");
    expect(s.shellCache).toBe("ikid-shell-v1");
  });

  it("treats anything unrecognised as the installed app", () => {
    expect(parseBuild("demo")).toBe("demo");
    expect(parseBuild("app")).toBe("app");
    expect(parseBuild(undefined)).toBe("server");
    expect(parseBuild("APP")).toBe("server");
  });
});

/** Every .ts/.tsx file under client/src. */
function clientSources(): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) out.push({ file: path.relative(ROOT, p), text: fs.readFileSync(p, "utf8") });
    }
  };
  walk(path.join(ROOT, "client/src"));
  return out;
}

/** Drop comments, so prose about a storage name isn't mistaken for one. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("nothing in client/src names browser storage by hand", () => {
  const sources = clientSources().map((s) => ({ ...s, text: code(s.text) }));

  it("never passes a literal name to a storage API", () => {
    const literalName = [
      /(?:localStorage|sessionStorage)\s*\.\s*(?:getItem|setItem|removeItem)\(\s*["'`]/,
      /new\s+BroadcastChannel\(\s*["'`]/,
      /indexedDB\s*\.\s*(?:open|deleteDatabase)\(\s*["'`]/,
      /locks\s*\.\s*request\(\s*["'`]/,
      /caches\s*\.\s*open\(\s*["'`]/,
      /serviceWorker\s*\.\s*register\(\s*["'`]/,
    ];
    const found = sources.flatMap(({ file, text }) =>
      literalName.filter((re) => re.test(text)).map((re) => `${file}: ${re}`));
    expect(found).toEqual([]);
  });

  it("has no ikid-named string that is a storage name", () => {
    // Names that look like storage but aren't: DOM events, the message that
    // tells the service worker to apply an update, an SVG id, the export
    // format's tag, the backup file's name and the recovery code file's.
    const notStorage = new Set([
      "ikid:data-changed", "ikid:open-import", "ikid:import-dialog", "ikid:unauthorized", "ikid:apply-update",
      "ikid:backup-reminder", "ikid:locked", "ikid:lock-changed", "ikid:auto-lock-changed", "ikid:restored",
      "ikid-brand-grad", "ikid-recovery-code", "ikid-export", "ikid-backup-",
    ]);
    const found: string[] = [];
    for (const { file, text } of sources) {
      for (const m of text.matchAll(/["'`](ikid[-:][A-Za-z0-9_:-]*)/g)) {
        if (!notStorage.has(m[1])) found.push(`${file}: ${m[1]}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("gets every storage name from lib/build.ts", () => {
    const users = sources.filter(({ text }) =>
      /localStorage|sessionStorage|new BroadcastChannel|indexedDB\.open|locks\.request|serviceWorker\.register/.test(text));
    expect(users.length).toBeGreaterThan(0);
    for (const { file, text } of users) {
      // Either the file uses STORAGE (or a key built from it) directly, or the
      // key it reads is exported from a module that does.
      expect(/STORAGE\.|NUDGE_DISMISSED_KEY|INSTALL_STATE_KEY|serviceWorkerUrl\(\)|DB_NAME|WRITE_LOCK/.test(text), file).toBe(true);
    }
  });
});

describe("the build verifiers agree with the engine", () => {
  it("expect the namespaces the engine hands each build", () => {
    const app = fs.readFileSync(path.join(ROOT, "scripts/verify-app-build.mjs"), "utf8");
    const demo = fs.readFileSync(path.join(ROOT, "scripts/verify-demo-build.mjs"), "utf8");
    expect(app).toContain(`"${namespaceFor("app")}"`);
    expect(app).toContain(`"${namespaceFor("demo")}"`);
    expect(demo).toContain(`"${namespaceFor("demo")}"`);
    expect(demo).toContain(`"${namespaceFor("app")}"`);
  });
});

// ---------------------------------------------------------------------------
// The two in-browser builds, run for real
// ---------------------------------------------------------------------------

type DemoModule = typeof import("../../../client/src/demo/index.js");
type Status = {
  isDemo: boolean;
  counts: { transactions: number };
  browserStorage: { enabled: boolean; ephemeral: boolean; firstRun: boolean };
};

/** A fresh copy of the in-browser API, as `build` builds it — i.e. a page load. */
async function load(build: "demo" | "app"): Promise<DemoModule> {
  vi.resetModules();
  vi.stubGlobal("__IKID_BUILD__", build);
  return (await import("../../../client/src/demo/index.js")) as DemoModule;
}
const status = (m: DemoModule) => m.handle("GET", "/api/demo/status", undefined) as Promise<Status>;

afterEach(() => {
  vi.unstubAllGlobals();
  // Back to the app build every other test runs as (see setup.ts).
  (globalThis as { __IKID_BUILD__?: string }).__IKID_BUILD__ = "app";
  vi.resetModules();
});

describe("the demo build keeps nothing", () => {
  it("uses the demo's names", async () => {
    vi.resetModules();
    vi.stubGlobal("__IKID_BUILD__", "demo");
    const build = await import("../../../client/src/lib/build.js");
    expect(build.STORAGE.namespace).toBe(namespaceFor("demo"));
    expect(build.IS_HOSTED_DEMO).toBe(true);
  });

  it("never touches IndexedDB, and opens straight on sample data", async () => {
    // Any use of IndexedDB at all — even checking it exists — fails the test.
    const touched: string[] = [];
    vi.stubGlobal("indexedDB", new Proxy({}, { get: (_t, k) => { touched.push(String(k)); throw new Error("touched"); } }));
    const demo = await load("demo");
    await demo.ready();
    const s = await status(demo);
    expect(s.browserStorage.enabled).toBe(false);
    expect(s.browserStorage.ephemeral).toBe(true);
    expect(s.browserStorage.firstRun).toBe(false); // no welcome screen
    expect(s.isDemo).toBe(true);
    expect(s.counts.transactions).toBeGreaterThan(100);
    await demo.handle("POST", "/api/goals", { name: "Boat", targetAmount: 5000 });
    await demo.flush();
    expect(touched).toEqual([]);
  });

  it("forgets every change on reload", async () => {
    let demo = await load("demo");
    await demo.ready();
    await demo.handle("POST", "/api/goals", { name: "Boat", targetAmount: 5000 });
    await demo.flush();
    const goals = async (m: DemoModule) =>
      ((await m.handle("GET", "/api/goals", undefined)) as { name: string }[]).map((g) => g.name);
    expect(await goals(demo)).toContain("Boat");

    demo = await load("demo"); // reload
    await demo.ready();
    expect(await goals(demo)).not.toContain("Boat");
    expect((await status(demo)).isDemo).toBe(true);
  });

  it("refuses anyone's own data: no fresh start, no restore", async () => {
    const demo = await load("demo");
    await demo.ready();
    await expect(demo.handle("POST", "/api/demo/start-own", undefined)).rejects.toThrow(/Open Ikid itself/);
    const f = new FormData();
    f.append("file", new File(["{}"], "ikid-backup.json", { type: "application/json" }));
    await expect(demo.handle("POST", "/api/settings/import.json?mode=replace", f)).rejects.toThrow(/Open Ikid itself/);
    expect((await status(demo)).isDemo).toBe(true);
  });
});

describe("the app build keeps data", () => {
  it("uses the app's names", async () => {
    vi.resetModules();
    vi.stubGlobal("__IKID_BUILD__", "app");
    const build = await import("../../../client/src/lib/build.js");
    expect(build.STORAGE.namespace).toBe(namespaceFor("app"));
    expect(build.IS_HOSTED_DEMO).toBe(false);
  });

  it("saves to browser storage where there is some, and asks on a first visit", async () => {
    vi.stubGlobal("indexedDB", {}); // present; the backend itself is swapped below
    const app = await load("app");
    expect(app.persistStatus().enabled).toBe(true);
    expect(app.persistStatus().ephemeral).toBe(false);

    const backend = app.memoryBackend();
    app.setPersistBackend(backend);
    await app.ready();
    expect((await status(app)).browserStorage.firstRun).toBe(true);
    await app.handle("POST", "/api/demo/start-own", undefined);
    await app.handle("POST", "/api/goals", { name: "Roof", targetAmount: 12000 });
    await app.flush();
    expect(backend.saves).toBeGreaterThan(0);
    expect(JSON.stringify(await backend.load())).toContain("Roof");
  });
});
