# Engineering report: `browser-app` branch (18 commits ahead of origin/main)

Reviewed: branch `browser-app` at b5f7bf9. Nothing in the repo was modified. Repro tests are in [`repro/`](repro/) (drop them into `server/src/tests/` on that branch to run).

## 1. Merge-readiness

| Step | Result |
|---|---|
| `npm run lint` | **PASS** (0 warnings) |
| `npm test` (fresh checkout, no `prisma generate`) | **FAIL**: `month-boundaries.test.ts` throws "@prisma/client did not initialize yet". 36 other Prisma tests **skip silently** |
| `npm test` after `npm run build` (which generates the Prisma client) | **PASS**: 42 files, 790 tests |
| `npm run build` (prisma generate, server tsc, client `tsc --noEmit` and vite) | **PASS**. Main chunk is 900 KB (warning only) |
| `npm run build:demo` and verifier | **PASS**: all 6 checks ok. The pdf.js worker (1.37 MB .mjs) is emitted as a separate lazy asset |
| Schema upgrade (main schema → branch schema via `prisma db push`, no `--accept-data-loss`) | **PASS** on a temp DB. All changes are additive: 2 new tables and 1 nullable column |

CI runs `db:setup` before `npm test`, so CI is green. The local test failure is a dev-experience issue: either make `month-boundaries` skip like the other Prisma tests, or add a `pretest` step that generates the client.

## 2. Findings (ranked)

**C1 (CRITICAL, reproduced). A snapshot this build can't load is silently replaced by the demo world.** In `client/src/demo/store.ts`, `loadSnapshot()` (around line 263) returns `null` in three cases: `version !== SNAPSHOT_VERSION`, a missing `store`, and any thrown read error. `ready()` (around line 330) treats `null` as "first visit". It runs `generate()` and then `scheduleSave()`, which overwrites the user's real snapshot with invented data stamped with the current version. My repro: start-own → add a goal → set the stored version to 2 → reload. The goal is gone, and the backend now holds the demo goals at version 1. Three things trigger this:
- (a) any future `SNAPSHOT_VERSION` bump;
- (b) an **older cached build** (offline, or the service worker serving the old shell) opening data written by a newer build;
- (c) a transient IndexedDB error. Safari's "UnknownError" and the `onblocked` reject in `persist.ts:71` are both known causes.

Fix: tell apart *absent*, *older* (migrate), *newer* (refuse and go read-only) and *unreadable* (go read-only and show an error). Never write over a record you failed to read. Add a migrations table keyed by version.

**C2 (HIGH, reproduced). Backups lose investment data, and the "lossless" claim is false.** `server/src/services/exportService.ts:98` (`assetSchema`) and `client/src/demo/backup.ts:33-117` (`rawSnapshot`) have no `investmentQuarter`, no `Asset.accountType` and no `merchantAlias`. These were all added on this branch. In my repro the demo world had 12 quarters and 2 typed accounts; after export → restore it had 0 and 0. Merchant merges are also lost, so merged shops split again on the next import. This affects the server export too. For a browser-only user the export is *the* backup, so this is data loss. Fix: bump the export format version, add the three fields to the schema, to `toExportDocument`, to `backupRestore.importExport` and to the browser `restore`, and add a round-trip test that compares whole stores.

**C3 (HIGH, reproduced). Restore with `replace` leaves orphaned quarters.** `backup.ts:143` `TABLES_CLEARED_BY_REPLACE` omits `investmentQuarter`. A replace over the demo kept all 12 quarter rows, and all 12 pointed at deleted assets. The server side is safe because Prisma cascades the delete. Fix: add the table to the list, and also clear `setting` rows other than the export key (this part is already done).

