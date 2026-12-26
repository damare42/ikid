# Phase 1 build specs: items 7–11 (no-install Ikid)

Source plan: `docs/NO-INSTALL-PLAN.md` (Phase 1). Reviews: `docs/reviews/2026-12-no-install-app/{product,design-ux,engineering}.md`. Read against branch `claude/exciting-cannon-7zrs5p` at `21683f5`, with the Phase 0 read-only and SHA-256 work in place.

**Two builds, one client.** The *browser build* (`IS_DEMO` in `client/src/lib/api.ts`, answered by `client/src/demo/*`) and the *installed build* (Express + SQLite) render the same pages. Every browser-only change below sits behind `IS_DEMO`, or behind `demoStatus.browserStorage != null` where a component already uses that. The installed build keeps:
- its sign-in, password, profiles and `.db` backup features;
- its own Landing copy.

**Out of all five items (Phase 2/3):**
- install prompt or iOS "Add to Home Screen";
- `/app/` build, storage namespaces, CSP;
- App lock and encrypted backups;
- "Move to another device";
- bank how-to links;
- an "Erase from this device" button.

## Personas (short)

- **Maya** (design target): uses an iPhone, has never opened a terminal. *Job:* "Show me where my money went, without giving anyone my bank password."
- **Dev & Sam**: a shared laptop and two banks. *Job:* "One honest picture of our household."
- **Priya**: privacy-minded. *Job:* "Prove nothing leaves; let me take my data with me."

## Glossary (use exactly these words in the UI)

| Say | Never say |
|---|---|
| Sample data | demo, seed, regenerate |
| Your own data / Ikid | own-data mode, browser version |
| Backup file · Save a backup file · Restore from a backup file | export, JSON, import JSON |
| Stored in this browser on this device | IndexedDB, site data, origin, snapshot |
| Left out of your totals | transfer-type, isTransfer, excluded |

---

## Build order and file overlap

Build them **one at a time, in this order: 10 → 7 → 8 → 9 → 11**. That is not the plan's numbering, for two reasons:
- Item 10 turns `Modal` into a real dialog and converts the import review table to cards on phones. Item 7 needs a real dialog, items 8 and 11 need one too, and item 8 adds filter chips to the review list. Building 10 first means nobody restyles the same table twice.

| File | 10 | 7 | 8 | 9 | 11 |
|---|---|---|---|---|---|
| `client/src/components/ui.tsx` | Modal, `ConfirmDialog`, `Toast` | uses | | | uses |
| `client/src/components/ImportDialog.tsx` | cards, dropzone | | account, review list | done step | |
| `client/src/pages/Transactions.tsx` | cards | | | | |
| `client/src/App.tsx` | | `/start` route, flash | | | avatar menu, footer |
| `client/src/pages/Start.tsx` (new) | | ✓ | | | |
| `client/src/pages/Landing.tsx` | | copy | | | |
| `client/src/pages/Dashboard.tsx` | | empty state | "Finish setting up" | | |
| `client/src/components/DemoBanner.tsx` | | sample copy, dialogs | | reminder | Sample data card |
| `client/src/demo/store.ts`, `stubs.ts`, `shared/demo.ts` | | first run | rule priority migration | status fields | profile stub |
| `server/src/services/defaults.ts`, `categorization.ts`, `importCore.ts`, `importService.ts`, `routes/imports.ts`, `client/src/demo/imports.ts`, `shared/types.ts` | | | ✓ | | |
| `client/src/lib/browserBackup.ts`, new `lib/backupNudge.ts` | | | | ✓ | uses |
| `client/src/pages/Settings.tsx` | | | | | ✓ |

---

## Item 10: Phone layouts and real dialogs (build first)

**Scope:**
- `Modal` becomes an accessible dialog.
- Transactions and the import review become cards below `sm` (640 px).
- 44 px tap targets on touch screens.
- The drop zone can be reached by keyboard.
- New shared `ConfirmDialog` and `Toast`.

**Not in scope:** redesigning desktop tables, any other page's tables (Settings tables keep scrolling sideways), the install prompt.

**Files:**
- `client/src/components/ui.tsx`
- `client/src/pages/Transactions.tsx`
- `client/src/components/ImportDialog.tsx`
- `client/src/index.css`

Both builds get all of it.

