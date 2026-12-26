# Ikid browser build: final readiness check (after 390bafd and 224bbe1)

I built with `npm run build:demo`, served it on :4400, and drove it with Playwright at 1440×900, iPhone 13 and Pixel 7. Screenshots are in `(screenshots not kept) `: `d*` is desktop, `i*` iPhone, `p*` Pixel and `dk*` the keyboard run. The montages are `m-i1.png` to `m-i6.png`. I measured tap targets with touch emulation on, before any full-page capture. No run produced a page error, a console error or a native `alert`/`confirm`.

**The journey, on all three devices:**
- I went from Start → "Start with my own data" → "Add a statement", typed "Chase checking" without pressing Add account, and chose `stmt.csv`. The review said "Added Chase checking." I imported 15 rows, the keep-safe step saved `ikid-backup-2026-12-21.json`, and the dashboard showed **$6,500 / $2,388 / +$4,112 / 63%**.
- Re-importing the same file put "Chase checking" in the account picker and flagged all 15 rows. "Not sure — skip for now" flagged them too: "Already in Ikid (in Chase checking)". The dialog said "Nothing new to import" and offered Close.
- I added a cash lunch by hand. It opened on Expense with the account already filled in, and the strip "1 new transaction since your last backup" appeared at once.
- In Settings I saved a backup, then chose Restore and Replace everything. Focus started on Cancel, the page reloaded by itself, and the toast said "Restored 16 transactions". A reload kept the data.
- In a fresh browser, "I have a backup file" restored 16 transactions. A CSV picked by mistake gave a clear error.
- Sample data → "Start with my own data" led to a confirm dialog and then an empty dashboard.
- No page overflowed sideways on a phone, across 14 routes.

## (a) Status of the re-check findings

| # | Status | Evidence |
|---|---|---|
| N1 cross-account duplicates | **Fixed** | `i20-reimport-top.png`. "Not sure" flags all 15 "(in Chase checking)". The picker defaults to the only account. |
| N2 a typed account name is lost | **Fixed** | `i06-review.png`: "Added Chase checking." The Accounts page lists it. |
| N3 no focus ring on the restore label | **Fixed** | `dk05-restore-focus.png`: a brand ring on the label. |
| N4 two primaries on the done step | **Fixed** | `i07-done.png`: Save is the only primary, and it changes after saving (`i08`). |
| N5 the strip shows behind the done dialog | **Fixed** | The text outside the dialog has no strip while it is open. |
| N6 no reminder after a manual add | **Fixed** | `i13b-strip.png` shows the strip with no reload. |
| N7 Income/Salary default | **Fixed** | Opens on Expense, "Auto-detect", the one account picked (`i12b`). |
| N8 a green "Everything has a category" on 0 rows | **Fixed** | "All 15 rows are already in Ikid. Nothing new to import." plus **Close** |
| N9 avatar menu: Escape and focus | **Fixed**, with one gap | Focus goes to Settings, and Escape returns it to the trigger. Items are 44 px on touch. Tab moves out of the menu but leaves it open (see m-c). |
| N10 Edit dialog jargon | **Fixed** | "Leave out of my totals (money moved…)", "Use this category for this shop from now on", "Tags". |
| N11 ISO dates | **Fixed** on phones | Cards say "Nov 21, 2026". The desktop review inputs still say `2026-11-21`, which is acceptable. |
| N12 cramped phone header | **Fixed** | iPhone: no title, and ↑ Import fits on one line. Pixel shows "DASHBOARD". |
| N13 account type labels disagree | **Fixed** | Settings shows "Chase checking (Checking)" and the Checking / Savings / Credit card / Loan options. |
| N14 empty Settings | **Not fixed** (left on purpose) | After leaving sample data, Save is enabled with nothing to save and Size says "About 1.4 MB". |
| Contrast: YTD toggle | **Fixed** | No longer flagged. |
| Contrast: CSP caption | **Not fixed** | "Ramit Sethi's template…" is 3.16:1 |
| M4 backup reminder | **Fixed** | See N6 |
| M7 imports go nowhere | **Fixed** | See N1 and N2 |
| M8 tap targets on the listed items | **Fixed** | Empty-state links, Select all, Month/YTD, avatar items, drawer ✕, rule ✕ and About Ikid all measure ≥ 44 px. A few unlisted ones are still small (m-d). |
| m5 messy merchant names | **Not fixed** (left on purpose) | "Wholefds Oak", "Rent Payment Zelle TO", "Pg&e Web Online Payment" |
| m8 desktop "transf…" chip | **Not fixed** (left on purpose) | `d13b-strip.png` |
| m10 side stripes | **Fixed** | Sample banner and Start alerts have full borders (`i40`, `i31`). |

## (b) New findings

