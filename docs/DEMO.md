# The hosted demo, and Ikid in a browser

**Live at [www.moneychecked.com/demo/](https://www.moneychecked.com/demo/)**
(the demo) **and [www.moneychecked.com/app/](https://www.moneychecked.com/app/)** (the app)

Nobody installs a personal finance app to evaluate it. The demo is the real
application, running on two years of invented data, entirely inside the
visitor's browser — no server, no account, no upload.

The same in-browser build also ships as **the app**: Ikid for someone's own
money, with nothing to install and nothing uploaded. Both are built from this
client and served from one origin:

| | Demo (`<base>demo/`) | App (`<base>app/`) |
| --- | --- | --- |
| Build | `npm run build:demo` → `site/demo/` | `npm run build:app` → `site/app/` |
| Starts on | sample data, straight away | the welcome screen (own data, sample, or a backup) |
| Keeps anything | **no** — in memory; reload starts it over | yes, in this browser's IndexedDB |
| Own data, restore | never offered; refused if asked; points to the app | yes |
| Installable | no manifest | yes, manifest scoped to `<base>app/` |
| Storage names | `ikid-demo…` | `ikid-app…` |

`<base>` comes from `site.config.json`. The landing page's **Use Ikid** goes to
the app and **Try the demo** to the demo.

### Why the names are namespaced

Browser storage is shared per origin, not per path. Without separate names the
demo and the app would share one IndexedDB database, one BroadcastChannel (a
save in one would tell tabs of the other to reload), one Web Lock, and one
Cache Storage — where each service worker deleted the other's cached shell on
activate. So every name comes from one place,
`server/src/services/storageNamespace.ts`, via `client/src/lib/build.ts`: the
database, the cross-tab channel, the write lock, the worker's cache (the page
registers `sw.js?ns=<namespace>`, and the worker clears only its own old
caches) and every localStorage/sessionStorage key. The installed app keeps the
plain `ikid` namespace, so its saved theme is where it was. A test scans
`client/src` for any storage name written by hand.

### Why the demo keeps nothing

It used to save to IndexedDB and offer "Start with my own data", which made it
a second, unmarked place to keep real finances — one with no install, sharing
an origin with the real thing. Now the demo is sample data in memory, as it
was before the browser app existed: the build flag (`__IKID_BUILD__ = "demo"`)
means the store never creates a storage backend, so the IndexedDB code isn't
even in the bundle (the verifier checks). Where it would have offered a fresh
start or a restore, it says **Use Ikid with your own data →** and links to the
app. `start-own` and backup restore are refused by the in-browser API too.

## The one idea

It is not a demo build of the UI. Every page, hook, component and chart is the
shipping one, unmodified. A single branch in `client/src/lib/api.ts` sends
requests to an in-browser router instead of `fetch`:

```
client/src/demo/
  store.ts     in-memory tables + the seeding pass, saved after every change
  persist.ts   IndexedDB snapshot: load on start, save, versioning
  imports.ts   CSV/PDF statement import, parsed in the tab (pdf.js for PDFs)
  backup.ts    lossless JSON export + restore (merge/replace), same format as an install
  router.ts    "METHOD /api/path" → handler
  data.ts      query helpers (what the repository layer does on the server)
  core.ts      transactions, categories, budgets, goals, settings, imports
  analytics.ts the dashboard, trends and breakdowns
  planning.ts  net worth, bills, reconcile, calculators, retirement, planner
  stubs.ts     what genuinely can't work offline, and why
```

A demo that forked the UI would stop being evidence that the app works, which
is the only reason to have one.

## Why it can't quietly drift from the product

Three deliberate choices, in order of how much they matter:

1. **The dataset is built by `loadDemoInto()`** — the same function the
   installed app uses for its own demo mode — against an object satisfying the
   same `DemoDb` interface it normally gets from Prisma. The generator and the
   demo are the same code.
2. **The engines are shared, not reimplemented.** `finmath`, `retirement`,
   `debtPayoff`, `goalMath`, `scenarios`, `billsCore` and `reconcileCore` are
   pure TypeScript and run unchanged in a browser, reached through the
   `@engine` alias. Calculators, bills, reconciliation and the planner compute
   with the server's arithmetic. When something the demo needs turns out to
   live in a Prisma-importing service, it moves into the engine rather than
   getting copied: `runScenario`, `statsFromSeries`, `profileAverages` and
   `fallbackReply` were all lifted out of `plannerService` for that reason, and
   the server now imports them back.
3. **`analyticsTypes.ts` owns the accounting conventions** — the four
   predicates deciding what counts as income, spending, a transfer and an
   investment. The demo imports them rather than restating them. A drifting
   copy of *those* is what would make the demo disagree with the product about
   the only thing it exists to demonstrate.

## The app remembers

Everything in this section is the app. The demo keeps nothing (above).

Changes are saved to this browser's IndexedDB after every request that can
change data (debounced into one write, flushed when the tab is hidden), and
loaded on the next visit — so a goal added yesterday is still there today. The
generator only runs when someone picks **Try with sample data** and on
**↺ Start the sample over**. Nothing is sent
anywhere; the data lives in this browser for this site.

- **One whole-store snapshot**, so a save is atomic.
- **Versioned** (`SNAPSHOT_VERSION`), and **saved data is never written over
  because this page can't use it.** On load the record is one of:
  - *nothing saved* — first visit: the welcome screen asks how to start, and
    nothing is saved until they choose.
  - *current version* — loaded.
  - *older version* — brought forward one step at a time by `MIGRATIONS` in
    `persist.ts` (keyed by the version a step starts from), loaded, and saved
    in the new shape. Bumping `SNAPSHOT_VERSION` means adding that step in the
    same change; a missing step counts as unreadable.
  - *newer version* (an old cached page opening data from a newer build), or
    *unreadable* (the read failed, the record is malformed, or a migration
    threw) — nothing is loaded and nothing is saved. The page opens empty and
    **read-only**: every change through the in-browser API is refused with a
    409 and a plain explanation, and so are reset, start-with-my-own-data,
    load-demo, restore and backup download. The banner says what happened and
    offers **Reload** — which picks up an update, or retries a read that
    failed for a passing reason. There is deliberately no "start over" there.
- **Never over another tab's save.** Each snapshot carries a `generation`,
  one higher per save (a snapshot from before this counts as 0). A save is a
  compare-and-set in one IndexedDB readwrite transaction: if the stored
  generation isn't the one this tab loaded or last wrote, nothing is written.
  Saves also hold a Web Lock (`ikid-app-write`) where the browser has one; the
  check is enough on its own where it doesn't. A cheap index on `generation`
  (database version 2) means the check never reads the whole store.
  - **Before every change** the tab compares the stored generation with its
    own and, if another tab has saved since, loads that first — so a stale tab
    is caught even without BroadcastChannel (Safari before 15.4).
    BroadcastChannel, where there is one, also makes reads pick it up.
  - **Two tabs saving at the same moment:** the second save is refused, that
    tab reloads the newer data, and its banner says so. Its own change from
    that moment is not re-applied (replaying a request against data another
    tab changed could edit the wrong row), so the banner says plainly that the
    last change couldn't be kept and should be made again. A reset or
    start-with-my-own-data that loses the race is refused with the same
    explanation.
  - An older cached page asks for database version 1, fails to open it, and
    goes read-only rather than saving without the check.
- **Where storage is unavailable or a save fails** (private window, quota),
  the banner says changes aren't being kept. The session still works in memory.
- **Limits:** clearing site data deletes it, and a browser may evict it under
  disk pressure (we ask for durable storage once the first save lands).

## Your own data, and statements (the app)

**Start with my own data** (on the welcome screen, and from sample data in
the banner and the import dialog)
clears the generated world down to the default categories and rules — the
same starting point a fresh install has. From then on it's the visitor's own
Ikid, in their browser: the banner disappears, and reset/load-demo are refused
so nothing can regenerate over it.

Statement import works there for real. The file is read inside the tab — the
text for a CSV, pdf.js for a PDF — and never uploaded. Parsing, categorising,
merchant extraction and duplicate flagging are the server's own code
(`server/src/services/importCore.ts`, lifted out of importService for this);
only the commit is reimplemented against the in-memory tables. Merchant
aliases are kept too, so a merge stays merged on the next statement.

pdf.js (~1.4 MB worker) is fetched from the same site only when a PDF is
dropped. It can be slow on PDFs that embed a full TrueType font — ~18 s for a
macOS-generated test statement — so the dialog says so while it works.

## Backup

Browser storage is one "clear site data" away from gone, so the JSON export is
the browser version's backup, and it's the real one: the installed app's
lossless `ikid-export` document, built by the server's `toExportDocument` and
restored with the same merge/replace rules as `importExport`, validated by the
same `parseExportDocument`. A browser backup restores into an install and the
other way round. A test checks the round trip is exact.

When the browser holds the visitor's own transactions and hasn't produced a
backup in 30 days (or ever), a strip under the top bar says so with a
one-click download. The time of the last backup is a settings row that's kept
out of the export file, since it describes the browser rather than the data.
Restoring over the demo needs **replace all**; merging a backup into invented
data is refused.

## What the demo refuses to fake

The `.db` backup controls are hidden: there is no database file. Statement import refuses to mix a
real statement into the generated demo and offers a clean start instead. The planner's local-AI panel explains that Ollama runs on
your own machine and a web page can't reach it — while the deterministic
scenario engine still answers, because it's pure. Never a fake success, never
a silent failure.

The JSON export *does* work, because "your data is yours" is the product's
central claim and a demo that couldn't demonstrate it would be arguing against
itself.

## Building and previewing it

```bash
npm run build:demo      # → site/demo/, then scripts/verify-demo-build.mjs
npm run build:app       # → site/app/,  then scripts/verify-app-build.mjs
npm run build:site      # both — what the Pages workflow runs
npm run preview:site    # → http://localhost:4173/ (demo/ and app/), as Pages serves it
```

`preview:site` (`scripts/preview-site.mjs`) serves the whole `site/` directory
at the base path from `site.config.json`, so the landing page, the demo and the
app share one origin exactly as they do in production. Add `-- --host` to reach
it from a phone on the same Wi-Fi. `vite preview` serves only one build.

**Opening `site/demo/index.html` directly will not work**, and neither will
serving `site/` at a web root. The bundle's asset URLs are absolute, so they
depend on where the site is deployed: `/demo/assets/…` at
`www.moneychecked.com`, `/ikid/demo/assets/…` under the old GitHub Pages
project path.

That base comes from **`site.config.json`** at the repo root, which
`vite.config.ts` reads for the demo build and `verify-demo-build.mjs` reads to
check the output. One value, two readers — it used to be a `--base` flag in the
build script with the same string hardcoded again in the verifier and a third
time in the site's canonical URLs, and a wrong base doesn't error. It emits a
perfectly valid page whose every asset 404s. See
[CUSTOM-DOMAIN.md](CUSTOM-DOMAIN.md).

`preview:site` serves with the same base, which is the only local setup that
matches production.

That delegates to the `client` workspace and then runs
`scripts/verify-demo-build.mjs`. **The working directory matters**: Tailwind
resolves its config file and its content globs from the process CWD, so
building from the repo root produces a stylesheet with no utility classes and
an app that renders as a column of unstyled text. That shipped once. The
config now uses absolute globs and the script runs in the right directory, and
the verifier fails the build if the stylesheet comes out empty anyway.

The verifier checks what a visitor actually receives:

- utility classes are present in the CSS
- the generated dataset is in the bundle
- no server database code leaked in
- asset URLs match the deploy base from `site.config.json`
- the demo's storage namespace and never the app's, no IndexedDB, no manifest

`verify-app-build.mjs` checks the same things for the app, plus: the app's
namespace and never the demo's, IndexedDB present, no third-party URLs in
`index.html`, and a manifest whose `id`, `start_url` and `scope` are
`<base>app/` with its icons present.

It runs locally and in the Pages workflow, because "it compiled" and "it looks
right" are different questions.

## How it stays out of the installed app

By module resolution, not dead-code elimination. `@demo` points at the real
implementation only in a hosted build (`--mode demo` or `--mode app`) and at a throwing stub
otherwise. Relying on Vite folding away the branch was tried first and didn't
work — the dynamic import stayed reachable and the normal build failed trying
to bundle `node:crypto`. Resolution either works or fails loudly at build time.

Normal build: 687 modules. Demo build: 709.

Nothing the browser build imports needs `node:crypto`. The duplicate hash
(`services/dedupe.ts`) is SHA-256 from `@noble/hashes`, which is plain
JavaScript, so the browser and the server compute the same hash. Before this,
a stand-in hash that was not SHA-256 was aliased in for the demo. Snapshot
migration 1 → 2 (`src/demo/rehash.ts`) recomputes the hashes it stored.

## Tests

`server/src/tests/build-namespace.test.ts` pins the storage names per build,
scans `client/src` for hand-written ones, and loads the in-browser API as each
build: the demo never touches IndexedDB, opens on sample data, refuses own
data and forgets everything on reload; the app saves and asks first. Every
other browser test runs as the app (`server/src/tests/setup.ts`).

`server/src/tests/demo-api.test.ts` drives the same handlers the browser calls,
across every endpoint the client is known to request — a blank screen in a
marketing demo is worse than no demo.

That sweep is necessary and wasn't sufficient. It asserted each endpoint
returned something non-null, and `/api/planner/status` returned
`{ profile: "demo" }` — non-null, and the wrong shape. The Planner page fed
that string to `fmtMoney`, `undefined.toLocaleString` threw during render, and
the route came up blank while every test stayed green. So the planner now has
tests that check the *shape* and the *answer*: the profile is seven finite
numbers, "buy a house for $450k with 20% down" comes back with $103,500 upfront
and a 25-point projection that ends below the baseline, an unparseable question
returns the fallback rather than silence, and saved conversations round-trip. It also pins that the generated world
obeys the app's accounting invariants (net savings is exactly income minus
spending, the savings rate is plausible), that reconciliation's core identity
holds, and that the refusals above explain themselves.