1. **`Modal`** (`ui.tsx:163`):
   - Render a native `<dialog>` opened with `showModal()`. That gives a focus trap, an inert background and Escape for free. Add `aria-labelledby` pointing at the `<h2>`.
   - Escape fires `cancel`. Call `preventDefault()` on it, then `onClose()`.
   - Clicking the backdrop closes it: `e.target === dialogEl`.
   - New prop `dismissible = true`. When it is false, Escape, the backdrop and ✕ do nothing.
   - On unmount, return focus to the element that was focused when it opened.
   - Below `sm`, full width with `pt-4`. The ✕ button is 44×44.
2. **`ConfirmDialog({title, body, confirmLabel, cancelLabel="Cancel", danger=false, onConfirm, onCancel})`**, built on `Modal`. The confirm button is `btn-primary`, red when `danger`. Focus starts on **Cancel** when `danger`, otherwise on confirm.
3. **`Toast({message, onDismiss, ms=6000})`**: the `UndoToast` styling with no action button, `role="status"`, a green `pos` tint and a ✓ glyph.
4. **Touch targets.** Add to `index.css`: `@media (pointer: coarse) { .btn, .btn-primary, .btn-ghost, .input, select.input { min-height: 44px } input[type=checkbox] { width: 20px; height: 20px } }`. Wrap row checkboxes in a 44×44 `label`.
5. **Transactions, below `sm`** (`Transactions.tsx` around L504):
   - Hide the `<table>` (`hidden sm:block`) and render a `<ul>` of cards (`sm:hidden`).
   - Line 1: a 44 px checkbox area, the merchant in bold (fall back to the description), and the signed amount on the right.
   - Line 2, in `text-[13px] slate-600`: `date · [category badge] · account`. Show `unassigned` when there's no account. Add a `Left out of totals` chip when `isTransfer`.
   - Tapping the card outside the checkbox opens `EditDialog`. Delete is reached from there; it already has `onDelete`.
   - The bulk bar keeps working because the checkboxes are still there.
6. **Import review, below `sm`.** Same pattern:
   - Line 1: merchant and amount.
   - Line 2: date, then a full-width native `<select>` for the category (≥ 44 px).
   - A duplicate row shows `Already in Ikid` plus an `Import anyway` checkbox. An invalid row shows `Couldn't read this row` with the problems as text.
   - Hide the Description column; show the raw description as a `title` and a small grey line 3.
   - The merchant is editable only on desktop.
   - **Desktop status column:** show only exceptions (`Already in Ikid`, `Couldn't read this row`). Leave valid rows blank (fixes m4).
7. **Drop zone:**
   - Make it a `<label htmlFor="import-file-input">` (keyboard-focusable via the input; the input is `sr-only`, not `hidden`).
   - On touch screens, its copy is **"Choose a statement file"** / "CSV or PDF from your bank's website".
   - On desktop, **"Drop a statement file here"** / "or click to choose one. CSV or PDF from any bank."
   - Hint text uses `slate-500`, not `slate-400` (m3).
8. While `stage === "parsing" | "committing"`, `ImportDialog` passes `dismissible={false}`.

**Acceptance:**
- Vitest + jsdom isn't set up, so check behaviour with Playwright (steps below) and keep `npm run lint` and `npm run build` green.
- Playwright on iPhone 13 (390×844), on the browser build:
  - `document.querySelector('main').scrollWidth <= 390` on `#/transactions`.
  - The review step after importing `stmt.csv` shows the amount and a category `<select>` without horizontal scroll.
  - Every `button` visible on the dashboard has `getBoundingClientRect().height >= 44`.
- Keyboard, desktop: open the import → Tab cycles only inside the dialog → Escape closes it → focus is back on **↑ Import**. Tab reaches the drop zone, and Enter opens the file chooser.

---

## Item 7: Welcome screen and honest landing page

**Scope:**
- A first-visit screen with three choices, and the choice is remembered.
- An empty-dashboard hero.
- Landing copy for the browser build.
- Sample-data banner wording.
- Real dialogs instead of `confirm()` in `DemoBanner.tsx`.

**Not in scope:** iOS "install first" (Phase 2, item 15), making the demo ephemeral (Phase 2, item 13).

### Behaviour change in the browser store (browser build only)

Today `ready()` generates sample data and **saves** it when nothing is stored (`client/src/demo/store.ts`, the end of `ready()`). Change that:
- **`absent`:**
  - Seed only the default categories and rules (`EMPTY()` + `seedCategoriesAndRules()`).
  - Do **not** save.
  - Set the in-memory flag `firstRun = true`.