**C4 (HIGH, traced). Browser transaction hashes aren't SHA-256, so duplicate detection breaks across builds.** `vite.config.ts` aliases `node:crypto` to `client/src/demo/node-crypto-shim.ts`, which is FNV/xorshift. Its own header says this is acceptable because "the demo has no real data", which is no longer true. A backup from the browser restored into an install (or the other way round), followed by re-importing the same statement, produces hashes that never match. The result is silent double-counted transactions. Tests don't catch it because Vitest uses real `node:crypto`. Fix: use a synchronous pure-JS SHA-256 (e.g. `@noble/hashes/sha256`, about 5 KB) behind the shim, plus a snapshot migration that recomputes stored hashes and keeps the `:dup-…` suffixes. A related pre-existing issue: the hash includes the local numeric `accountId`, so hashes from different installs never match anyway. Consider hashing the account *name*.

**M1 (MEDIUM, traced). Multi-tab conflicts resolve as last-writer-wins with no check.** `store.ts` `ready()` only reloads when the BroadcastChannel flag is set *and* the tab has no pending save. Two tabs that edit within the 250 ms debounce or the write window lose one tab's changes silently. Where BroadcastChannel is missing (Safari before 15.4), a stale tab overwrites newer data with no detection at all. Fix: store a monotonically increasing `generation` in the record. In the same `readwrite` transaction, read the current generation and abort if it is newer than the one this tab loaded. Hold a Web Lock (`navigator.locks.request("ikid-write")`) around saves.

**M2 (MEDIUM, design). The demo and a future `/app/` would share storage.** `DB_NAME="ikid"` (`persist.ts:56`), the BroadcastChannel name `"ikid-store"` and the SW cache name `"ikid-shell-v1"` are constants. GitHub Pages serves every `damare42.github.io/*` project from **one origin**. That means /demo/ and /app/ would read and overwrite the same IndexedDB record. It also means *any other repo published to that user's Pages site* can read the database and listen on the channel. Both are blockers for real data; see 3c.

**M3 (MEDIUM, traced).** The Snapshot holds live `store` objects (`store.ts` `writeNow`). That is fine for structured clone, but encryption will need explicit serialization (see 3b). Also, `persist.ts` comment and `node-crypto-shim.ts` header now state false premises ("demo has no real data").

**L1.** The pdf.js worker and `pdf-*.js` aren't precached by `sw.js`. Offline, the first PDF import fails. Add both to the precache list, or prefetch them after install.

**L2.** `sw.js` cache-first assets are never pruned until `CACHE` is bumped, so old hashed chunks accumulate. The cache name is also shared across scopes (see M2).

**L3.** `imports.ts:173` decodes CSV as UTF-8 only, so Windows-1252 bank exports produce garbled text. The server does the same.

**L4 (pre-existing, mirrored).** Preview hashes with the extracted merchant, but commit hashes with the user-edited merchant (`imports.ts:233-235`, `importService.ts:94-98`). A re-import of a statement whose merchants were edited isn't flagged in preview.

