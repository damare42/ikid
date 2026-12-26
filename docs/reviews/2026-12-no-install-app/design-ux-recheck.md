# Ikid browser build: UX re-check after Phase 1

The build was `npm run build:demo`, served by `vite preview` on :4397. I drove it with Playwright at 1440×900, on an iPhone 13 and on a Pixel 7. Screenshots are in `shots-recheck/` (`d*` desktop, `i*` iPhone, `p*` Pixel, plus montages `i-montage1..3.png`).

**Measurement note:** a Playwright `fullPage` screenshot switches off touch-pointer emulation (`pointer: coarse` becomes false) until the next reload. I took every tap-target measurement before any full-page capture.

## (a) The original blocker and major findings

| # | Original finding | Status | Evidence |
|---|---|---|---|
| B1 | The landing page says you need to install it (`npm run dev`) | **Fixed.** The rendered `#/welcome` text contains "npm" 0 times. The new hero, note and bullets are there. | `d01-landing.png` |
| B2 | The first visit drops you onto sample data | **Fixed.** `/` goes to `#/start`, which offers three choices, and the choice is remembered after a reload. | `d02-start.png`, `i02-start.png` |
| B3 | Your first import gives wrong totals (92%) | **Fixed.** Income $6,500, spending $2,388, savings rate 63%. Rent is filed as Housing, PG&E as Utilities, Whole Foods as Groceries. "Check these 2" works. | `d05c-review-all.png`, `d08-dash-after.png`, `i08-top.png` |
| M1 | On a phone, the tables hide the amount and category | **Fixed.** Transactions and the import review are cards. No sideways scroll (`scrollWidth` 390/412). | `i10-txns.png`, `i05c-review-all.png` |
| M2 | Settings is full of things that don't apply in a browser | **Fixed.** The cards run Backup & restore, then Where is my data?. No "demo", "password", "scrypt" or "SQLite". The avatar shows a person icon. | `d20-settings-top.png`, `p24-top.png`, `i35-avatar-menu.png` |
| M3 | Restore reports success in error colours and makes you reload | **Fixed.** You get the in-app dialog, the page reloads by itself, and a green toast says "Restored 15 transactions from …". Escape cancels. Focus starts on Cancel. | `d22-replace-confirm.png`, `d23-after-restore.png` |
| M4 | The backup reminder appears only after a reload | **Partly fixed.** It now appears straight after an import. It still doesn't appear after you add a transaction by hand until you reload (N6). | `d06-done.png` (the strip behind the dialog), `d16-strip-new.png` vs `d17-strip-after-reload.png` |
| M5 | The done step is a dead end, and an empty profile has no next step | **Fixed.** The empty dashboard says "Add your first statement". The done step offers See your dashboard / Add another statement. | `d03-empty-dash.png`, `d06-done.png` |
| M6 | The import window isn't a real dialog | **Fixed.** It uses `<dialog>` with `aria-labelledby`. Tab stays inside it, Escape closes it, and focus goes back to ↑ Import. The drop zone can be reached with Tab, and Enter or Space opens the file chooser. | `d13-dropzone-focus.png` |
| M7 | Imports go nowhere because there are no accounts | **Partly fixed.** Creating an account inside the import works. But an account name you type is thrown away unless you press "Add account" (N2), and later imports default to "Not sure — skip for now" (N1). | `d04-import-pick.png`, `d32-notnow.png` |
| M8 | Phone tap targets are too small | **Partly fixed.** Buttons, inputs and the card checkbox areas are now ≥ 44 px. These are still below 44 px: | |
| | | the empty-dashboard links "Add a transaction by hand" / "I have a backup file" (20 px tall) | |
| | | "Select all 15 matching" (16 px) | |
| | | Month / Year to date (28 px on the Pixel) | |
| | | the avatar menu items (32 px) | |
| | | the drawer ✕ (29×40) | |
| | | the rule ✕ buttons (28 px wide) | |
| | | "About Ikid" on Start (17 px) | |

**Minor findings carried over:**
- **Fixed:** m1 (sidebar footer), m2 (the start-own dialog), m3 (contrast scan of the import dialog is clean), m4 (status words).
- **Not fixed:**
  - m5: merchant names are still messy ("Rent Payment Zelle TO", "Uber Trip Help.uber.com").
  - m8: the desktop "transf…" chip is still clipped (`d16-strip-new.png`).
- **Partly fixed:** m10. The reminder strip now has a full border, but the sample-data banner and Start's alerts still use a `border-l-2` side stripe (`p40-sample-dash.png`, `Start.tsx`).

## (b) New findings

### Blocker

**N1. A second import of an overlapping statement silently doubles your totals.**
- Where: the import dialog, `client/src/components/ImportDialog.tsx` L48. The cause is in `server/src/services/importCore.ts` `rowHash`: the duplicate hash includes `accountId`.
- What the user experiences:
  - Once any account exists, the dialog opens on **"Not sure — skip for now"**.
  - Re-importing `stmt.csv` that way shows "Import 15 transactions" with no duplicate warning.
  - After the import there are 30 transactions, and income shows $13,000.
  - If you pick "Chase checking" instead, all 15 rows are correctly flagged "Already in Ikid".
  - Overlapping monthly downloads are normal, so test users will hit this. Evidence: `i50-reimport-review.png`, `i51-reimport-N.png`.