- **Clearing the flag:** `startEmpty()`, `reset()` and a successful `POST /api/settings/import.json?mode=replace` set `firstRun = false`. Clear it even when there's no storage (private window); otherwise the person is bounced back to the welcome screen forever.
- **Status:** expose the flag as `browserStorage.firstRun: boolean` (add it to `BrowserStorageStatus` in `shared/demo.ts` and to `persistStatus()`).
- **Tests:** existing tests that assume "first visit = sample data" call `POST /api/demo/load` first. These are `browser-own-data.test.ts` ("first visit is the demo"), `browser-persist.test.ts` L31 and L279, `demo-api.test.ts`, and any others that fail. Rewrite L279 as "a first visit saves nothing and reports firstRun".
- **Phase 2 seam:** put the behaviour behind `const ASK_ON_FIRST_VISIT = true` in `store.ts`, so the Phase 2 `/demo/` build can go back to auto-sample.

### Routing (`client/src/App.tsx`)

- Add a public route `/start` → `<Start />` (no shell, like `/welcome`).
- In `IS_DEMO`, `App` fetches `/api/demo/status` once, alongside the auth check, before rendering. If `browserStorage.firstRun` is true, any route except `/welcome` and `/start` renders `<Navigate to="/start" replace />`. If `/start` is opened when `firstRun` is false, redirect it to `/`.
- The installed build never has the route: render `<Navigate to="/" />` there.

### Screen: `client/src/pages/Start.tsx` (browser build only)

One centred column (`max-w-md`), `bg-slate-100`, Archivo heading. Phones and desktop share the layout.

- Logo.
- **H1:** "Your money, on this device."
- **Body:** "Ikid reads your bank statements right here and keeps everything in this browser. No account to create, nothing uploaded."
- Three full-width option buttons, each ≥ 56 px, with a 1 px border and the title in bold:
  1. **Start with my own data**: "Begin empty and add a statement from your bank." → `POST /api/demo/start-own` → `location.hash = "#/"`, then reload.
  2. **Try with sample data**: "Look around two years of made-up numbers first. You can switch to your own later." → `POST /api/demo/load` → `#/`, then reload.
  3. **I have a backup file**: "Bring back data you saved from Ikid before." → hidden `<input type=file accept=".json,application/json">` → `POST /api/settings/import.json?mode=replace`.
     - On success, set the flash: "Restored {n} transactions from {filename}." Then go to `#/` and reload.
     - On a parse or validation error: "That file isn't an Ikid backup file. Backup files are named like ikid-backup-2026-12-20.json." Stay on the screen.
- While a choice is working, all three buttons are disabled and the chosen one says "Setting up…".
- **Storage unavailable** (`browserStorage.enabled === false`): above the options, an amber box: "This browser won't keep anything you add (for example, a private window). You can look around, but it will be gone when you close the page."
- **Footer** (`text-sm slate-600`): "Where is my data? In this browser on this device. Ikid has no server that receives it." and a link **About Ikid** → `#/welcome`.

### Flash message after reload

- New `client/src/lib/flash.ts`: `setFlash(msg)` / `takeFlash()`, stored in `sessionStorage` under `ikid-flash`.
- `Shell` takes it on mount and shows `<Toast>`. Item 11 reuses it.

### Empty dashboard (`Dashboard.tsx`, both builds)

**When:** `GET /api/transactions?pageSize=1` returns `total === 0`, and the browser build is not showing sample data. Render this instead of the cards, charts and health score:
- **H1:** "Add your first statement"
- **Body:** "Download a statement from your bank's website (usually under Statements, Activity or Download) as a CSV or PDF file, then add it here. It's read on this device; nothing is uploaded."
- **Primary:** **Add a statement** (dispatches `ikid:open-import`).
- **Links:**
  - **Add a transaction by hand** → `#/transactions`.
  - **I have a backup file** → `#/settings`. In the installed build, this link goes to Settings too.

### Banner and dialogs (`DemoBanner.tsx`)

- Chip "DEMO DATA" → **"SAMPLE DATA"**. Keep "None of these numbers are real."
- `↺ Reset` → **"↺ Start the sample over"**.
- The ⓘ text says "sample" and never "demo profile". It should read: "This is sample data: made-up accounts and shops, created in this browser. Changes you make are kept only in this browser."
- Replace both `confirm()` calls with `ConfirmDialog`:
  - **Start own.**
    - Title: "Start with your own data?"
    - Body: "This removes the sample data from this browser and gives you an empty Ikid. Your statements are read and saved on this device only; nothing is uploaded. You can bring the sample data back only while Ikid is empty."
    - Buttons: **Start with my own data** / **Keep the sample data**.
  - **Reset.**
    - Title: "Start the sample over?"
    - Body: "Any changes you made to the sample data will be undone."
    - Buttons: **Start over** / Cancel.
