# Ikid with nothing to install — the plan

**Goal:** a non-technical person opens Ikid on their phone or computer and uses
it. No terminal, no npm, no Docker, no account on anyone's server. Their data
stays on their device.

**Status (December 2026):** most of the machinery is built on the
`browser-app` branch (not merged). It is **not safe for real data yet**. This
plan says what to fix, in what order, and which decisions the owner has to make.

It merges three reviews of the branch, done in parallel by a product agent, a
design/UX agent (using the repo's `impeccable` skill, on desktop, iPhone and
Android in a real browser) and an engineering agent. The full reports, with
screenshots and reproduction tests, are in
[`reviews/2026-12-no-install-app/`](reviews/2026-12-no-install-app/):
[product](reviews/2026-12-no-install-app/product.md) ·
[design/UX](reviews/2026-12-no-install-app/design-ux.md) ·
[engineering](reviews/2026-12-no-install-app/engineering.md).

---

## The approach

Ikid's browser build already runs the **whole app inside the browser tab**: the
same pages, and the same import parser, categoriser and money maths as the
server, reached through `client/src/demo/`. The `browser-app` branch adds:

- IndexedDB storage
- "Start with my own data"
- CSV/PDF import read in the tab
- backup and restore in the same format as an installed copy

So the no-install Ikid is a **static website that keeps your data in your
browser**:

| Where             | How someone gets it                                                  | Where the data lives         |
| ----------------- | -------------------------------------------------------------------- | ---------------------------- |
| Phone             | Open the link → **Add to Home Screen** (iOS) / **Install** (Android) | That phone's browser storage |
| Computer          | Open the link → Chrome/Edge **Install app** (or just a tab)          | That browser's storage       |
| Either, privately | Optional **App lock**: an unlock phrase encrypts what's stored       | Same, encrypted              |

The host serves code only. It never receives a transaction. The installed
copies (npm, Docker, desktop) stay as they are, for people who want a database
file on disk.

---

## What the team found

**Works today, verified in a real browser:**

- Start fresh.
- Import a CSV in the tab.
- Data survives a reload.
- Backup downloads, and restore with replace-all works.
- The privacy wording at the point of import is good.
- Lint and both builds pass. All 790 tests pass, once the Prisma client is generated.

**Blocks real use — data safety (reproduced by engineering):**

1. **An update can silently wipe someone's data.** A saved snapshot with a
   different `SNAPSHOT_VERSION`, or any read error, is treated as "no data". The
   sample data is then generated _and saved over it_
   (`client/src/demo/store.ts`, `loadSnapshot`/`ready()`).
2. **Backups leave things out.** They drop investment quarters, investment
   account types and merchant merge aliases (`exportService.ts`,
   `client/src/demo/backup.ts`). This affects installed copies too.
3. **Replace-all restore leaves orphaned investment quarters** (`backup.ts`).
4. **The browser fingerprints transactions differently from an install**, so
   duplicates aren't caught. The browser uses a placeholder hash, not SHA-256
   (`client/src/demo/node-crypto-shim.ts`). Move a backup between the two,
   re-import the same statement, and the transactions are counted twice.
5. Two tabs saving at once: the last one silently wins.
6. The storage names are fixed strings. A future `/app/` would share data with
   `/demo/`. And every `damare42.github.io/*` project is **one browser origin**,
   so another repo's Pages site could read the data.

**Blocks real use — a newcomer can't find their way (design/UX):**

1. The landing page tells people their own data needs "an install on your own
   machine" and `npm run dev`. They will leave.
2. First open drops you on a dense dashboard of made-up numbers. The way to
   your own data is a 24 px button.
3. The first import produced a **92 % savings rate**: rent paid by Zelle counted
   as a transfer, common shops came in uncategorised, and nothing pointed at
   what to fix.
4. On a phone, the transaction and import-review tables are 995 px wide in a
   338 px screen.
5. Settings, once you're on your own data:
   - it still says "demo";
   - it offers a password form that then refuses;
   - backup is the last card, below 190 rules.
6. Dialogs can't be closed with Escape and don't keep keyboard focus inside
   them. Many phone tap targets are under 44 px.

**Product traps to design around:**

