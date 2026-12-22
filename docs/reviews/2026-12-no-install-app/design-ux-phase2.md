# Ikid in a browser — Phase 2 design/UX check (after 3d0cd30)

Run by the ux-designer agent; written down by the manager session (the agent
doesn't write repository files). Built with `npm run build:site`, served with
`node scripts/preview-site.mjs`, driven with Playwright Chromium at 1440×900,
iPhone 13 and Pixel 7, using the CSVs in docs/USER-TEST.md. Screenshots the
findings refer to are in `shots-phase2/`.

## Journeys

1. **First import** — landing → Use Ikid → welcome → Start with my own data →
   checking-nov: dashboard $6,500 / $2,388 / +$4,112 / 63%. Credit card added:
   spending $2,668, the $250 card payment left out of totals. Overlapping
   December file: "Imported 11, skipped 3 already in Ikid". The Chrome/Android
   install card is one tidy line; Install opens the browser's dialog.
2. **Remembered** — reload and close/reopen keep everything.
3. **Restore** — "I have a backup file" in a fresh browser restores 15
   transactions with the same totals; a CSV picked by mistake on the welcome
   screen gets a clear error.
4. **Update** — "A new version of Ikid is ready" → Update now reloads into the
   new version.
5. **Demo** — clearly sample data, links to the app, keeps nothing.
6. **Offline** — reload, a new tab and a CSV import all work offline.

Zero CSP violations, console errors or page errors across 11 routes × 3
devices; no sideways overflow.

## Earlier findings (design-ux-final.md)

| Item | Status |
|---|---|
| M-A Planner $0 averages | Fixed |
| m-a "Not now" on the done step | Fixed |
| m-b "Import all anyway" when nothing is new | Fixed |
| m-d 🌙 button 35 px wide | Open |
| m-g focus falls to `<body>` after picking a file | Open |
| m-h sidebar footer `slate-400` | Open |
| m-i "rows parsed", "Engine mode (no AI installed)" | Open |

## Blockers

None.

## Major

**M1. On iPhone, saving a backup is answered by a request to save a backup.**
After the backup strip's **Save a backup file**, the strip vanishes with no
confirmation and a 418 px card takes its place saying "Save a backup file here
first", with the same button (`j1-iphone-20` → `j1-iphone-21`; also after the
done step's save, `j1-iphone-11`). Testers will think the first save failed.
Fix: (a) after the strip saves, show `✓ Backup file ready: <name>. Check it's in
Files → Downloads.` in its place and hold the install card until the next route
change; (b) when a backup is newer than the last change, the card's move-data
line becomes `You saved a backup today. After adding Ikid, open it from your
Home Screen and choose "I have a backup file".` with one **Done** button
(recorded like a dismissal); (c) no backup yet: keep the Save button.

**M2. The iOS install card is too heavy and competes with everything.** 418 of
844 px; right after "See your dashboard" none of the totals is visible
(`j1-iphone-08`). It shows on every screen, Settings included (two "Save a
backup file" buttons, `j2-iphone-02`). Its pink fill and red border look like
an error. Fix: one line — **Add Ikid to your Home Screen** so Safari can't
clear your data — with **[Show me how] [Not now]**; "Show me how" expands the
steps and the move-data line (like the welcome screen's InstallFirst). Drop
the "one tap away… works offline" sentence on iOS, hide the card on Settings,
use the neutral panel style (`bg-white border-slate-300`).

**M3. Settings → Restore asks to delete everything before checking the file.**
Picking a CSV gives "Everything … will be deleted and replaced with what's in
checking-nov-2026.csv"; Replace then says "That file isn't valid JSON." (no
data lost; `j2-iphone-05b`). Fix: validate first; on failure use the welcome
screen's copy: `That file isn't an Ikid backup file. Backup files are named
like ikid-backup-2026-12-20.json. To add a bank statement, use ↑ Import.`

**M4. Landing page on a phone: text against the screen edge; low-contrast header
button.** `.hero{padding:72px 0 56px}` overrides `.wrap`'s side padding;
the header's "Use Ikid" is dark on red (3.0:1) because `.nav a` wins over
`.btn-primary` (`j1-iphone-01`). Fix: `.hero{padding:72px 24px 56px}` and
`.nav a.btn-primary{color:#fff}` (plus its dark-mode rule).

## Minor

- **m1.** The iOS card says Safari clears data "after a few weeks"; Settings
  says "after 7 days". Use `after 7 days without a visit`.
- **m2.** Typing an existing account name on import ("Capital One card")
  creates a duplicate empty account. Match case-insensitively, pick the
  existing one, say `Using Capital One card.`
- **m3.** The backup strip is cramped on phones (`j2-iphone-08`): stack text
  over buttons below `sm`.
- **m4.** Focus falls to `<body>` after Install/Not now and after picking a
  file: move it to the page `h1` / the review summary.
- **m5.** "rows parsed" → "rows read"; "6 duplicates skipped" → "6 already in
  Ikid"; "Engine mode (no AI installed)" → "Built-in calculator"; 🌙,
  Dashboard "Review them" link and Settings "More options" need `tap-size`;
  sidebar footer `slate-500`.
- **m6.** The update notice covers the totals on a phone and says nothing
  about data: `A new version of Ikid is ready. Your data stays as it is.`
- **m7.** Desktop card: `Install Ikid as an app`. Landing "Install it on your
  computer" leads to terminal steps: `Install the desktop version (advanced)`.
- **m8.** Demo banner's "Use Ikid with your own data →" touches the banner
  edge on iPhone (`j5-iphone-01`).

## What works

Welcome screen's three clear choices; "Left out of your totals"
explanations; the done step's backup offer; Settings' "Where is my data?";
one-line Android/desktop install card; updates only on a tap; full offline
use; tap targets ≥ 44 px almost everywhere.

## Verdict

**Ready to merge; run the 5–8 person test after M1–M4** (about half a day,
no data-loss risk). If only one is fixed, fix M1.

## Follow-up (35ac2a4)

Fixed: M1, M2, M3, M4, m1, m2, m3, m5, m6 (copy only), m7, m8. Re-checked at
iPhone 13: strip save shows "✓ Backup file ready…" with no card beside it;
the iOS card is one line (105 px, was 418) with Show me how / Not now; with a
backup saved today it offers Done; no card on Settings; restoring a CSV is
refused before any confirm; landing hero has side padding. Zero CSP
violations, console or page errors.

Still open: m4 (focus after picking a file / dismissing the card) and the
update notice's position over the totals on phones (m6 placement).