- `ImportDialog`'s sample-data panel: replace "demo" with "sample data". Change the button to **"Start with my own data"**. It uses the same `ConfirmDialog` copy as above, inline.

### Landing (`Landing.tsx`, browser build branch of `useCta` and copy only)

- **CTAs:**
  - Primary **"Start using Ikid. Free, in your browser"** → `#/start`.
  - Secondary (a quiet text link) **"Or install it on your own computer"** → `../#start`.
- **Note:** "Your statements are read on this device and saved in this browser. Nothing is uploaded, and there's no account to create."
- **Badge:** "🔒 Stays on your device · no bank logins · free".
- **Hero sub:** "…turns bank statements into budgets, goals and what-if plans. Everything stays on your device."
- **Bullets:** replace the `npm run dev` bullet with "✓ Works on your phone and computer". Bullet 2 becomes "✓ Your data never leaves this device".
- **Stat strip:** "1 file / is your whole database" → "0 / accounts to create".
- **Feature cards:** replace "Accounts for the household" with **"Works on your phone"**: "The same Ikid on phone and computer. Your data stays on the device you use it on."
- **Privacy band:** "Everything is stored in your browser on your own device. Ikid has no server that receives your data, and it makes no calls to anyone else. Back it up to a file whenever you like."
- **List item 3:** "Backups are files you keep".
- **FAQ "Is my data really private?":** "Yes, by design. Your transactions are saved in this browser on your device. The site only sends you the app; it never receives your data. Clearing your browser's site data removes it, so save a backup file."
- **CTA section:** "One minute from opening the page to your first statement."
- **Footer:** "…your data never leaves this device".
- The installed-build copy stays exactly as it is.

**Acceptance (vitest, `server/src/tests/browser-first-run.test.ts`):**
- On a fresh `memoryBackend()`:
  - `GET /api/demo/status` → `browserStorage.firstRun === true`, and `backend.load()` is still `null`. Nothing was saved.
  - `start-own` → `firstRun` false; the saved snapshot holds 0 transactions and 23 categories.
  - Alternatively, `load` → saved, `isDemo` true.
  - Alternatively, replace-restore of a fixture backup → saved, counts match the fixture.
- With storage disabled (`setPersistBackend(null)`), `start-own` still clears `firstRun`.
- A newer or unreadable stored record still opens read-only. It never shows `firstRun`; Phase 0 stays intact.
- Playwright, on a fresh context:
  - `/` lands on `#/start`.
  - "Start with my own data" → `#/` shows "Add your first statement".
  - Reload → still the dashboard (the choice was remembered).
  - A new context → "Try with sample data" → the "SAMPLE DATA" chip is visible.
  - `grep -c "npm" ` of the rendered `#/welcome` text in the browser build is 0.

---

## Item 8: A first import that's right

**Scope:**
- Better default rules.
- Person-to-person payments are no longer hidden as transfers.
- The user's category choice decides whether a row counts.
- An inline "New account" option in the import dialog.
- A **"Check these"** list in the review step, and a "Finish setting up" card.
- Browser rule-priority parity.

**Not in scope:**
- Rewriting existing users' rules.
- Re-classifying already-imported rows.
- Merchant-name prettifying (m5).
- Filling the account in from the filename.

### Rules (`server/src/services/defaults.ts`, shared by both builds)

**Add to `DEFAULT_RULES`:**

| Keyword(s) | Category |
|---|---|
| SAFEWAY, WHOLEFDS, ALBERTSONS, VONS, RALPHS, WEGMANS, MEIJER, FOOD LION, HARRIS TEETER, SPROUTS, STOP & SHOP, SHOPRITE, H-E-B, HY-VEE, LIDL, WINCO, FRED MEYER, SMART & FINAL | Groceries |
| PG&E, SDG&E, PSE&G, CON ED␠, CONSOLIDATED ED, DUKE ENERGY, DOMINION ENERGY, XCEL ENERGY, NATIONAL GRID | Utilities |
| COX COMM, FRONTIER COMM, OPTIMUM | Internet |
| PROPERTY MGMT, PROPERTY MANAGEMENT | Housing |
| RENT-A-CAR, RENT A CAR | Travel (guards "RENT" → Housing; the longer keyword wins) |
| VALERO, SUNOCO, CIRCLE K, SPEEDWAY | Transportation |
| TRANSFER TO SAV, TRANSFER FROM SAV | Savings |