- **iPhone:** a Home Screen app has its _own_ storage, separate from Safari. So
  install first, then add data, or data entered in Safari won't be there.
  Safari also clears storage for sites that aren't installed after 7 days of
  not visiting. Installing is a safety step, not a nicety.
- **Data loss is a bigger risk than snooping** for this audience. Backups come
  before encryption.

---

## Decisions (where the agents disagreed, or the manager chose)

| Question                                                                            | Decision                                                                        | Why                                                                                                                                                 |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lock at first launch? (first proposal)                                              | **No.** App lock is optional, offered _after_ the first import                  | Product: a lock before there's anything to protect is friction. And a forgotten phrase with no backup is total loss.                                |
| Call it "login"?                                                                    | **No.** "App lock", "Unlock phrase", "Recovery code"                            | Nothing is logged into. It's a lock on this device.                                                                                                 |
| Sign in with fingerprint/face, automatic folder backups, phone↔phone pairing in v1? | **Later (v1.1+)**. Pairing cut. Called "Move to another device", never "sync".  | Biometrics and folder backups only work on some browsers. Pairing needs a relay server.                                                             |
| Storage model                                                                       | **Keep** one IndexedDB snapshot of the whole store                              | 10 years × 150 tx/month ≈ 5.5 MB, ~31 ms to copy (≈150 ms on a phone). sqlite-wasm would mean rewriting the in-browser API for no user benefit yet. |
| Merge `browser-app` as is?                                                          | **No.** Split into 4 PRs at the existing commit boundaries, each with its fixes | It mixes unrelated investment features with the browser work. Cherry-picking just the browser commits conflicts.                                    |
| If the lock is on, are backups encrypted?                                           | **Yes** (with a documented format in `EXPORT-FORMAT.md`)                        | A plain backup in iCloud would make the lock meaningless.                                                                                           |
| Where real data lives                                                               | **Its own origin**, never `damare42.github.io`                                  | Pages project sites share one origin. **Needs the owner's call**: see below.                                                                        |

---

## The plan

