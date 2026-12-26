import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { namespaceFor } from "../server/src/services/storageNamespace";
import { injectCsp, injectPrecache, precacheManifest } from "../server/src/services/shellSecurity";

/**
 * The demo's asset URLs are absolute from the site root, so they depend on
 * where the site is served from: `/ikid/demo/` under a GitHub Pages project
 * path, `/demo/` under a custom domain at the apex.
 *
 * This used to be a `--base=/ikid/demo/` flag hardcoded in the build script,
 * with the matching string hardcoded again in the build verifier and a third
 * time in the site's canonical URLs. Three copies of one fact, and getting the
 * base wrong doesn't error — it emits a perfectly valid page whose every asset
 * 404s. Reading it from site.config.json makes the move a one-file edit and
 * keeps the verifier honest, because it checks against the same value.
 */
const siteConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../site.config.json"), "utf8"),
) as { origin: string; base: string };

/**
 * The hosted builds — the demo (`--mode demo`) and the browser app
 * (`--mode app`) — run this same client with no server behind it.
 *
 * Keyed on Vite's `--mode` rather than an environment variable, for two
 * reasons: `VAR=1 npm run ...` isn't valid on Windows cmd, and the build has to
 * run *inside* this directory anyway — Tailwind resolves its config and its
 * content globs from the working directory, so building from the repo root
 * silently produced a stylesheet with no utility classes in it and shipped an
 * unstyled app.
 *
 * Both are served from one origin, the demo at `<base>demo/` and the app at
 * `<base>app/`. What keeps them apart in the browser is the storage namespace
 * each one is built with (lib/build.ts); what keeps them apart for a person is
 * that only the app keeps anything, and only the app can be installed.
 */
type HostedBuild = "demo" | "app";

/**
 * The installed app loads its webfonts from Google. That's a defensible choice
 * on localhost — it's your machine, your call. It is not defensible on the
 * public site, which argues at length that it makes no third-party requests:
 * a visitor would go straight from that claim to a page handing their IP to
 * Google for three font families.
 *
 * So both hosted builds strip the font links and fall back to the system
 * stack, exactly as site/index.html does.
 *
 * The demo loses its manifest too, which makes it *not* installable —
 * deliberately. The manifest is what lets a browser offer "Add to Home
 * Screen", and an icon on a home screen is divorced from the banner explaining
 * that none of this is real. Someone would install what they took to be the
 * app, then wonder why their money is somebody else's and nothing they enter
 * survives. The demo's job is to be tried in a browser; the app is what gets
 * installed, and it keeps its manifest.
 *
 * The service worker still registers in both, so both work offline. That has
 * no such downside and is a fair demonstration of the claim that nothing
 * leaves your machine.
 *
 * Both also get a strict Content-Security-Policy (server/src/services/
 * shellSecurity.ts): nothing runs or loads unless it came from this site.
 * Only these two — the dev server needs inline scripts for hot reload, and the
 * installed app is served by its own server.
 */
const hostedHtml = (build: HostedBuild) => ({
  name: "ikid-hosted-html",
  transformIndexHtml(html: string, ctx: { server?: unknown }) {
    const out = (ctx.server ? html : injectCsp(html))
      .replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.[^"]*"[^>]*>/g, "")
      .replace(/\s*<link[^>]*href="https:\/\/fonts\.googleapis\.com[^"]*"[^>]*>/g, "");
    if (build === "app") return out;
    return out
      .replace(/\s*<link rel="manifest"[^>]*>/g, "")
      .replace(/\s*<meta name="(apple-)?mobile-web-app-capable"[^>]*>/g, "");
  },
});

/**
 * The manifest in public/ says `start_url: "."` and `scope: "."`, which is
 * right for the installed app at a server root. The browser app pins both —
 * and its `id` — to `<base>app/` from site.config.json, so what gets installed
 * is exactly the app and never the demo or the landing page beside it on the
 * same origin, and so the verifier can check the value rather than trust a
 * relative path. The demo ships no manifest at all.
 */