**Remove:** `["ZELLE","Transfers"]` and `["VENMO","Transfers"]`.

**Rejected on purpose:** bare `MOBIL` (matches "MOBILE DEPOSIT"), `ARCO` ("MARCO'S"), `EDISON` (Edison, NJ), `SHELL` alone, `WATER`.

**`TRANSFER_KEYWORDS`:** remove `ZELLE` and `VENMO`.

**New list:** `PERSON_PAYMENT_KEYWORDS = ["ZELLE", "VENMO", "CASH APP", "APPLE CASH"]`.

**`categorization.ts`:** change to `isTransferDescription(description, transferKeywords, exceptKeywords: string[] = [])`. It returns `false` when any except-keyword matches. That way "ZELLE TRANSFER TO J SMITH" isn't caught by the generic `TRANSFER`.

**Callers:**
- `importService.ts:119`
- `client/src/demo/imports.ts:259`
- `routes/transactions.ts:455`
- `demo/core.ts` detect-transfers, if it uses keywords

Each passes `PERSON_PAYMENT_KEYWORDS`. Also export `isPersonPayment(description)`.

**Why this is the rule:**
- Money sent to a person is usually rent, a sitter, or a split bill. That is spending.
- Hiding it understates spending invisibly. Counting it overstates spending visibly, and the row shows up in "Check these" to fix.
- PRINCIPLES' invariant ("transfers are never income or spending") still holds for real own-account moves. "TRANSFER TO SAVINGS" stays a transfer: moving money to savings *is* the saving, and it must not count as spending.

### The user's choice wins

- **Commit row field:** add an optional `isTransfer?: boolean` to the commit row (`routes/imports.ts` `commitSchema`, the browser `CommitRow`).
- **Commit logic:** if it's present, use it. Otherwise keep today's derivation, which now honours the person-payment exception.
- **When the dialog sends it:** on any row whose category the user changed, as `isTransfer = chosenCategory.type === "transfer"`.
- **Today's bug this fixes:** recategorising a keyword-flagged row to Housing at import still left it out of the totals.

### Preview fields (`shared/types.ts` `ParsedRow`, `importCore.previewRows`)

- Add `transfer: boolean`: the keyword test or a transfer-type suggested category.
- Add `personPayment: boolean`.
- `importCore` imports `TRANSFER_KEYWORDS`/`PERSON_PAYMENT_KEYWORDS` from `defaults.ts`. Both are pure, so they're safe for the browser bundle.

### Browser rule-priority parity (`client/src/demo/store.ts`)

**The bug:**
- The browser seeds default rules with `priority: keyword.length`. The server uses `0` (`seedDefaults.ts`, Prisma default).
- Learned rules are priority 5 in both builds.
- So in the browser, a correction ("COSTCO → Shopping", p5) loses to the default "COSTCO" (p6), and **the correction doesn't stick on the next import**.

**Fix:**
- Seed with `priority: 0`.
- Add a snapshot migration (the Phase 0 migrations map, with a version bump) that sets `priority = 0` on every rule where `source === "default"`.
- Test: a learned rule beats a longer default rule in both builds.

### Import dialog: account choice (both builds)

The pick step replaces "Account (optional)":
- **Label:** "Which account is this statement from?"
- **Select options:** the existing accounts, then **"＋ New account…"**, then "Not sure — skip for now".
- **Zero accounts:** the new-account fields are shown open by default.
- **New-account fields:**
  - "Account name" (placeholder "e.g. Chase checking").
  - "Type": Checking / Savings / Credit card / Loan → `checking|savings|credit|loan`.
  - Button **Add account**.
- **Add account:** `POST /api/accounts` (it exists in both builds), selects the new account and shows "Added Chase checking." On error, an inline `ErrorNote`.
- The existing "Latest on file…" hint stays.

### Review step: "Check these" (both builds)

The summary line replaces "Review & correct, then import":
- **Format:** **"Check these {N} before importing"** · `{a} need a category` · `{b} left out of your totals` · `{c} payments to people`. Omit any zero part.
  - a = valid, non-duplicate rows with no category.
  - b = rows with `transfer` true.
  - c = rows with `personPayment` true and `transfer` false.
- **Filter chips:**
  - Chips **All {total}** · **Need a category {a}** · **Left out of totals {b}** · **Payments to people {c}**. Each is a `button` with `aria-pressed`, ≥ 44 px on touch screens.
  - After the first file is parsed, the dialog opens on the first non-empty problem chip, else All.