Each numbered item is about one PR. Files and tests for each are in the
[engineering report](reviews/2026-12-no-install-app/engineering.md#4-ordered-task-list-one-pr-each).

### Phase 0 — make the branch safe (before anyone keeps real data in it)

**Done (December 2026).** Items 1–5 are on `claude/exciting-cannon-7zrs5p`,
each with tests that fail on the old code. Found along the way and fixed: a
new profile in the installed app inherited the previous profile's
investments. Small leftovers, deliberately not fixed yet:

- ~~`GET /api/settings/export` records the last-backup time with a save that
  bypasses the two-tab check; if it collides, that timestamp can be dropped.~~
  Fixed with Phase 1 item 9: the export now runs as a change.
- Pages don't refetch on `ikid:data-changed`, so after another tab's change a
  screen can stay stale until Refresh or the next navigation.
- The Web Lock name `ikid-write` is a fixed string, like the database and
  channel names; item 12 namespaces it.
- In the browser, manual entries get random keys rather than content hashes,
  so they never count as duplicates there (the server's do).
- Browser backups don't carry which transactions a tag is on (the browser
  has no per-transaction tags).

1. **Never overwrite data the app can't read.**
   - `loadSnapshot` reports absent / ok / older / newer / error.
   - Older snapshots get a migration.
   - Newer or unreadable ones open **read-only, with a banner**. Never regenerate over them.
2. **Real SHA-256 in the browser**, plus a migration that re-fingerprints
   stored transactions, and a test that the browser and the server match.
3. **Complete backups:** quarters, account types and aliases. Replace-all clears
   every table. Add a full round-trip test (browser ↔ install).
4. **Two-tab safety:** a generation check plus a Web Lock around saves, and a
   "changed in another tab — reloaded" notice.
5. **Test hygiene:** `npm test` works on a fresh checkout, and the build
   verifier fails on `node:` imports.

### Phase 1 — land it, split, and make the first ten minutes work

**Done (December 2026).** Items 7–11 are built, in the order 10 → 7 → 8 → 9 → 11
from the [build specs](reviews/2026-12-no-install-app/phase1-specs.md), then
re-checked twice by the design agent
([re-check](reviews/2026-12-no-install-app/design-ux-recheck.md),
[final](reviews/2026-12-no-install-app/design-ux-final.md)). Fixed after the
re-checks: a statement imported under a different account (or none) was
counted twice; a typed account name was dropped; the Planner planned on $0
after a first import. Final verdict: **ready for the 5–8 person test.**

Item 6 changed: `browser-app` was merged whole into the working branch, and
every fix is its own commit on top, so it can still be reviewed in pieces or
split into PRs at the owner's choice.

Known and deliberately left for later: merchant names can be messy
("Rent Payment Zelle TO"); in the installed app two Settings file buttons
can't be reached by keyboard; Transactions still uses `window.confirm` for
bulk delete; some 12 px grey captions are below 4.5:1 contrast; the add
form's fields lack programmatic labels. See the final design check for the
full minor list.

6. Merge as 4 stacked PRs (transactions/merchants → browser storage+import+backup
   → month fix+zod → investments), with Phase 0 fixes in the PR they belong to.
7. **Welcome screen** on the first visit, with three choices:
   **Try with sample data** · **Start with my own** · **I have a backup file**.
   Remember the choice.
   - Rewrite the landing copy: no `npm` and no "install on your machine" for
     the browser path.
8. **First import that's right:**
   - Better default rules: rent via Zelle, savings transfers, common grocers and utilities.
   - Let the import dialog create an account.
   - Afterwards, show a "check these N" list of uncategorised and transfer rows
     before the dashboard.
9. **"Keep it safe" step right after the first import:** make the first backup,
   ask the browser to keep the data permanently (`navigator.storage.persist()`),
   and remind every 7–14 days and after each import (not 30).
10. **Phone layouts:**
    - transactions and import review as cards, not wide tables;
    - 44 px tap targets;
    - `Modal` gets `role="dialog"`, a focus trap and Escape;
    - the drop zone can be reached by keyboard.
11. **Settings for a browser user:**
    - no "demo" wording, no password form that refuses;
    - **Backup & restore** moves to the top;
    - a **"Where is my data?"** panel;
    - real dialogs instead of `confirm()`;
    - success messages in green, in view, with no "please reload".

### Phase 2 — the installable app (needs the domain decision)

12. A separate storage namespace per build: the database, the cross-tab
    channel and the service-worker cache.
13. An **`app` build mode**:
    - installable (manifest + service worker), starts empty, its own build verifier;
    - deployed by `pages.yml` to the app origin;
    - the demo becomes in-memory again (so nobody keeps real data in the demo).
14. **Strict CSP** and service-worker hardening:
    - no third-party anything;
    - pdf.js precached so PDFs import offline;
    - an update is applied only when the user accepts it.

    **Done (December 2026).** The app and the demo carry a meta
    Content-Security-Policy with nothing beyond `'self'` (and `data:` for the
    favicon); the build verifiers check it and that the page has no inline
    code. The service worker installs every built file, the pdf.js worker
    included, and serves the version it holds until **Update now**.
15. **Install prompt**, after the first import:
    - Chrome, Edge and Android: the real **Install** button;
    - iOS: a short "Share → Add to Home Screen" illustration, with the reason
      ("so Safari doesn't clear it").
    - On iOS the welcome screen offers "install first" _before_ data goes in.

    **Done (December 2026).** After the first import the app shows **Keep
    Ikid one tap away**: Chrome, Edge and Android get **Install** (the held
    `beforeinstallprompt`), iOS gets Share → Add to Home Screen pictograms,
    the reason, and how to move the data across with a backup file. The iOS
    welcome screen offers it first. Asked at most twice (again only after an
    import a week or more after **Not now**), never beside the backup
    reminder, never when installed, and only in the `app` build. Rules in
    `client/src/lib/installPrompt.ts`; screenshots in
    `docs/reviews/2026-12-no-install-app/shots-install/`.
16. ~~**Moving people over**~~ — not needed. Keeping your own data in the
    demo only ever existed on the unreleased Phase 0–2 branch; the published
    demo never stored anything, so nobody has data at the old address. (The
    move is still possible by hand: Backup in one, Restore in the other.)

### Phase 3 — App lock

Spec, journeys, wording and the ordered build list: [`reviews/2026-12-no-install-app/phase3-spec.md`](reviews/2026-12-no-install-app/phase3-spec.md). To be built after the 5–8 person test of Phases 0–2.

17. **Encryption at rest**, as a wrapper around the existing `PersistBackend`
    in `persist.ts`:
    - PBKDF2-SHA256 (≥600k iterations) derives a key, which wraps a random data key;
    - AES-GCM with a fresh IV on every save;
    - saves are flushed before locking;
    - auto-lock when idle.
    - Depends on item 1: otherwise a wrong phrase looks like "no data" and gets overwritten.

    **Done (December 2026).** `server/src/services/lockCore.ts` (PBKDF2-SHA256
    at 600k, AES-KW slots for the phrase and the recovery code, AES-GCM with a
    fresh IV and the header authenticated) behind `encryptedBackend` in
    `persist.ts`. A locked record is stored data: never the welcome screen,
    never written over. Lock now and auto-lock (5 / 15 / 60 minutes, checked
    by the clock too) save the last change first.
18. **Turning it on:** choose an unlock phrase, then **confirm the recovery
    code** before the lock is turned on. The unlock screen has a "Forgot it?
    Restore from a backup" path. Mock-up: design report, _Proposed: first run,
    unlock and install_.

    **Done (December 2026).** Settings → **App lock**: explainer, phrase
    twice, the recovery code (download, print, copy), the last 4 typed back,
    then on, each change checked and put back if it fails. The lock screen,
    **Forgot it?** (recovery code, restore a backup, start over with the
    locked data kept aside), change phrase, turn off, and **What App lock
    doesn't do**. A script for testing it is in `docs/USER-TEST.md` section 8.
19. **Encrypted backup files** when the lock is on. Format documented in
    `docs/EXPORT-FORMAT.md`, restorable by an install.

    **Done (December 2026).** With the lock on, every backup is a locked
    backup (`ikid-export-locked`, `…-locked.json`) that opens with the phrase
    it was saved under or the recovery code. It is opened in the page: the
    browser app restores it and, where the lock was off, takes on the same
    lock; the installed app sends only the plain export to its server, which
    refuses a raw locked file with a 400.

### Later

- Unlock with fingerprint/face (WebAuthn PRF).
- Automatic backup into a folder you choose (Chromium desktop: File System Access).
- "Move to another device" guide.
- Signed desktop app / store wrapper (Capacitor) if people ask for it.

---

## Needs the owner's decision

1. **The app's address.** Real data needs its own origin. Options:
   - **`app.<your-domain>`**, already reserved in
     [ONLINE-PLAN.md](ONLINE-PLAN.md); needs a domain and a DNS record;
   - a second GitHub account/organisation's `*.github.io`, which is free but looks odd.

   Phase 2 can't ship without this.

2. **App lock in the first release, or right after?** The team recommends right
   after: ship Phases 0–2, then 3.

## Release bar (no telemetry needed)

- 5–8 non-technical testers in a moderated session: ≥ 80 % get from
  "open the link" → install → first import → first backup in under 10 minutes
  without help, and 100 % can restore that backup on a second device.
- Automated: old snapshots load after every `SNAPSHOT_VERSION` bump with zero
  rows lost, and a browser ↔ install backup round-trip is exact.
- Zero issues labelled `lost-data`.

---

## How this was produced, and how to do it again

The specialists are saved as reusable agents in `.claude/agents/`:

| Agent                  | Role                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `product-manager`      | journeys, scope, wording, trust risks; writes a spec                                                      |
| `ux-designer`          | runs the app in a real browser (desktop + phones) with the `impeccable` skill; ranked findings with fixes |
| `engineering-reviewer` | builds, tests, reproduces bugs, reviews architecture; writes an ordered PR list                           |
| `feature-builder`      | implements **one** item from a plan on its own branch, with tests, and nothing more                       |

For a significant feature, the main session acts as manager:

1. Run the three reviewers in parallel. They read and test only, and each writes a report.
2. Check their strongest claims against the code.
3. Settle disagreements in a plan like this one.
4. Hand numbered items to `feature-builder` one at a time.
5. Re-run `ux-designer` on the result before it ships.
