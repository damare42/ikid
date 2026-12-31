# Release checklist

What to run before tagging, and what "green" looks like. Everything below was
verified for **0.8.0** from a clean checkout (fresh `npm install`, no cached
build artifacts).

## Automated gates

```bash
npm install            # clean install
npm run db:setup       # generate client + push schema + seed
npm test               # server suite
npm run lint           # eslint, client + server
npm run build          # generate -> server typecheck -> client production build
npm run build:site     # browser app + demo into site/, each with its verifier
```

| Gate | 0.8.0 result | 0.7.0 result |
| --- | --- | --- |
| `npm test` | **1,344 passing**, 74 files | 754 passing, 42 files |
| server typecheck | clean | clean |
| client typecheck | clean | clean |
| `npm run lint` | 0 errors, 0 warnings | 0 errors |
| `npm run build` | client bundle built, 823 modules | 674 modules |
| `npm run build:site` | demo and app builds "look deployable" | — |
| committed data | none | none |

For 0.8.0 the manual smoke below was walked in a headless browser against
`npm start`. The server logged `Listening on 127.0.0.1` and `Auth: open`, and
it opened with no sign-up. A statement imported, and importing it again found
all 15 rows already in Ikid. Every page in the list loaded, Analytics had no
Recurring tab, Retirement asked for balances first, and the database backup
wrote a `.db` file. Steps 8 and 9 (password, Admin, sign out and in) were
covered by the test suite, not walked.

If `prisma generate` fails with a **403 fetching a checksum**, you're offline or
behind a proxy — set `PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1`. That's an
environment problem, not a code failure.

## Manual smoke (5 minutes, real browser)

Run `npm run dev`, then walk:

1. **Dashboard** loads; month and YTD toggle; click a pie slice → drills into
   Transactions filtered, back arrow returns to the same month.
2. **Transactions** — search, each filter (incl. ⚠ Unassigned), sort by date and
   amount, pagination, select rows → bulk set account or category, delete with undo, find duplicates, the row ⋯ menu (check it isn't clipped on the last row), edit a
   transaction (category / account / merchant / tags), add one manually.
3. **Import** — drop a CSV, review screen shows duplicates, tick "import anyway"
   on one, commit; Settings → Import History shows it and can rename it.
4. **Accounts** — balances and freshness badges look right; "Upload →" opens the
   importer preselected.
5. **Net Worth / Budgets / Goals** — add, edit, delete one of each.
6. **Planner** — ask a scenario question; **Calculators** — each tab computes and
   saves; **Retirement** — shows no verdict until balances are entered (or
   "Show the example plan"); then the simulation runs and the bridge plan renders.
7. **Settings** — change theme (light/dark/system), currency; backup runs;
   restoring a non-database file is refused and changes nothing.
8. Set a password (Settings → Security & Accounts), then **Admin** — user
   list, toggle sign-ups.
9. Sign out → sign back in.
10. **Ikid in a browser** — `npm run preview:site`, open `/app/`: choose your
    own data, import a statement, reload and it's still there; Settings →
    Backup & restore saves a file.

## Accessibility gates

- `npm test` includes **25 contrast tests** covering every text token in light
  and dark. They fail the build if a palette change drops text below WCAG AA.
- Manual: tab through the app — focus is always visible; the active nav item is
  identifiable without relying on colour (it has a left rule and bolder weight).

## Data safety

- Confirm no real data is committed: `git ls-files database/ | grep -v .gitkeep`
  must print **nothing**.
- Schema changes auto-backup each profile to `database/backups/pre-<version>/`
  on first start.

## Tagging

```bash
git tag -a v0.8.0 -m "0.8.0"   # on the merged release commit
git push origin v0.8.0         # release workflow builds desktop installers
```

Desktop installers are unsigned — first launch needs right-click → Open on
macOS (see `docs/DESKTOP.md`).