- **Row notes:**
  - Rows in b get a grey note: "Left out of your totals: looks like money moved between your own accounts. If it was a payment, pick a category."
  - Rows in c get: "Paid to a person. Counted as spending; pick the right category."
- **Re-evaluation:** changing a category re-evaluates the row's membership live, using the new `isTransfer` rule.
- **N = 0:** show "Everything has a category." in `pos` green.
- **Import button:** **"Import {n} transactions"**. Importing is allowed even with N > 0.

### After import (both builds)

- **Done step**, before item 9's additions:
  - "Imported {n} transactions", plus ", skipped {d} already in Ikid" when there are duplicates.
  - If any imported row still has no category: "{k} still need a category." with a link **Review them** → `#/transactions?categoryId={unknownId}`.
  - Buttons **See your dashboard** (closes) / **Add another statement** (back to pick).
- **Fix M4:** call `announceDataChanged()` after a successful commit.
- **Dashboard "Finish setting up" card** (`Dashboard.tsx`):
  - When the shown period has Unknown-category transactions (`/api/transactions?categoryId={unknownId}&from&to&pageSize=1` → `total > 0`), show this above the stat cards: **"{total} transactions don't have a category yet, so your spending breakdown is incomplete."** with a **Review them** link.
  - Never in sample data.

### Acceptance case: `docs/reviews/2026-12-no-install-app/stmt.csv`

New test `server/src/tests/first-import.test.ts`. It runs through the browser `handle()` after `start-own`, and through the server `previewRows` + analytics with the default rules.

| Row | Expected category | Left out of totals | In "Check these" |
|---|---|---|---|
| PAYROLL ACME CORP DIRECT DEP +3250 (×2) | Salary | no | no |
| STARBUCKS STORE #1234 | Coffee | no | no |
| SAFEWAY #0456 | Groceries | no | no |
| NETFLIX.COM | Subscriptions | no | no |
| SHELL OIL 57442 | Transportation | no | no |
| RENT PAYMENT ZELLE TO J SMITH −1850 | **Housing** | **no** | yes (payment to a person) |
| AMAZON MKTPLACE PMTS | Shopping | no | no |
| TRADER JOE'S #123 | Groceries | no | no |
| PG&E WEB ONLINE PAYMENT | **Utilities** | no | no |
| CHIPOTLE | Dining | no | no |
| UBER *TRIP | Transportation | no | no |
| TRANSFER TO SAVINGS 9921 −500 | Savings | **yes** | yes (left out of totals) |
| COMCAST CABLE COMM | Internet | no | no |
| WHOLEFDS OAK 10234 | **Groceries** | no | no |

**Summary:** "Check these 2 before importing · 1 left out of your totals · 1 payment to a person". 0 need a category.

**Dashboard for November 2026 after commit:**
- Income **$6,500.00**
- Spending **$2,387.99**
- Net savings **$4,112.01**
- Savings rate **0.6326 (shows 63%)**. It was 92% before.
- Largest category: Housing $1,850.00.

**Also test:**
- `isTransferDescription("ZELLE TRANSFER TO J SMITH", TRANSFER_KEYWORDS, PERSON_PAYMENT_KEYWORDS) === false`.
- `"ONLINE TRANSFER TO SAV ...1234"` → Savings and a transfer.
- "ENTERPRISE RENT-A-CAR" → Travel.
- A commit with `isTransfer:false` on a keyword-transfer row is counted as spending.
- The browser and the server produce identical categories for every row.

---

## Item 9: "Keep it safe" after the first import

**Scope:**
- A backup prompt in the import done step.
- A gesture-bound request for the browser to keep the data.
- A reminder cadence of 7 days and after every import.

**Browser build only.** The installed build's done step is unchanged.

**Not in scope:**
- Automatic folder backups.
- Encrypted backups.
- The Web Share sheet.

### Status additions (`shared/demo.ts`, `store.ts`, `stubs.ts`)

`browserStorage` gains:
- `newSinceBackup: number`: transactions with `createdAt > lastExportAt`, or all of them if there has never been a backup.
- `persisted: boolean | null`: the last known `navigator.storage.persisted()`, or `null` where the browser can't tell.

### Persistence request (`persist.ts`)

- **Move it:** stop calling `requestDurableStorage()` automatically after the first save (`store.ts` `writeNow`). Call it only from the **Save a backup file** click and from item 11's **Ask the browser to keep it** button.
- **Why:** Firefox shows a permission prompt, and out of context (right after "Start with my own data") it reads as suspicious.

### Done step (`ImportDialog.tsx`, own data in the browser build)