**Checked and found OK:**
- Code-sharing boundary: no Prisma, `node:` or `fs` code in `site/demo/assets` (a match for "express" was the word "expression"; `require("util")` is lodash's guarded probe). Still worth extending the verifier to fail on any `node:` specifier.
- PDF loading: lazy `?url` worker from the same origin, `isEvalSupported:false`, pdfjs 4.10 (past CVE-2024-4367).
- Restore validates with zod before mutating anything.
- Reset and load-demo are refused server-side when the store holds the user's own data.
- Import is refused while demo data is loaded.

## 3. Architecture for next steps

**(a) Storage model.** I measured a synthetic 10 years × 150 tx/month = 18,000 transactions with realistic fields (64-char hash, description, 3 dates). V8-serialized it is **~5.5 MB** (JSON ~7 MB). One `structuredClone` takes **~31 ms** on this server. Expect roughly 100–150 ms of main-thread time per save on a mid-range phone. That is acceptable at a 250 ms debounce. Recommendation: **keep the whole-store single record.** It is atomic, makes encryption trivial (one blob), and the entire in-browser API is built on in-memory arrays. sqlite-wasm/OPFS would be a rewrite of `client/src/demo/*`, adds ~1 MB of wasm and a worker, and makes encryption harder (SQLCipher-wasm or page-level). Revisit only if snapshots pass ~20 MB. Even then the cheaper step is to split the record per table or per year, not to move to SQLite.

Separately, the in-memory `find` is O(n) and is worth indexing before persistence becomes the bottleneck. Two more points: call `navigator.storage.persist()` early, not only after the first save. Safari evicts script-writable storage after 7 days without interaction for **non-installed** sites, which is a strong reason to push installation, plus the automatic file backups.

**(b) Encryption.** The clean seam is `PersistBackend` (`persist.ts:44`): `encryptedBackend(inner, keyring)` wraps `indexedDbBackend`. The stored record becomes a plaintext envelope `{format, envVersion, kdf:{alg,iter,salt}, wrappedDEK, iv, generation, ciphertext}`, with the snapshot version *inside* the ciphertext and the envelope header bound as AES-GCM AAD. Pitfalls:
- **Serialization.** Ciphertext needs bytes, so JSON with a Date reviver (or tagged dates) replaces structured clone. Budget ~40 ms for stringify plus AES-GCM on 6 MB. Consider CompressionStream gzip first (finance text compresses roughly 5×).
- **KDF.** WebCrypto has no Argon2. Use PBKDF2-SHA256 with ≥600k iterations (OWASP), store the salt, and keep iterations in the envelope so they can be raised later. Or use argon2id-wasm.
- **Key hierarchy.** Derive a KEK from the passphrase that wraps a random 256-bit DEK, so a passphrase change re-wraps the DEK instead of re-encrypting. This also enables an optional recovery key. Keep keys as non-extractable `CryptoKey`.
- **IV.** A fresh random 96-bit IV on **every** save; never derive it from a counter that resets per tab. Random IVs under one DEK are fine far below 2³² saves.
- **Lock UX vs the debounced save.** Lock must `await flush()` *before* dropping the key, and the save path must refuse to write plaintext when no key is present. Auto-lock on idle and on `pagehide` in installed mode. The C1 fix is a prerequisite: a wrong passphrase or a locked store must never look like "no snapshot".
- **Multiple tabs.** Each tab unlocks independently. A `CryptoKey` *can* be posted over BroadcastChannel, but on the shared `github.io` origin other sites could listen, so don't. Use the generation check (M1) so a re-locked or stale tab can't clobber newer data.
- **Encrypted export.** Offer an encrypted backup (the same envelope as a file). Automatic backups via the File System Access API work on Chromium desktop only. Mobile and Safari need a download or share-sheet fallback.

**(c) `/app/` build alongside `/demo/`.**
- **Vite config.** Add a mode `app` in `client/vite.config.ts`: `base: ${siteConfig.base}app/`, `@demo` resolved to `src/demo/index.ts`, the font-stripping plugin (without stripping the manifest), and define `VITE_IKID_STORAGE_NS` as `"ikid-app"` vs `"ikid-demo"`.
- **Namespacing.** That namespace goes into `DB_NAME` and the channel name in `persist.ts`/`store.ts`, and into the cache name in `sw.js` (pass it as `sw.js?ns=` or generate the SW at build time).
- **App startup.** The app opens on an empty store, with demo data as an explicit opt-in. The demo should stay ephemeral, using a memory backend or `sessionStorage`, so nobody mistakes it for the app.
- **CSP.** Add a strict meta CSP to the app: `default-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'`. Pages can't set headers.
- **Scripts and deploy.**
  - Add `scripts/verify-app-build.mjs`: manifest present with `scope`/`start_url` under /app/, no third-party URLs, no `node:` imports, CSP present, SW present.
  - Add an `npm run build:app` script and a step in `pages.yml`, and gitignore `site/app/`.
- **Origin.** Strongly recommend a **dedicated origin** for /app/ (custom domain or subdomain) before real data lands there, because of M2. If it has to stay on github.io, document the risk and namespace everything.

**(d) Split the branch.** Yes. The commits are already ordered in coherent groups, so stacked PRs need no rewriting:
1. `10837f3..6a1fd73`: bulk edit, delete/duplicates/undo, row menu, merchant aliases (server and UI).
2. `fd8e8ca..febe17b`: browser persistence, start-own, import, backup. This depends on #1 (`merchantAlias`, `merchantCore`). At `febe17b` the lockfile pins zod 3.25, so it should build independently.
3. `84b6394..21ef2ff`: month-boundary fix, demo test fix, zod v4.
4. `b30014b..b5f7bf9`: investments, quarters and RSUs. **C2 and C3 must be fixed in this PR**, because it introduces the tables the backup misses.

Cherry-picking only the browser commits onto main conflicts (CHANGELOG, and the dependency on #1), so branch at the commit boundaries rather than reorder. Fix C1 and C4 in PR 2 before it merges. Users already have data in the live demo's IndexedDB, so C1 is a live risk today.

## 4. Ordered task list (one PR each)

1. **Safe load paths.** In `persist.ts` and `store.ts`, make `loadSnapshot` return `{kind:"absent"|"ok"|"older"|"newer"|"error"}`. Add a migrations map and read-only mode for newer or error, with a UI banner in `DemoBanner.tsx`. Never auto-generate over an existing record. Tests: extend `browser-persist.test.ts` with version bump, newer, throwing backend.
2. **Real SHA-256 in the browser.** Replace `node-crypto-shim.ts` with `@noble/hashes`. Add a snapshot migration (v1→v2) that rehashes stored transactions. Test that hash parity holds with `server/src/services/dedupe.ts`.
3. **Complete the backups.** Bump the export format. Add quarters, accountType and aliases to `exportService.ts`, `backupRestore.ts` and `client/src/demo/backup.ts`. Add `investmentQuarter` (and `merchantAlias`) to replace. Add a whole-store round-trip test in `browser-backup.test.ts` and a server test.
4. **Write conflict detection.** `generation` CAS in `persist.ts`, a Web Lock around save, and "data changed in another tab, reloaded" UX.
5. **Test hygiene.** `month-boundaries.test.ts` should skip like the others, or add `pretest: prisma generate`. Extend `verify-demo-build.mjs` to fail on `node:` specifiers.
6. **Storage namespace.** Add a `VITE_IKID_STORAGE_NS` define, used in `persist.ts` (`DB_NAME`), `store.ts` (channel) and `sw.js` (cache name).
7. **`/app/` build.** Add mode `app` in `vite.config.ts`, `build:app` in `client/package.json` and the root `package.json`, `scripts/verify-app-build.mjs`, a `pages.yml` step, a `.gitignore` entry, and an empty-start default. Make the demo ephemeral.
8. **CSP and SW hardening.** Meta CSP in `index.html` (app mode). Precache the pdf.js worker. Prune stale assets on activate.
9. **Encryption at rest.** Add `client/src/demo/crypto.ts` (KDF, KEK/DEK, AES-GCM envelope) and `encryptedBackend` in `persist.ts`. Add unlock/lock UI (new `LockScreen.tsx`) and passphrase change. Tests run with Node WebCrypto.
10. **Encrypted and automatic backups.** Encrypted export option in `browserBackup.ts`. File System Access auto-backup (Chromium), with a reminder and download fallback elsewhere.
11. **Early durable storage and an install prompt.** Ask for `navigator.storage.persist()` at onboarding, and show an install nudge on iOS (because of the 7-day eviction).
12. **Dedicated origin.** Custom domain or subdomain for /app/ (`site.config.json`, `docs/CUSTOM-DOMAIN.md`). This needs the owner's decision and DNS.
