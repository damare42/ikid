⚠️ DEGRADED: single-context (no sub-agent tool available to this agent; the design review and the detector/browser pass ran one after the other)

# Ikid browser version: UX audit and critique

Method: the skill's critique and audit flow (`reference/critique|audit|product|onboard|clarify.md`). I walked the built demo (`site/demo`, served on :4317) with Playwright at 1440×900, on an iPhone 13 and on a Pixel 7. I started from my own data, imported a 15-row CSV, edited a category, reloaded, downloaded a backup and restored it with replace-all. Screenshots are in [`shots/`](shots/) (`d*` desktop, `i*` iPhone, `p*` Pixel, plus montages `i-montage1/2.png` and `p-montage1/2.png`). The test CSV is [`stmt.csv`](stmt.csv).

**What already works:** data persisted across a reload (15/15 rows). The backup downloaded, and the strip disappeared once the backup was made. Replace-all restored the data. The review step for imported rows is clear on desktop. Privacy copy at the point of import ("read inside this browser tab… Nothing is uploaded") is good. Contrast tokens are carefully tuned. The dashboard jumped to the month with data.

**Scores:** Nielsen 23/40 (Acceptable). Weakest: Match to real world (2), Help (1), Error prevention (2). Audit 13/20: A11y 2, Perf 3, Responsive 2, Theming 3, Anti-patterns 3.

**Detector** (`detect.mjs client/src`): 10× gray-on-color, mostly false positives (light and dark pairs mixed on one line; the DemoBanner pairs are measured and tested), and 2× overused-font (Archivo; fine for product UI). It missed one real tell: `border-l-2` side-stripe callouts, covered under M10 below.

---

## Blockers

**B1. The welcome page says the browser can't hold your data, which is the opposite of what this branch does.**
- Where: `#/welcome`, `client/src/pages/Landing.tsx` (hero, FAQ around L262 and L390). Shots: `d02-welcome.png`, `i02-welcome.png`.
- What the user experiences: the page says "This is a sandbox filled with invented data… your own transactions exist only in an install on your own machine" and "Set up in two minutes with `npm run dev`". The CTAs are "Open the demo" and "Install it for real". A non-technical visitor concludes they need a terminal, and leaves.
- Fix: give the browser build its own hero.
  - Primary CTA: **"Start using Ikid — free, in your browser"**. Secondary: **"Look around with sample data"**.
  - Sub-line: "Your statements are read on this device and saved in this browser. Nothing is uploaded, and there's no account to create."
  - Replace the `npm run dev` bullet with "Works on phone and computer: add it to your home screen".
  - Keep "Install on your own computer" as a third, quieter link. Make the FAQ privacy answer explain browser storage, not a "SQLite file on your disk".

**B2. The first visit to `/` drops the user straight onto a dense dashboard of fake data.**
- Where: `client/src/App.tsx`, the root route. Shot: `d01-landing.png`.
- What the user experiences: no orientation. The only explanation is "None of these numbers are real." plus a 19×20 px "i". The way into their own data is a 24 px-tall button in the banner.
- Fix: on a first visit (no snapshot in IndexedDB), route to a two-choice screen: "Use my own data" / "Explore with sample data". See the onboarding section below. Remember the choice.

**B3. Your first import gives obviously wrong totals, and nothing explains why.**
- Where: the dashboard after import, the transfer detection and rules in `server/src/services/importCore.ts` and the default rules. Shots: `d10-dash-after.png`, `d07-import-review.png`.
- What the user experiences:
  - "RENT PAYMENT ZELLE TO J SMITH −$1,850" is auto-filed as **Transfers**, so it's excluded from spending.
  - "TRANSFER TO SAVINGS" is excluded too, because none of this user's accounts exist yet.
  - Safeway, Whole Foods and PG&E come in as **Unknown**.
  - Result: Savings rate **92%**, Spending $537. A new user's first impression is "this app is wrong".
- Fix:
  - In the review step, add a summary line above the table: "3 need a category · 2 look like transfers between your own accounts — check them". Put a filter chip on each.
  - Don't treat Zelle/Venmo payments to a person as transfers unless the counterpart account exists in Ikid.
  - Seed common grocery and utility merchants: SAFEWAY, WHOLEFDS, PG&E.
  - After import, show a "Finish setting up" card on the dashboard: "3 transactions have no category → Review".

## Major

**M1. On phone, the transaction tables hide the amount and category.**
- Where: `client/src/pages/Transactions.tsx` (table about L510) and `ImportDialog.tsx` (review table). Shots: `i09-transactions-after.png`, `i07-import-review.png`, `p09b-transactions-scrolled.png`.
- What the user experiences: the table is 995 px wide inside a 338 px container. On first view you see the date and a truncated description, with no amount and no category. The import review on phone hides the amount and category columns you're asked to check.
- Fix: below `sm`, render each row as a two-line list item.
  - Line 1: merchant (bold) and the amount on the right.
  - Line 2: date · category chip · account.
  - Tapping the row opens Edit.
  - In the import review, the category chip is a native `<select>` on line 2. Hide the Description column; the merchant is enough.