**First backup** (`lastExportAt == null`). Under the import result, a green-bordered panel:
- **Title:** "Keep a copy somewhere safe"
- **Body:** "Ikid keeps your data only in this browser on this device. If the browser's data is cleared, or this device is lost, it's gone, unless you have a backup file."
- **Primary:** **Save a backup file**. It calls `requestDurableStorage()`, then `downloadBrowserBackup()`.
  - On success, the panel becomes: "✓ Backup file ready: ikid-backup-2026-12-21.json. Check it's in your Downloads, then keep a copy off this device, for example on a USB stick or in your own cloud storage."
  - On error: `ErrorNote`.
- **Secondary:** **Not now**. It collapses the panel; the reminder strip takes over.

**Later imports** (a backup exists). One line: "You've added {newSinceBackup} transactions since your last backup ({date})." with **Save a backup file**.

The item 8 buttons (**See your dashboard** / **Add another statement**) stay below.

### Reminder strip (`DemoBanner.tsx` `BackupReminder`)

- **Pure function:** `client/src/lib/backupNudge.ts`: `backupNudge(status, now): null | {kind:"never"|"new"|"stale", text}`.
- **Show when** there are transactions and one of these holds:
  - never backed up;
  - `newSinceBackup > 0`;
  - the last backup is ≥ **7** days old **and** `lastSavedAt` is more than 60 s after `lastExportAt`.
- **Copy:**
  - never: **"Your data is only in this browser, and you haven't saved a backup file yet."**
  - new: **"{n} new transactions since your last backup on {date}."**
  - stale: **"Your last backup was {d} days ago, and you've made changes since."**
- **Buttons:**
  - **Save a backup file**.
  - **Not now**: hides the strip until the next data change or a reload, via `sessionStorage`.
- **Delete:** remove `BACKUP_NUDGE_DAYS = 30`.
- **Style:** use a full 1 px amber border, not the `border-l-2` stripe (m10).

**Acceptance:**
- Unit tests for `backupNudge`, one per branch plus "nothing changed since the backup → null even after 30 days".
- Browser test: after `start-own` and a commit, `newSinceBackup` equals the created count. After `GET /api/settings/export.json` it is 0.
- Playwright: import `stmt.csv` → the done step shows "Keep a copy somewhere safe" → click → a download event whose filename matches `ikid-backup-\d{4}-\d{2}-\d{2}\.json` → close → no strip. Import a second file → the strip shows "… new transactions since your last backup".

---

## Item 11: Settings for someone using Ikid in a browser

**Scope:**
- Browser-build Settings order and content.
- "Where is my data?" panel.
- Dialogs instead of `confirm()` in `Settings.tsx`.
- Green, in-view success messages with no "reload".
- Avatar menu and sidebar wording.

**Not in scope:** App lock, an erase button, "Move to another device".

### Browser build, top to bottom

1. **Backup & restore** (was "Your data — take it anywhere").
   - **First line:** "Stored in this browser on this device · Last backup {date}". When there has never been one: "· No backup yet".
   - **Primary:** **Save a backup file**.
   - **Secondary:** **Restore from a backup file…**. This is replace. Its `ConfirmDialog`:
     - Title "Replace everything with this backup?"
     - Body "Everything Ikid has in this browser now will be deleted and replaced with what's in {filename}. This can't be undone."
     - If there are transactions and `newSinceBackup > 0`, an extra line: "You have {n} transactions that aren't in any backup yet." with a **Save a backup file first** button inside the dialog.
     - Buttons **Replace everything** (danger) / Cancel.
   - **Merge**, under a `<details>` **"More options"**: **"Add transactions from a backup file"**, helper "Keeps what's here and adds anything new. Transactions already here are skipped."
   - **After restore:** `setFlash("Restored {n} transactions from {filename}.")`, then reload. For merge: "Added {n} transactions from {filename}; {d} were already here." Never "Reload to see everything".
2. **Where is my data?**
   - **Stored:** "In this browser on this device. Ikid has no server that receives your data; the site only sends you the app."
   - **Kept by the browser:**
     - `persisted` true: "Yes. The browser has agreed not to clear it on its own."
     - false or null: "Not guaranteed. The browser may clear it if the device runs low on space, or on iPhone and iPad, after 7 days without a visit." Show the button **Ask the browser to keep it**, which calls `requestDurableStorage()` and updates the line. If it's still refused: "The browser said no. Saving backup files regularly is the safe way."
   - **Size:** "About {x} MB", from `navigator.storage.estimate().usage`. Hide the row if that's unavailable.
   - **What removes it:** "Clearing this browser's history or site data, or uninstalling the browser. A private window keeps nothing."