- Fix, in this order:
  1. Pre-select an account: `matchAccountByFilename(file.name)`, else the only account, else the account used for the last import. Keep "Not sure" as an explicit choice.
  2. In the preview, also flag rows whose `date + amount + description` matches a stored transaction in *any* account. Label: "Looks like it's already in Ikid (Chase checking)", with the existing "Import anyway" checkbox.

### Major

**N2. An account name you type is thrown away.**
- Where: the pick step, `ImportDialog.tsx` around L330–355.
- What the user experiences: you type "BofA checking" and then choose the file, as the layout invites, without pressing **Add account**. The import goes through with no account. All rows are "unassigned", and the Accounts page says "No accounts yet". There's no warning. Evidence: `d32-notnow.png` and the console log of the j7 run.
- Fix: when a file is chosen and the name field isn't empty, create the account first and then parse. Or remove the separate button: "Account name" plus Type, with the account created on file pick. Show "Added BofA checking." on the review step.

**N3. "Restore from a backup file…" shows no keyboard focus.**
- Where: Settings, `client/src/pages/Settings.tsx` L426–430 and the "Add transactions from a backup file" label.
- What the user experiences: Tab lands on the `sr-only` file input, and the label button shows no ring (WCAG 2.4.7). Evidence: `d21c-crop.png`.
- Fix: add `focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2` to both labels, the same treatment the import drop zone already has.

### Minor

- **N4. The done step has two red primary buttons** (`ImportDialog.tsx`): "Save a backup file" and "See your dashboard". People take the bottom one and skip the backup. While the backup panel is open, make "See your dashboard" `btn-ghost`. Evidence: `d06-done.png`.
- **N5. The reminder strip shows behind the open done-step dialog**, so you're asked twice (`DemoBanner.tsx` `BackupReminder`). Don't render the strip while the import dialog is open; an `ikid:import-open` flag would do.
- **N6. Adding, editing or deleting a transaction by hand doesn't call `announceDataChanged()`** (`Transactions.tsx` add, edit and bulk handlers). The strip "1 new transaction since your last backup" appears only after a reload.
- **N7. "Add a transaction by hand" defaults to Income with the Salary category** (`Transactions.tsx` around L712, `useState("income")`). A cash lunch becomes +$12.50 of salary (`d15-add-txn.png`). Default to **Expense** with no category. Pre-select the account when there's only one.
- **N8. Re-importing an all-duplicate file shows a green "Everything has a category."** next to a disabled "Import 0 transactions". Replace that with "All 15 rows are already in Ikid. Nothing new to import." and a **Close** button.
- **N9. The avatar menu ignores Escape and doesn't move focus into the menu** (`App.tsx` around L280–320). Reuse the `ui.tsx` menu behaviour (Escape closes, focus goes to the first item and returns to the trigger). Make the items 44 px on touch screens.
- **N10. The Edit dialog uses jargon** (`Transactions.tsx` `EditDialog`):
  - "This is a transfer (exclude from income/spending)" → "Leave out of my totals (money moved between my own accounts)", which matches the glossary.
  - "Learn: apply this category to future imports from this merchant" → "Use this category for this shop from now on".
  - "Tags (comma-separated)" → "Tags", with the hint "Separate with commas".
- **N11. Review dates are shown as ISO** ("2026-11-21") on phone cards and in the desktop date inputs. On phones, show `fmtDate` ("Nov 21, 2026").
- **N12. The phone header and toggles are cramped.** On the iPhone, "TRANSACTIO…" is truncated, ↑ Import wraps to two lines (52 px), and "Year to date" wraps. Hide the page-title text below 400 px (the page has its own H1) and shorten the toggle to "This year".
- **N13. Account types disagree.** The Settings → Accounts type select shows lowercase "checking / savings / credit / loan"; the import dialog says "Checking / Savings / Credit card / Loan". Use the import labels.
- **N14. After leaving sample data, Settings looks wrong for an empty Ikid.** It offers a primary "Save a backup file" with nothing to back up, and says "About 2.9 MB". Disable Save when there are 0 transactions, with the hint "Nothing to back up yet", and hide Size under 0.5 MB.
- **Contrast (existing, still present):**
  - The inactive "Year to date" / "YTD" toggle text is 3.86:1 (`#767272` on `#eae7e7`). Use `slate-600`.
  - The Conscious Spending Plan caption is 3.16:1. Use `slate-500`, not `slate-400`.
  - All the new Phase 1 text passed: Start, empty state, pick, review, done, strip and toast.

## (c) Verdict

**Not yet ready for the 5–8 test users. It's close.** Every original blocker is fixed, as are six of the eight majors. The first-run journey is now honest and calm, and it gets a non-technical person from landing to a correct dashboard and a saved backup in about a minute on every device I tried. The tested journeys raised no page errors or native `confirm()` dialogs. Reload, restore, and a fresh "I have a backup file" all kept the data intact.

Fix these before inviting anyone:
1. **N1**: the default account choice plus duplicate detection across accounts. A tester importing their second statement gets doubled totals and loses trust in the numbers.
2. **N2**: create the account from a typed name on file pick.
3. **N3**: a focus ring on the restore labels.

N4 to N7 are cheap and worth doing in the same pass, because they protect the backup habit and correct totals. Everything else can wait for feedback from the test users.