**M2. Settings, on the user's own data, is full of things that don't apply to the browser.**
- Where: `client/src/pages/Settings.tsx` L190–206. Shots: `d12-settings-bottom.png`, `p-security-try.png`.
- What the user experiences:
  - "Profile name: **demo**, Account ID demo0000" (the avatar shows "D").
  - "Security & Accounts" invites them to type a password, then says "Setting a password isn't available in **the demo**" while they're on their own data. That's a dead end.
  - "Demo mode" shows a disabled button and a "Not available here" box.
  - Copy talks about scrypt and HttpOnly cookies.
  - The backup card, the most important one in the browser build, is **last**, below a list of 190 rules.
- Fix: when `IS_DEMO && !isDemo`:
  - Hide Profile, Security and Demo mode.
  - Move "Your data — take it anywhere" to the top, renamed **"Backup & restore"**.
  - Show "Stored in this browser on this device · last backup Dec 20" as its first line.
  - Default the avatar initial to "You", or let the user name it.

**M3. Restore reports success in error colours and makes the user reload.**
- Where: `Settings.tsx` L56 (the `msg` box uses `brand-*`, the same brick red as `ErrorNote`) and L276. Shot: `d14-restore-top.png`.
- What the user experiences: "Imported 15 transaction(s). Reload to see everything." sits in a red box at the top of the page, off-screen from the button they pressed at the bottom.
- Fix:
  - Use a `pos`-tinted success style.
  - Show the message next to the control or as a toast.
  - On a replace, reload automatically and say "Restored 15 transactions from ikid-backup-2026-12-20.json".
  - Rename the buttons to **"Restore from backup…"** (this is replace) and, under an "Advanced" disclosure, "Add a backup's transactions to these". "Import JSON (merge/replace all)" is jargon.

**M4. The backup reminder appears only after a reload.**
- Where: `ImportDialog.tsx` `commit()` doesn't call `announceDataChanged()`; `DemoBanner.tsx` `BackupReminder`. Compare shots `d10` and `d11`.
- What the user experiences: right after the first import, which is the moment there's something to lose, there's no strip. It shows up only after a reload.
- Fix: announce the data change after commit. Better still, end the import's "done" step with "Imported 15 transactions. **Save a backup copy now?** [Download backup] [Later]".

**M5. The import "done" step is a dead end, and an empty profile gives no next step.**
- Where: `ImportDialog.tsx` stage "done" (`i08-import-done.png`), and `Dashboard.tsx` empty state (`d04-own-empty-dash.png`).
- What the user experiences:
  - After "Start with my own data" they land on $0.00 cards, an empty chart with a $0–$4 axis, and "Financial Health **60/100**" with no data.
  - After the import, the only option is "Done".
- Fix:
  - When there are no transactions, replace the dashboard with a single hero:
    > "Bring in your first statement. Download a CSV from your bank's website (usually under Statements or Activity → Export) and drop it here."

    with **[Choose a file]** and a small "or add a transaction by hand". Hide the health score until there's data.
  - Done step: "See your dashboard →" / "Import another statement".

**M6. The import modal is not a real dialog.**
- Where: `client/src/components/ui.tsx` L163 `Modal`, and the dropzone in `ImportDialog.tsx`.
- What the user experiences: there's no `role="dialog"`/`aria-modal`, no focus move, no focus trap and no Escape to close. Tab from the open import dialog goes to 🌙, the avatar, and Month on the page behind. The dropzone is a `div` with `onClick`, so it can't be reached by keyboard.
- Fix: use a native `<dialog>` with `showModal()`, which gives a focus trap, Esc and inert background for free. Make the dropzone a `<label for="import-file-input">` or a `<button>`. (WCAG 2.1.1, 2.4.3, 4.1.2.)

**M7. Imports go nowhere because there are no accounts.**
- Where: `ImportDialog.tsx`, the "Account (optional)" select, which only has "— No account —" for a new user. Shot: `d06-import-pick.png`.
- What the user experiences: every row ends up "unassigned" in amber. The Accounts page says "Add accounts in Settings".
- Fix: replace the select with "Which account is this statement from?" and offer existing accounts plus **"＋ New account…"** inline (name + type). Pre-fill the name from the filename (`matchAccountByFilename` already exists).

**M8. Phone tap targets are too small.**
- Shot: `p03-dash-demo.png` (measured on the Pixel 7).
- What the user experiences: "i" is 19×20, "Start with my own data" 171×24, Reset 73×26, the Month/YTD toggles 28 px high, row checkboxes 13×13, the "⋯" menu 35×32. The header buttons are 32–34 px.
- Fix: a minimum hit area of 44×44 on coarse pointers, e.g. `@media (pointer:coarse){.btn{min-height:44px}}`, and padding round checkboxes.