### Major

**M-A. The Planner works from $0 income after a first import and gives wrong advice.**
- Where: Planner (`client/src/pages/Planner.tsx` L232, which uses `client/src/demo/planning.ts` `demoProfile`). The averages come from `profileAverages` in `server/src/services/scenarios.ts` L497.
- What the user experiences: with one statement imported (dashboard: +$4,112 saved), the Planner says "I use your real numbers — $0.00/mo income, $0.00/mo expenses, $0.00/mo saved". "Buy a car" answers "Monthly savings: $0 → -$625 — this car would put you cash-flow negative" (`d70-planner-car.png`). A tester who opens PLAN → Planner sees numbers that contradict the dashboard.
- Cause (likely): `monthlySeries` ends at the latest transaction month (Nov), not today's month. `profileAverages` drops the last month as "partial", which removes the only month of data.
- Fix: drop the last month only when it is the current calendar month. If no complete active month is left, use the months that exist. With under one complete month of data, say: "Add at least one full month of statements and I'll use your real averages." Don't show $0.00.

### Minor

- **m-a. "Not now" on the done step doesn't count for the strip.** In `KeepItSafe.tsx` L93 and `DemoBanner.tsx` `BackupReminder`, you press **Not now**, then **See your dashboard**, and the strip asks again straight away: "you haven't saved a backup file yet" (`i50-dash-after-notnow.png`). Fix: have KeepItSafe's Not now write the same dismissed fingerprint as the strip's Not now (`lib/backupNudge.ts`).
- **m-b. The re-import offers a red "Import all anyway"** (`ImportDialog.tsx` L489–495). It sits right beside "15 duplicates skipped" when nothing is new, at 16 px tall on phones, and it's the one action that doubles the totals. Fix: when `nothingNew`, hide the chip and the link and keep the per-row "Import anyway". Elsewhere, change the chip to "15 already in Ikid" ("skipped" happens before anything is skipped) and give the link `tap-size`.
- **m-c. The avatar menu stays open when you Tab away** (`App.tsx` AvatarMenu): focus moves to "Add a statement" behind the open menu. Close the menu on `focusout` when focus leaves `ref`, and add `aria-haspopup="menu"` to the trigger.
- **m-d. These touch targets are still under 44 px:**
  - the theme 🌙 button is 35 px wide on every phone screen (`App.tsx`)
  - Add transaction's Income/Expense switch is 32 px tall (`Transactions.tsx` L781)
  - Settings "More options" is 36 px, the import-history "stmt.csv ✎" is 40 px, and the merchant checkboxes are 20×20 with no label
  - on Pixel, the dashboard's "Income vs Expenses — 12 months" title button is 23 px

  Add `tap-size` to each.
- **m-e. A transaction added with "Auto-detect" and no match shows a blank category**: an empty cell on desktop, no chip on the phone card (`d13b-strip.png`). Show the "Unknown" chip, or after saving add the line "Added. Pick a category so it lands in the right bucket."
- **m-f. Labels in Add transaction aren't tied to their inputs** (`Transactions.tsx` L793–826, `<label className="label">` with no `htmlFor`/`id`). Screen readers announce unnamed fields. The Add button is also disabled with no reason given. Add ids, and the hint "Add an amount and a description" under the button while it's disabled.
- **m-g. Focus falls to `<body>` after a file is chosen** (the pick stage unmounts). Move focus to the review summary line (`role="status"` div, `tabIndex={-1}`).
- **m-h. Contrast** (12 px `slate-400` on white, 3.16:1): the sidebar footer "Saved in this browser · nothing uploaded", the Transactions eyebrow "15 transactions on file" (2.83:1 on the page background), Settings "default"/"txns", the review table header (4.25:1) and the inactive Income tab (3.86:1). Use `slate-500` or `slate-600`.
- **m-i. Strings the tester will read as jargon:** "15 rows parsed" → "15 rows read". The Planner chip "Engine mode (no AI installed)" → "Built-in calculator". On Settings the strip duplicates the "Save a backup file" button right below it; hide the strip on `#/settings`.

## (c) Verdict

**Ready for the 5–8 person test, after one fix: M-A, the Planner's $0 averages.** It is a small fix, and nothing else stands in the way.

All three blockers and majors from the re-check (N1, N2, N3) are fixed and verified, and so are N4–N13. The core journey on every device gives correct totals with no dead ends:
- start → import → keep it safe → dashboard
- re-import
- add by hand
- backup, restore and reload
- a fresh restore
- sample data → your own

If M-A can't be fixed before the test, remove Planner from the test script and tell testers "Planner isn't ready yet". Do m-a and m-b in the same pass if time allows, because both protect the backup habit and correct totals. Leave everything else until you have the testers' feedback.