3. **Preferences**, **Accounts**, **Categories**, **Merchants**, **Categorization rules**, **Import history**: as today.
   - "Categorization rules" buttons: "Apply to Unknown" → **"Re-check uncategorised"**; "Detect transfers" → **"Find moves between my accounts"**.
4. **Sample data card** (replaces `DemoModeCard` in the browser build). Shown only when Ikid is empty or is showing sample data:
   - **Empty:** "Want to look around first? **Try with sample data**", with the ConfirmDialog "Fill Ikid with two years of made-up numbers? You can remove them with Start with my own data."
   - **Sample data:** "You're looking at sample data. **Start with my own data**", with the item 7 dialog.
   - **Own data present:** hidden. Today it shows a disabled button and "Not available here".

**Hidden in the browser build:** Profile, Security & Accounts (these caused the dead-end password form), and Database (already hidden).

### Both builds

- **Success messages:** the `msg` box uses `pos` green (`border-pos bg-emerald-50 text-emerald-900`, dark equivalents) with a ✓. It renders **next to the card that produced it**: each card gets its own message slot, not one at the top of the page, and the message scrolls into view.
- **Errors:** stay `ErrorNote`.
- **Replace `confirm()`** with `ConfirmDialog`:
  - the replace restore;
  - undo import ("Undo this import?" / "The {n} transactions from {file} will be deleted." / **Delete them**);
  - auto-assign ("Assign {n} imports to accounts?" / "Matched by file name, e.g. chase-oct.csv → Chase." / **Assign**);
  - the installed `.db` restore (copy unchanged apart from the title "Restore this database file?").
- **Installed build:** keeps its card order, its Profile/Security/Database cards and its labels ("Export everything as JSON" etc.). Only the dialog and message styling change.

### Shell (`App.tsx`), browser build

- **Avatar menu:**
  - Hide the Profiles section (its "＋ New profile" fails today).
  - The header reads "Stored on this device".
  - The button shows a person icon (SVG) rather than "D", with `aria-label="Menu"`.
  - Items: Settings, About Ikid.
- **Sidebar and drawer footer:** "100% local · SQLite · no cloud" → **"Saved in this browser · nothing uploaded"**. The installed build keeps its text.
- **Stub:** `stubs.ts` `GET /api/profiles` returns `active: "this browser"` so no "demo" leaks anywhere.

**Acceptance:**
- Playwright, browser build, own data:
  - On `#/settings`, the first card heading is "Backup & restore" and the second is "Where is my data?".
  - No element contains the text "demo", "password", "scrypt" or "SQLite".
  - Restore `stmt`-based backup → after the automatic reload, a toast shows "Restored 15 transactions from …" and the dashboard shows the data with no manual reload.
  - Escape closes the replace dialog without changing anything.
- Installed build (`npm run dev`): the Security card still sets a password and sign-in is then required (existing `auth.test.ts` stays green). Profile rename still works.
- `rg "confirm\(" client/src/pages/Settings.tsx client/src/components/DemoBanner.tsx` → 0 matches.

---

## Trust and data-loss risks these items touch (ranked)

1. **The welcome screen's restore overwrites data.**
   - Mitigation: it is offered only when `firstRun` is true, i.e. nothing is stored. Read-only states never reach it.
2. **People believe the backup reminder after the download was cancelled** (the iOS sheet).
   - Mitigation: copy says "check it's in your Downloads", and the item 11 panel always shows the last backup date.
3. **Rule changes shift totals for existing users.**
   - Mitigation: only new imports are affected. Existing rules are untouched, and the change is in the CHANGELOG.
4. **Counting Zelle as spending overstates spending for own-account Zelle moves.**
   - Mitigation: the row is in "Check these", and choosing "Transfers" leaves it out.
5. **First run in a private window loses everything.**
   - Mitigation: the welcome screen says so before any choice.

## Success criteria (no telemetry)

- **Automated:**
  - All the vitest cases above, including the `stmt.csv` totals.
  - `npm run lint`, `npm test` and both builds pass.
- **Moderated** (5 non-technical people on their own phones, using the browser build):
  - ≥ 4/5 go from opening the link to importing `stmt.csv` and saving a backup file, without help, in under 5 minutes.
  - ≥ 4/5 answer "where is your data?" with "on this phone/in this browser".
  - 5/5 notice the savings transfer is left out of their totals, and can say why.