function hostedManifest(build: HostedBuild, dir: string): void {
  const file = path.join(dir, "manifest.webmanifest");
  if (build === "demo") {
    fs.rmSync(file, { force: true });
    return;
  }
  // Read, not "check then read": a missing manifest is simply nothing to do.
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
  const appPath = `${siteConfig.base}app/`;
  const manifest = JSON.parse(text) as Record<string, unknown>;
  manifest.id = appPath;
  manifest.start_url = appPath;
  manifest.scope = appPath;
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

/**
 * Writes the list of every file this build emitted into its sw.js, so the
 * service worker installs all of them — the pdf.js worker included, which is
 * what lets a PDF statement import with the network off — and pins the page
 * to that version until the person accepts an update (public/sw.js).
 *
 * Runs after the manifest step, because the demo's list must not name the
 * manifest it deletes.
 */
function hostedPrecache(dir: string): void {
  const files: { path: string; hash: string }[] = [];
  const walk = (sub: string) => {
    for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else {
        const bytes = fs.readFileSync(path.join(dir, rel));
        files.push({ path: rel, hash: crypto.createHash("sha256").update(bytes).digest("hex") });
      }
    }
  };
  walk("");
  const sw = path.join(dir, "sw.js");
  fs.writeFileSync(sw, injectPrecache(fs.readFileSync(sw, "utf8"), precacheManifest(files)));
}

/**
 * Both steps in one hook, in order: Rollup runs closeBundle hooks of different
 * plugins in parallel, and the precache list has to see the finished output.
 */
const hostedOutput = (build: HostedBuild, outDir: () => string) => ({
  name: "ikid-hosted-output",
  apply: "build" as const,
  closeBundle() {
    hostedManifest(build, outDir());
    hostedPrecache(outDir());
  },
});

export default defineConfig(({ mode }) => {
  const hosted: HostedBuild | null = mode === "demo" || mode === "app" ? mode : null;
  let outDir = "";
  return {
    // Only the hosted builds are served from a subpath of a static site. The
    // installed app is served from its own server's root.
    ...(hosted ? { base: `${siteConfig.base}${hosted}/` } : {}),
    plugins: [
      react(),
      ...(hosted ? [hostedHtml(hosted), hostedOutput(hosted, () => outDir)] : []),
      {
        name: "ikid-out-dir",
        configResolved(config: { root: string; build: { outDir: string } }) {
          outDir = path.resolve(config.root, config.build.outDir);
        },
      },
    ],
    define: {
      // The client reads import.meta.env.VITE_IKID_DEMO to answer requests in
      // the browser instead of from a server — true of both hosted builds. Set
      // from the mode so there's one source of truth and no env var to forget.
      "import.meta.env.VITE_IKID_DEMO": JSON.stringify(hosted ? "1" : ""),
      // Which build this is: demo, app or the installed one (lib/build.ts).
      // It names every bit of browser storage and decides whether anything is kept.
      __IKID_BUILD__: JSON.stringify(hosted ?? "server"),
      // Its storage namespace, resolved here so a bundle carries only its own
      // and the build verifiers can check which one that is.
      __IKID_STORAGE_NS__: JSON.stringify(namespaceFor(hosted ?? "server")),
      // Where the demo sends people who want to use their own data.
      __IKID_APP_PATH__: JSON.stringify(`${siteConfig.base}app/`),
    },
    resolve: {
      alias: {
        "@shared": path.resolve(__dirname, "../shared"),
        // The server's pure calculation modules, shared with the hosted builds.
        // See client/tsconfig.json for the rule about what may be imported.
        "@engine": path.resolve(__dirname, "../server/src/services"),
        // The in-browser API, or a stub that throws if anything reaches for it.
        "@demo": path.resolve(__dirname, hosted ? "src/demo/index.ts" : "src/demo/disabled.ts"),
      },
    },
    server: {
      port: 5173,
      fs: { allow: [".."] },
      proxy: { "/api": "http://localhost:3001" },
    },
  };
});