## Minor

- **m1.** The sidebar footer says "100% local · SQLite · no cloud" (`App.tsx` L209, L478). That's false in the browser and jargon anyway. Change it to "Saved in this browser · nothing uploaded".
- **m2.** The "Start with my own data" confirm doesn't say it's one-way. The sample data can't be brought back while own data exists. Add: "You can come back to the sample data only by restoring an empty browser." Use the in-app dialog instead of `confirm()`.
- **m3.** Small hint text in `ImportDialog` uses `text-slate-400` (3.16:1), e.g. "Tip: pick the account…" and "Last import…". That fails AA. Use `slate-500` (4.75:1).
- **m4.** Import review: "ok", "invalid" and "duplicate" are lowercase status words. "Review & correct, then import" is on the right, away from the eye path. Show only exceptions ("Already imported", "Couldn't read date"). Leave valid rows blank.
- **m5.** Merchant names come out messy: "Transfer TO Savings", "Rent Payment Zelle TO", "Uber Trip Help.uber.com", "Pg&e Web Online Payment". Title-case the stopwords and strip trailing domains.
- **m6.** The Goal form pre-fills a target of 10000 and a monthly of 250 as real values. Its "What if?" note uses the brand tint, so it reads as an error (`p-goal-add.png`). Use placeholders, and a neutral tint for the note.
- **m7.** The Planner says "$0.00/mo income" after a November import viewed in December. Averages should use the last full months with data.
- **m8.** On the Transactions page, the rent row's "transfer" chip is clipped into a grey box (`d09`).
- **m9.** Dev only: `npm run preview:demo -- --port 4317` serves a blank page. The client script hard-codes `--port 4173`, so the extra `4317` becomes Vite's *root* and every asset 404s.
- **m10.** Side-stripe `border-l-2` callouts (DemoBanner, BackupReminder, ErrorNote, Settings) are on the skill's ban list. Swap them for a full 1 px border plus a tint, or a leading ⚠/🔒 glyph.

---

## Proposed: first run, unlock and install

Use only the existing system: Archivo 800 headings, warm neutral `slate` on `bg-slate-100`, `.card` panels (12 px radius, 1 px `slate-200`), brick-red `btn-primary` for the single primary action, `pos` green for safety and success states, and copy in the plain, honest register the codebase already uses.

**1. First run** (route `#/start`, phone and desktop share one centred column, `max-w-md`)
- Logo, then H1 "Your money, on this device."
- Body: "Ikid reads your bank statements right here and keeps everything in this browser. No account, no upload."
- Two stacked choices. These are full-width option rows with a 1 px border and a check on the selected one, not a card grid:
  - **Use my own data** — "Start empty and import a statement."
  - **Look around first** — "Two years of made-up numbers. You can switch any time."
- Footer, small, `slate-600`: "Where is my data? → On this device, in this browser. Back it up from Settings."

**2. Create a vault** (an optional step after "Use my own data")
- H2 "Lock Ikid with a passphrase?"
- Body: "Anyone who opens this browser would need it. If you forget it, your data can't be recovered — keep a backup."
- One `PasswordInput` (it already exists) with a strength hint underneath, and a confirm field.
- Buttons: [Lock with passphrase] (primary) and a "Skip for now" text link.
- Don't use a modal; this is a full step.

**3. Unlock** (every launch when locked)
- A centred column on `bg-slate-100`. Logo, then "Welcome back", then one passphrase field with autofocus, `autocomplete="current-password"`, and the eye toggle. Then **[Unlock]**.
- Below: "Forgot it? Restore from a backup file" as a link to restore, plus a quiet line, "Locked · data stays on this device".
- Wrong passphrase: an inline message under the field, "That passphrase didn't unlock it. Check caps lock." Don't shake the field, and don't count attempts out loud.
- Phone: the field and button sit in the top third so the keyboard doesn't cover them.
- An "Auto-lock after [15 min ▾]" setting lives in Backup & privacy, not on this screen.

**4. Install this app**
- Show it once the user has data (after their first import), never on the first visit. It appears as an inline row under the top bar, in the same slot as the backup strip and never together with it, styled as a tint plus a full border.
- Wording: "**Add Ikid to your home screen** — opens like an app, works offline. [Install] [Not now]".
  - Chrome, Edge and Android: capture `beforeinstallprompt` and call `prompt()` from the Install button.
  - iOS Safari: there's no API, so Install opens a 3-step sheet: "Tap Share ⎋ → Add to Home Screen → Add". The steps get pictograms, not screenshots.
  - Desktop: "Install Ikid as an app on this computer". Same flow; Chrome shows its own dialog.
- Dismissal is remembered for 30 days. The option also appears permanently in Settings → "Install as an app".
- When launched standalone (`display-mode: standalone`), hide the row and the install setting.
