# Changelog

## Unreleased

**Nothing spent reads $0.00**

- Budget Status and other totals showed "-$0.00" for a budget with nothing spent yet (early in a month). It now reads "$0.00".

**The Dashboard shows any year, not only this one to date**

- On 1 January "Year to date" showed zeros, and there was no way to see the year that had just ended. The toggle now reads **Month / Year**, and Year has a year picker (with ‹ › buttons) listing the years you have transactions in. The current year reads "2027 (to date)"; any other year is the whole of it, 1 January to 31 December.
- With no year picked, the Dashboard opens on this year once it has income and spending, and until then on the last year that did, as Month already does on the 1st.
- The cards, Cash Flow, Largest Categories and the Conscious Spending Plan all follow the chosen year, and clicking Income or Spending opens that year's dates. The year is kept in the address (`?range=year&year=2026`), so Back returns to it; older `?range=ytd` links still open the Year view.

## 0.8.0 — Ikid in a browser, App lock, and numbers you can trust

Desktop installers build from the `v0.8.0` tag as usual. The headline is
**Ikid in a browser** at <https://www.moneychecked.com/app/>: the whole app,
nothing to install, data kept in that browser, with an optional **App lock**
that encrypts it and its backups. Then the numbers:

- one "usual month" across the Planner, Analytics, Reports and Bills;
- averages over months that have data;
- one figure for what your bills cost;
- "now" means today;
- no retirement verdict on sample balances;
- importing a statement twice no longer doubles your totals.

Two security fixes for installed copies:

- a local install answers on this computer only;
- restoring a database file checks it first and keeps a safety copy.

0.7.x has neither, so upgrade.

**"Usage analytics" in the principles says what Ikid does**

- [docs/PRINCIPLES.md](docs/PRINCIPLES.md) said Ikid would never build usage analytics, while an installed copy's Admin page counts which features each profile opens. The principle now says what is ruled out (anything that leaves your device or server) and what an installed copy keeps for its own Admin page (feature names and times in `analytics.jsonl`, never amounts or merchants). Ikid in a browser keeps nothing.

**The Dashboard's figures open what they are made of**

- Income, Spending, Net Savings and Savings Rate at the top of the Dashboard can be clicked, like Net Worth. They keep the period you are looking at (the month or the year to date), and the back arrow brings you back to it.
- **Income** opens Transactions showing only income for that period, with its total under the list, and the total matches the card: a refund counts, money moved from savings doesn't. **Spending** opens Analytics → Breakdown for the same dates. **Net Savings** and **Savings Rate** open Analytics → Trends.
- Transactions has a new filter, **Show: Income only / Spending only**, which counts what the Dashboard counts. It shows as a chip you can remove, and "Select all matching" changes only those rows.

**Security policy: the supported version is current again**

- [SECURITY.md](SECURITY.md) listed 0.6.x. It now supports `main` and the latest release, and says security fixes land on `main` first.

**Analytics remembers what you chose**

- Analytics → Breakdown now starts at this year so far: 1 January up to
  today. "All time" shows every date, and "This year" brings the default
  back; both replace the old "Clear" button.
- The category picked for "Top 10 Merchants" is kept when you open its
  transactions and come back, instead of going back to Shopping.

**The website and docs describe Ikid as it is now**

- The landing page's **Get started** now starts with Ikid in a browser, then the two ways to install it. It no longer tells you to "sign up" on a local install, which opens straight away, or says everything lives in a SQLite file (in the browser it's that browser's storage). The button reads **Install it yourself (advanced)**, since no desktop installer is published yet. On a phone, the install commands scroll inside their card instead of making the whole page scroll sideways.
- The README covers Ikid in a browser, the demo and App lock, uses www.moneychecked.com, drops the Analytics Recurring tab, and names the Settings sections as they appear.
- SECURITY.md covers the browser app, the local-only server and the checked database restore, with their tests. DEPLOY.md lists `HOST`, `IKID_ORIGIN` and `IKID_TRUST_PROXY`. DESKTOP.md, DEPLOY-ONLINE.md, CONTRIBUTING.md, the release checklist and the user-test script are corrected where they had drifted.

**Amounts stay on screen**

- On a phone, the Dashboard's Recent Transactions was a table wider than the screen, so the amounts sat off to the right and had to be scrolled to. It now uses the same rows as Transactions: merchant and amount on one line, the date, category and account underneath.
- On a 1280-pixel screen, long merchant and account names pushed the Amount column out of view on Transactions. Those names are now cut short, with the full name shown on hover, so the amount always shows.

**One figure for what your bills cost a month**

- Analytics had a **Recurring** tab with its own way of spotting repeating charges, and it disagreed with Bills about the same charges: about $2,840 a month across 12 against $3,558 across 22 in the demo, with the same subscription at $18.99 on one and "$17.24 avg" on the other. The tab is gone, Analytics points to **Bills →**, and an old link to the tab opens Bills. The Insights line about your monthly total now quotes Bills' own figure ("$3,575/month in bills"). "Possibly unused" warnings about a charge that stopped are unchanged.

**One answer to "what do I save a month?"**

- The Planner, Analytics and Bills each averaged their own stretch of months (the last 12, 11 and 6), so the demo's monthly savings read $2,507 on the Planner, $2,641 on Analytics and $2,239 on Bills. Ikid in a browser's Bills also counted months with nothing in them. All of them, and Reports, now use the same "usual month": the last six finished months that have data. Each page says which months those are, such as "average of Jun–Nov 2026, 6 months". The demo now reads $2,272 on every page.

**Retirement no longer says your plan works before you've entered it**

- The Retirement planner opened with sample balances ($425,000 across a 401k, Roth, brokerage and HSA) in a folded-away Accounts card, put your real spending next to them, and announced "✅ The plan works… $6,472,384 left". Now Accounts opens with the sample balances in view, and instead of a verdict it says: "Enter your balances to see whether your plan works." The verdict appears once you type a balance or contribution, load a saved plan, or use your balances from Net Worth. **Show the example plan** still shows the sample, labelled as one.

**Average savings count the months you have, not empty ones**

- Analytics and Reports worked out "Avg monthly savings", the savings rate, yearly savings and the emergency-fund target over the last eleven months, empty ones included. After a first statement, Ikid in a browser showed "Avg monthly savings $0.00, savings rate 0%" next to a dashboard saying 63%, and the installed app showed a month's savings divided by eleven ($373.82 instead of $4,112.01). They now average over the finished months that have data, the same rule the Planner already used, shared by both versions.

**App lock: loose ends**

- In Settings, cancelling "This backup is locked" (or pressing Escape) puts
  the cursor back on the restore button you used, as on the welcome screen
  and the lock screen.
- "Start over" and restoring over locked data keep the last three locked
  copies aside, not just the latest. Starting over a second time no longer
  replaces the first copy. A copy kept by an earlier version is kept too.
- If turning App lock on or off, or changing the phrase, fails and putting
  things back fails too, Ikid now checks what's saved straight away instead
  of carrying on as if nothing happened. If the change was saved intact
  after all, Ikid carries on with it. If not, Ikid goes read-only, says the
  saved data is damaged and to restore a backup file, and never saves over
  it.
- When Ikid can't read the data saved in this browser, the read-only notice
  now has a **Restore a backup file** button, and the restore works: before,
  the message said to restore a backup but every change was refused. The
  damaged data is kept aside first, exactly as it was. A locked backup asks
  for its phrase or code and keeps its lock. Adding a backup to what's there
  stays off, and data saved by a newer version of Ikid is still never
  replaced.
- A plain (unlocked) backup restored over locked or damaged locked data now says that App lock is off, and that it can be turned on again in Settings.

**Ikid in a browser knows what today is**

- Ikid in a browser took the date of your newest transaction as "today". Import November's statement in December and the dashboard still said "November 2026, month to date", the spending plan held back its verdict for November, the year to date stopped at your last import, and Budgets opened on November. It now uses today's date, as the installed app always has, so a finished month reads as finished. "Observed through" on Bills, recurring charges and the reconcile date still go by your newest transaction, and the hosted demo still treats its newest sample day as today.

**Restoring a database file can no longer lose your data**

- Settings' database restore wrote any uploaded file straight over your data and kept a single `.pre-restore` copy. A wrong file broke the app at once, and trying again replaced that copy with the broken file, so the original was gone. Now the file is checked first, on a temporary copy: it must be an intact SQLite database with Ikid's tables, or you're told so and nothing changes. Each restore first saves your current data as its own dated backup (`<profile>-before-restore-<time>.db`), which is never overwritten and is listed with your other backups, so you can restore it to undo. The database connection is closed before the file is replaced, so nothing stale is written back into it.

**App lock: a locked backup opens straight away, and other fixes**

- Restoring a locked backup no longer asks for the unlock phrase a second
  time. Ikid opens on the restored data with the phrase or code you just
  typed. If you used the recovery code, you choose a new unlock phrase first,
  as with **Forgot it?** → **Use my recovery code**.
- A wrong phrase or code leaves the cursor in the field, on the lock screen
  and in "This backup is locked". Cancelling that box puts you back on
  **I have a backup file**.
- The lock screen follows dark mode.
- After an import, "Keep it safe" now says **Sharing this device? Turn on App
  lock**, with a link straight to the App lock card, and the line stays after
  you save a backup. On a wider screen the header has a **Settings** link.
- Before you turn it on, the code step says what losing both the phrase and
  the code means: nobody can open your data, not even the people who make
  Ikid. **Forgot it?** says where your code is.
- The Done screen no longer says "backups you saved before today". It says
  backups saved before you turned on App lock can be opened by anyone, and
  that a locked backup's name ends in "-locked".
- Smaller fixes: the restore message goes after 8 seconds or when you change
  screen; a message confirms a new phrase; the recovery code never wraps with
  a dash at the start of a line; the printed and downloaded code has the date
  and how to use it; clearer headings and labels; the disabled **Erase and
  start over** button says how to turn it on.

**A restore the browser can't save says so**

If the browser refuses to save a restored backup (usually a full device),
Ikid used to say "Restored" and then reload onto the old data. It now keeps
the data as it was and says: "Ikid couldn't save the restored data in this
browser, so nothing was replaced."

**App lock: what it doesn't do**

- Settings → **App lock** has **What App lock doesn't do**, also shown before
  you turn it on. It says plainly that the lock doesn't hide what's on screen
  while Ikid is open, can't stop whoever runs the site from changing its
  code to catch the phrase, and doesn't cover malware, browser extensions,
  statement files in Downloads, backups saved before the lock, pieces of old
  data the browser may keep for a while, your theme and install choices, or
  the fact that you use Ikid.
- [docs/USER-TEST.md](docs/USER-TEST.md) has a script for testing App lock
  with 5 people: turn it on, unlock the next day, get back in with the
  recovery code, and restore a locked backup on a second device.

**App lock: locked backups**

- With App lock on, every backup Ikid saves (Settings, the "Keep it safe"
  step and the backup reminder) is a **locked backup**, named like
  `ikid-backup-2026-12-22-locked.json`. Without your unlock phrase or
  recovery code, nothing in it can be read. It opens with the phrase you had
  when you saved it, or with the recovery code, even after you change the
  phrase. The format is in [docs/EXPORT-FORMAT.md](docs/EXPORT-FORMAT.md#locked-backups).
- The done screen after turning the lock on has **Save a locked backup**.
- Restoring a locked backup asks **This backup is locked** for the phrase or
  code, and opens the file on the device. This works from the welcome
  screen's "I have a backup file", from Settings, and from the lock screen's
  "Forgot it?". In a browser where the lock was off, Ikid is then locked with
  the same phrase and code as the backup, so a backup restored into an
  iPhone's Home Screen app stays locked there too. Where the lock is already
  on, it stays as it was. A wrong phrase changes nothing.
- The installed app opens a locked backup in the page too, and sends only
  the plain data to its own server. Sent to the server directly, a locked
  file gets a clear message instead of being imported.

**App lock: forgot the phrase**

- **Forgot it?** → **Use my recovery code** opens Ikid and asks for a new
  unlock phrase straight away. The recovery code stays the same.
- **Restore from a backup file** and **Start over on this device** work from
  the lock screen. Start over asks you to type `erase` first. Before either
  replaces the locked data, Ikid keeps an exact copy of it aside in this
  browser, so a later version can open it if the phrase turns up. There's no
  screen for that copy yet.

**App lock, on screen**

- Settings has an **App lock** card. **Turn on App lock** explains what it
  does, asks for an unlock phrase twice (at least 8 characters), shows the
  recovery code with **Download as a file**, **Print** and **Copy**, and
  turns on only once the last 4 characters are typed back and you've ticked
  that the code is kept somewhere else. The done screen says backups saved
  before today aren't locked.
- With the lock on, opening Ikid shows **Ikid is locked**, never the welcome
  screen. The phrase field has focus; a wrong phrase says so and keeps what
  you typed. **Forgot it?** lets you unlock with the recovery code.
- **Lock now** is in the menu and on the card. It saves your last change
  first, then locks every open Ikid tab. Ikid also locks itself after 5, 15
  (the default) or 60 minutes away, checked by the clock when you come back
  as well as by a timer, because phones pause timers in the background.
- When Ikid locks, every screen and everything it fetched is dropped from the
  page at once. **Change unlock phrase** and **Turn off App lock** ask for the
  phrase or the recovery code. The "Keep it safe" step after a first import
  mentions the lock in one line.

**App lock, underneath (nothing on screen yet)**

- App lock can now be turned on, off, and given a new unlock phrase (the
  screens come next). It turns on only after the end of the recovery code is
  typed back. Each change is checked before and after it's saved, and if
  anything fails, the data is put back as it was. Another tab saving at the
  same moment stops the change, and nothing is lost.
- Turning it off asks for the phrase or the code. A new phrase keeps the
  recovery code working, and locked copies made earlier still open with the
  old phrase. While Ikid is open, the key it holds can't be copied out.
- Locked data can't be written over by a tab that's behind: every save must
  move the record's number on, so a stale tab's unlocked save can never land
  on locked data. A wrong phrase after another tab turned the lock off, or
  cleared the data, now shows what's there instead of calling it damaged.
- Locking never drops a change. If the last change couldn't be saved, it is
  kept locked in memory and saved on the next try or at unlock; one lost to
  another tab is reported on the lock screen.
- Saved data comes back exactly, `-0`, gaps in lists and a `__proto__` name
  included. A tampered slow-down setting can no longer stall a phone for
  more than a few seconds, and the damaged-data message fits the recovery
  code too.

**Other websites and devices can no longer reach a local install**

- Security: a default install could be read by other websites and by other devices. Any web page whose address merely contained "localhost" (such as `localhost.attacker.example`) could read your data through the browser, the server answered to any host name (DNS rebinding), and it listened on every network interface with no password. Ikid now listens on this computer only (`127.0.0.1`) unless `HOST` is set, allows cross-site calls only from exact local addresses or `IKID_ORIGIN`, and while local refuses requests addressed to any other name. The Docker image sets `HOST=0.0.0.0` and still requires sign-in; sharing on your Wi-Fi without Docker is `HOST=0.0.0.0 IKID_REQUIRE_AUTH=1 npm start`, and the server warns when it is shared with no password.

**Clearer install card, backup and restore after the first phone test**

- On iPhone and iPad the install card is now one line, **Add Ikid to your
  Home Screen** so Safari can't clear your data, with **Show me how** and
  **Not now**. It no longer shows on Settings, and it's a plain panel, not
  one that looks like an error.
- Saving a backup from the reminder strip now says so in its place
  ("Backup file ready… Check it's in Files → Downloads.") instead of
  vanishing, and the install card waits for the next screen. With a backup
  saved today, the card says so and offers **Done** instead of asking for
  another backup.
- Settings → **Restore from a backup file** checks the file first. A bank
  statement picked by mistake gets the welcome screen's explanation, not a
  request to delete everything.
- Typing an account name that already exists, in any case, uses that
  account ("Using Capital One card.") instead of making an empty twin.
- Smaller things: Safari's limit is "7 days without a visit" everywhere;
  "rows read" and "already in Ikid" on the import review; "Built-in
  calculator" in the Planner; the desktop card says **Install Ikid as an
  app**; the update notice adds "Your data stays as it is."; the backup
  strip stacks on phones; the demo banner's button no longer runs past its
  edge; larger tap targets for 🌙, "Review them" and "More options".
- Focus no longer drops to the top of the page: after picking a statement
  it moves to what the review found, and after the install card's or the
  backup strip's buttons close them it moves to the page heading. On a
  phone the update notice is a strip at the top of the page instead of
  sitting on the dashboard's totals.
- Landing page: the hero has side padding on phones, the header's
  **Use Ikid** is readable, and the terminal route is labelled **Install
  the desktop version (advanced)**.

**Ikid in a browser offers to be installed, once, after your first statement**

- After your first import, a small card says **Keep Ikid one tap away**:
  it opens like an app, works offline, and your data stays on this device.
  In Chrome, Edge and on Android, **Install** opens the browser's own
  install dialog. On iPhone and iPad it shows three steps instead (Share,
  Add to Home Screen, Add), with the reason: Safari can clear a website's
  data after 7 days without a visit, and a Home Screen app keeps it.
  It also says that the Home Screen Ikid starts empty, and offers the
  backup file that moves your data across.
- On iPhone and iPad, the welcome screen offers **Add Ikid to your Home
  Screen first**, before anything goes in.
- **Not now** means not now: the card comes back at most once, after an
  import at least a week later, and then never. It waits while the backup
  reminder is showing (a backup matters more), and never shows once Ikid
  is installed, in the demo, or in the installed Ikid.

**Ikid in a browser runs only its own code, works offline, and updates when you say so**

- The app and the demo now tell the browser to run and load nothing that
  didn't come from their own site: no other origin, no inline script, no
  eval (a Content-Security-Policy in the page). The build checks the policy
  is there and that the page needs nothing it forbids.
- The service worker now keeps every file of the version you're using,
  including the PDF reader, so a PDF statement imports with the network off.
- A new version no longer takes over by itself. When one is ready, a small
  notice says **A new version of Ikid is ready** with **Update now** and
  **Later**. Update now saves anything still waiting to be saved, then
  reloads once into the new version. It stays out of the way during an
  import. If you update in one tab, the others say so and offer a reload.

**Ikid in a browser gets its own address; the demo forgets again**

The site now builds two things from the same client: the app at `app/`, and
the demo at `demo/`. The landing page's **Use Ikid** goes to the app, **Try
the demo** to the demo.

- **The app** starts on the welcome screen, keeps your data in this
  browser, and can be installed (its manifest covers `app/` only).
- **The demo** is sample data again, held in memory: reload and it starts
  over, and it can't be installed. It no longer offers "Start with my own
  data" or a restore, because a demo that keeps real money is a second,
  unmarked copy of the app. Where it used to, it says **Use Ikid with your
  own data →** and links to the app.
- The two share one origin, so every bit of browser storage is now named per
  build: the database, the cross-tab channel, the save lock, the service
  worker's cache and the small settings kept in local storage. Before this,
  each one's service worker deleted the other's cached files.

The published demo never kept data, so nobody has data to move: keeping
data in the demo only ever existed on this unreleased branch.

**Paying off a credit card no longer counts as income**

A card statement lists your payment as a credit ("CAPITAL ONE MOBILE PYMT",
"PAYMENT THANK YOU"), and Ikid counted it as money coming in. It now knows the
usual ways card issuers write a card payment ("MOBILE PYMT", "ONLINE PYMT",
"PYMT THANK YOU", "INTERNET PAYMENT", "AUTOMATIC PAYMENT") and treats them as
a move between your own accounts, on the card and on the checking account that
paid it. The words are specific on purpose: a bare "ONLINE PAYMENT" would also
catch real bills.

**The site's address is www.moneychecked.com**

`site.config.json` now points at `https://www.moneychecked.com/`, `site/CNAME`
tells GitHub Pages the domain, and the checker also covers the 404 page's link
home. `npm run preview:site` serves the built site the way Pages does
(`--host` to open it from a phone on the same Wi-Fi). See
`docs/CUSTOM-DOMAIN.md` for the DNS steps, which must be done before this is
merged.

**The Planner uses your imported month, not $0**

After a first statement the Planner said you earn and spend $0.00 a month
and warned that a $30k car would put you cash-flow negative. It always set
aside the last month of the series as unfinished — right for the installed
app, whose series ends today, but in the browser the series ends at your
latest data, so your only month was thrown away. Now only the current
calendar month is treated as unfinished.

Also: "Not now" on "Keep a copy somewhere safe" quiets the backup reminder
too, until something changes; and when everything in a file is already in
Ikid, the one-tap "Import all anyway" isn't offered — it would double every
total. Rows can still be ticked one by one.

**Smaller fixes from the design re-check**

- The backup reminder now updates as soon as you add, edit or delete a
  transaction by hand. You no longer have to reload to see "1 new
  transaction since your last backup". It also stays hidden while the import
  dialog is open, so you aren't asked twice.
- When the import's done step offers **Save a backup file**, that's the only
  red button. **See your dashboard** turns red again once you've saved or
  said "Not now". The done step's "skipped N already in Ikid" now counts the
  rows you left unticked, so it no longer says 0 on a re-import.
- If everything in a file is already in Ikid, the review says "All 15 rows
  are already in Ikid. Nothing new to import." and offers **Close**, instead
  of a green "Everything has a category." beside "Import 0 transactions".
- **Add a transaction by hand** starts on Expense with no category, not
  Income and Salary. If you have only one account, it's already picked.
- **Restore from a backup file…** and **Add transactions from a backup file**
  in Settings now show a focus ring when you reach them with Tab.
- On phones and tablets, these are now at least 44 px tall: the links on the
  empty dashboard, "Select all N matching", Month / Year to date, the items in
  the account menu, the menu's ✕, the ✕ beside each rule, "About Ikid" on the
  start screen, and "Import anyway".
- The account menu closes on Escape and gives focus back to its button.
- Smaller things: the sample-data banner and the start screen's warnings
  have a full border instead of a stripe down the left side. The Edit dialog
  uses plain words ("Leave out of my totals", "Use this category for this
  shop from now on"). Account types read "Checking", "Credit card" and so on
  everywhere. Phone review cards show dates as "Nov 21, 2026". The page name
  in the header is hidden on the narrowest phones, so ↑ Import stays on one
  line.

**Importing the same statement twice no longer doubles your totals**

Ikid used to check for duplicates only within the account you picked. If you
imported a statement into "Chase checking" and later imported it again with
"Not sure — skip for now", every transaction was added a second time. Now the
review flags any row whose date, amount and description are already in Ikid,
whatever the account. It says where: "Already in Ikid (in Chase checking)" or
"(no account)". These rows are left out unless you tick **Import anyway**.

The import dialog also starts on a sensible account. If you have one account,
it's chosen for you. If you have several, it picks the one you last imported
into. "Not sure — skip for now" is still there, but Ikid never picks it for you
once you have an account. If you type a name for a new account and choose the
file without pressing **Add account**, Ikid now creates that account and uses
it, and the review says "Added Chase checking."

**Settings that make sense in a browser**

In the browser, Settings now starts with **Backup & restore**: when you last
saved a backup file, **Save a backup file**, and **Restore from a backup
file…**, which asks first in a real dialog, names the file, and offers to save
what you have before it's replaced. Adding transactions from a backup file,
without replacing anything, is under **More options**. After a restore, Ikid
opens your dashboard with a green "Restored 15 transactions from …" message;
there's nothing to reload. Next comes **Where is my data?**: where it's
stored, whether the browser has agreed to keep it (with **Ask the browser to
keep it**), roughly how much space it takes, and what would remove it.

The password, profile and database cards are gone from the browser, where they
could only refuse. The sample data card shows only when Ikid is empty or
showing sample data. The avatar menu and sidebar no longer mention profiles,
SQLite or "demo".

Restoring a backup file no longer leaves a "you haven't saved a backup"
reminder: the file you restored counts as your last backup, and its
transactions don't count as new. Adding from a backup file keeps your own last
backup time, and the added transactions don't count as new either.

In both versions, Settings' confirmations (undo an import, assign imports to
accounts, replace from a file, restore a database file) are now proper dialogs,
and success messages are green and appear in the card that produced them. The
installed app keeps its own Settings cards and labels. On phones, the
dashboard's category rows and its "12 mo"/"YTD" switch are now big enough to
tap.

**"Keep a copy somewhere safe" after your first import**

In the browser, your data lives only in this browser on this device. Right
after your first import, Ikid now says so and offers **Save a backup file**.
Later imports say how many transactions you've added since your last backup.
The reminder strip now appears only when there's something new to lose: you've
never saved a backup file, you've imported transactions since, or your last
backup is a week old and you've made changes since. If nothing has changed, it
stays away, however long ago the backup was. It shows straight after an import,
with no reload needed, and **Not now** hides it until something changes.

Ikid no longer asks the browser to keep its data on its own after the first
save. Firefox showed a permission prompt for that, and with no context it
looked suspicious. It's now asked only when you click Save a backup file. Saving
a backup in one tab while another tab has made changes now picks those changes
up first. The backup file then includes them, and the backup time is never
dropped without a word.

**"IRS" no longer matches First National Bank**

A rule keyword that ends in a space means a whole word — "IRS " for tax
payments, "CON ED " for the utility, "QT " for the petrol station — but the
space was being trimmed before matching. So "FIRST NATIONAL BANK" was filed as
Taxes and "BACON EDITION" as Utilities. A space at either end of a keyword now
means the word starts or ends there; keywords without one match anywhere, as
before. Restoring a backup from the old browser version also puts built-in
rules back at their normal rank, so they can't outrank your own corrections.

**A first import comes out right, and the review says which rows to check**

Importing a normal bank statement with the built-in rules used to get several
rows wrong. Rent paid by Zelle was hidden as a transfer, so a month that spent
$2,388 showed as $538 and a 63% savings rate as 92%. Safeway, Whole Foods
("WHOLEFDS") and PG&E had no category at all. Payments to a person through
Zelle, Venmo, Cash App or Apple Cash now count as spending. "Transfer to
savings" is still left out of your totals, because moving money to savings is
the saving. More grocers, utilities, internet providers and gas stations are
known, and "RENT-A-CAR" is Travel, not Housing. New rules apply to people
starting fresh. Rules you already have and transactions already imported are
not changed.

The category you pick while importing now decides whether a row counts.
Before, a row whose bank text said "TRANSFER" stayed out of your totals even
after you picked Housing for it. In the browser, a correction you made while
importing ("COSTCO is Shopping") now beats the built-in rule on the next
import, as it already did in the installed app. Your saved data gets this
fix once, the next time you open Ikid.

The import dialog asks "Which account is this statement from?" and can add a
new account right there. The review starts with "Check these 2 before
importing", followed by the reasons: how many rows need a category, how many
are left out of your totals, and how many are payments to people. One tap
filters the list to each group, and each flagged row says why it was flagged.
When the import finishes, you can see your dashboard or add another statement,
and you're told if any rows still need a category. The dashboard shows a
"Finish setting up" card while the month has uncategorised transactions. "Import 1
transactions" now reads "Import 1 transaction".

**Ikid in the browser asks how you want to start, and saves nothing until you choose**

A first visit used to fill the browser with two years of invented numbers and
save them before you had said what you came for. Now the first screen asks:
start with your own data, try the sample data, or bring back a backup file.
Nothing is stored until you pick one, and the choice is remembered. A private
window says up front that it won't keep anything. Data Ikid can't read, or that
a newer Ikid saved, still opens read-only instead of this screen.

An empty Ikid now shows "Add your first statement" and how to get one from your
bank, instead of a dashboard of zeros. Restoring a backup says how many
transactions came back, and is saved before the page reloads.

The words changed too. The banner says "Sample data" and "Start the sample
over", and both of its questions are proper dialogs with plain answers. The
page that introduces the browser version no longer talks about `npm` or a
sandbox: it says your statements are read and kept on this device, with no
account to create. The menu button, the account button and the ⓘ in the banner
are now 44px on touch screens.

**Ikid works on a phone, and its dialogs work with a keyboard**

On an iPhone, the transactions list and the import review were wide tables:
you scrolled sideways to find the amount, and buttons and checkboxes were too
small to hit reliably. Below 640px both are now cards. Each card shows the
merchant and amount on the first line and the date, category and account under
it. Tap a transaction to edit it. The checkboxes still drive bulk edit. In the
import review each row has a full-width category picker. The review now
mentions only rows that need you: "Already in Ikid" with an "Import anyway"
box, or "Couldn't read this row" with the reason. On touch screens, buttons
and fields are at least 44px tall.

Dialogs are now real dialogs. Tab stays inside them, Escape and a click
outside close them, a screen reader announces their title, and focus returns
to the button that opened them. While a statement is being read or saved, the
import dialog can't be closed halfway. The import drop zone can be reached with
Tab and opened with Enter. On a phone it says "Choose a statement file".

**Two tabs can't erase each other's changes**

With Ikid open in two tabs of the same browser, whichever tab saved last
silently replaced what the other had saved. In browsers without the tab-to-tab
messaging Ikid relied on (Safari before 15.4), a tab left open on old data
wrote over newer changes the next time you used it.

Now each save checks that the stored data is still what that tab last saw,
and writes nothing if another tab has saved since. Before every change, a tab
checks for newer data and loads it first, then applies your change on top. If
two tabs save at exactly the same moment, the second tab loads the first
one's data and tells you so. If its own last change couldn't be kept, the
notice says that too, so you can make it again.

**A new profile no longer starts with another profile's investments**

Creating a profile copies the current database and wipes it. The wipe missed
investment accounts and property, their quarterly history and snapshots,
merchant merges and saved calculations — so a new person's profile could open
showing someone else's 401k. Every table is now wiped (a test checks the list
against the schema), and the file is compacted afterwards so the deleted rows
don't linger in it either.

**Backups keep investment quarters, account types and merchant merges**

A JSON backup left out three things: the quarterly history of investment
accounts, which kind of account each one is (401k, Roth and so on), and the
merchants you had merged. Restoring one lost all of them, and the next
statement brought the merged shops back as separate merchants. Whether a
transaction was marked as reconciled was lost too. This happened in the
browser version and the installed app alike.

The backup file is now version 2 and carries all of these. Older files still
restore. "Replace all" now clears everything a backup can hold before loading
it. Before, the browser version kept the old quarters, attached to accounts
that no longer existed. Backups made by the old browser version get proper
duplicate fingerprints when you restore them, so importing the same statement
afterwards is still caught as a duplicate.

**The browser version finds the same duplicates as the installed app**

The browser version fingerprinted each transaction with a stand-in hash, not
the SHA-256 the installed app uses. The same transaction got a different
fingerprint in each place, so after moving data between them, importing a
statement again added every row a second time.

Both now run the same SHA-256 code (`@noble/hashes`, which works offline in
the browser and on the server). Data already saved in a browser is updated
when the page next opens. Each fingerprint is rebuilt from the merchant name
used at import time, even if the merchant has since been renamed or merged.
Rows you chose to "import anyway" stay marked that way, and no two
transactions end up with the same fingerprint.

**The browser version never saves over data it can't read**

Data saved in the browser was treated as "nothing here" whenever it came from
another version of Ikid or a read hiccupped — and the sample data was then
generated and saved over it. An update, an old copy of the page still cached,
or one bad read from browser storage could wipe someone's records.

Now data from an older version is updated in place and kept. Data from a newer
version, or data that can't be read, is left exactly as it is: the page opens
read-only, refuses every change (including reset, restore and "start with my
own data"), and the banner explains what happened and offers a reload.

**The demo has investment history, so the feature isn't empty there**

The demo's two investment accounts were untagged with no quarters, so a visitor
met an amber "a quarter has closed" nag and two empty tables — the feature
looking broken on the one page most people ever see.

They're now tagged (brokerage and 401(k)) with six quarters each, **derived
from the same monthly snapshots the net-worth chart is built from** rather than
generated alongside. That matters: a parallel series would drift the first time
either was touched, and the disagreement would look like a bug in the feature
rather than in the fixture. The contribution figures are the generator's real
ones, so the growth column isn't fiction.

Some of those quarters are down. A demo where every quarter is up teaches
people to ignore the column that exists to show when they aren't.

**RSUs: vested and unvested are tracked apart**

An RSU account now records how much is **still unvested** alongside the vested
balance, each quarter — matching what an equity portal shows.

Unvested is **never added to anything**. Not net worth, not the retirement
planner. Unvested shares are a promise conditional on still being employed when
they vest; leave, and they're gone. Counting them as a balance overstates what
you have, and letting them reach the retirement bridge is the sharper version of
the same mistake — that calculation is deciding whether you can afford to stop
working, and shares you may never receive are the last thing that belongs in it.

It's shown rather than hidden: "Plus $80,000 unvested, not counted above." The
wording is the feature.

Two smaller things fall out of the split:

- **Growth is computed on the vested balance only.** Unvested value rising with
  the share price is a bigger promise, not a gain you've made.
- **The quarter reports what actually vested** — the fall in unvested value —
  and says nothing rather than guessing when the previous quarter's figure is
  unknown. A new grant landing (unvested going *up*) reports zero vested, not
  negative.

The fields only appear on accounts tagged RSU, and the labels change with them
("Vested at end" rather than "Ending balance").

**Adding an investment account asks for the quarter, not a single number**

The new-account form now has an **Opening quarter** block — beginning balance,
contributed, ending balance — so an account arrives with a history rather than
one figure and a prompt to come back later. The quarter defaults to the one
that most recently closed and the growth figure updates as you type, which is
what makes the "Contributed" box feel like it's for something rather than
paperwork.

**Units and price per unit moved below, under "Optional detail."** They were
first and the balance was a footnote, which is backwards: a 401(k) statement
gives you a dollar figure, not a share count, so share tracking is the
exception. Fill them in and the ending balance is derived from them; leave them
blank and the balances are enough.

**Fix: an investment account could only be added as $0**

The new-asset form hid the value box whenever units were available — which is
always, for investments — leaving a footnote labelled "Or starting value"
tucked under Units/shares as the only way to enter a balance. Units are marked
optional and a 401(k) statement gives you a dollar figure rather than a share
count, so the ordinary case was being served by the fallback, and anyone who
didn't notice it added the account as empty.

"Current value ($)" is now a first-class field for investments too. Units and
price stay below as optional detail: fill them in and the value is worked out
from them and the box says so, otherwise you type the balance.

**Investments: what you put in, and what the market did**

A balance cannot answer "how am I doing". An account that went from $94,000 to
$102,400 looks like an $8,400 gain and may be a $2,400 gain on top of $6,000 of
your own payroll deferrals — and a net-worth screen that doesn't separate the
two flatters you in the same direction every quarter of a rising market.

Investment assets can now carry an **account type** — 401(k)/403(b), rollover
IRA, Roth, HSA, RSU, or taxable brokerage — and a **quarterly record**: opening
balance, what you contributed, closing balance. The app derives the rest.

Quarterly on purpose. These numbers come off a statement you have to go and
fetch; asking monthly gets you stale entries or invented ones, and four times a
year is a chore people finish. Nothing nags you in between — the prompt only
appears once a quarter has actually closed, and never for the quarter you're
standing in, whose closing balance doesn't exist yet.

Three storage rules keep a series honest, each with a test:

- **The opening balance is carried, never retyped.** A quarter's open and the
  previous quarter's close are the same moment; letting them differ puts an
  invisible discontinuity in the series that no screen can explain. Only an
  account's first quarter asks.
- **Correcting a quarter moves every later opening balance with it**, or fixing
  a typo in Q1 leaves Q2 opening at the old number — the same discontinuity by
  another route.
- **A quarter writes a net-worth snapshot**, so the Investments view and the
  net-worth chart can't disagree about the same account.

Returns use Modified Dietz — contributions are credited with half a quarter of
exposure, because payroll deferrals arrive across the quarter rather than on day
one. Counting them as present throughout understates the return; counting them
as absent overstates it.

**The Retirement planner can start from these balances.** Its four buckets are
the same four tax treatments, which is why the account types are what they are.
It's offered as a button rather than applied on load: those inputs may have been
tuned deliberately for a what-if, and overwriting that silently has no undo.
Roth *basis* comes from recorded contributions, not the balance — the bridge
planner spends basis before 59½ and can't touch the earnings, so using the
balance would overstate what's reachable early.

Also fixed while building this: **creating an asset with a zero value no longer
writes a snapshot.** A snapshot asserts "this was worth nothing on this date",
which is usually a placeholder rather than a fact — and because an asset shows
its latest snapshot, today's placeholder zero outranked every balance you then
back-filled. You'd add a 401(k), record last quarter, and net worth would still
read zero.

Investment balances already only move when a snapshot exists — net-worth history
carries the last known value forward rather than interpolating — so quarterly
updates don't invent month-to-month movement in between.


**Fix: transactions on the 1st counted toward the previous month (west of UTC)**

Dates are stored as calendar days at UTC midnight, but month windows were
built in local time. In the Americas, every transaction on the 1st (salary,
rent) fell into the previous month, and the next month's 1st fell into
this one. A test month with $1,000 salary on 1 October showed October as
$0 income in New York. East of UTC, the previous month's last day leaked in
instead. CI runs in UTC, where the two agree, so nothing caught it.

- Affected: the dashboard, monthly, weekly and yearly series, the month
  breakdown, the spending plan, budgets, insights, the heatmap, net-worth
  history, goal deadlines (a 1 April deadline read as March), and the
  transaction list's "to" date filter (filtering to 31 October also showed
  1 November). Both the installed app and the browser version were affected.
- All calendar arithmetic now goes through `server/src/services/calendar.ts`,
  in UTC. Local time is read in exactly one place: "today" is the date where
  the user is.
- Net-worth values are now stored as calendar days too. They used to be local
  noon, or the moment of saving, which on a western evening was already
  tomorrow.
- A lint rule rejects local-time date getters and `new Date(y, m, d)` in
  server code and the browser engine. `month-boundaries.test.ts` runs both
  apps in New York, Los Angeles, Kiritimati (UTC+14) and UTC.
- Your data is unchanged and needs no migration: stored dates were already
  correct, only how they were grouped was wrong.

**The browser version: start with your own data, and import statements**

- **Start with my own data** clears the demo to an empty Ikid (default
  categories and rules), saved in the browser. Reset and load-demo refuse to
  run over your own data.
- **Statement import works in the browser.** CSV and PDF files are read inside
  the tab and never uploaded. Preview uses the server's own parsing,
  categorisation and duplicate detection, now shared as `importCore.ts`; PDFs
  are read with pdf.js, which a test checks gives the same rows as the
  server's pdf-parse on a real PDF. Learned rules and merchant merges carry
  over to later imports, as on the server.
- Import into the generated demo is refused, so a real statement never mixes
  with invented transactions.
- **Backup and restore in the browser.** "Download a backup" saves the same
  lossless JSON export an install makes, and it restores (merge or replace)
  in the browser or in an install. Previously the browser's export link
  pointed at a server that isn't there, and its export was partial. A strip
  reminds you when you have data and no backup in the last 30 days. The
  `.db` controls are hidden in the browser, where there is no database file.
- The browser version no longer re-saves everything on every page view (the
  usage ping counted as a change).

**The browser version now remembers what you do**

The in-browser app used to live in memory only: reload, and everything you'd
changed was regenerated away. It now saves to the browser's own storage
(IndexedDB) after every change and picks up where you left off — no server, no
account, nothing sent anywhere. First step towards a version anyone can use
from a link without installing anything.

- Saves are debounced into one atomic write and flushed when the tab is hidden.
- Snapshots are versioned; an incompatible one is ignored, not misread.
- Open tabs pick up each other's saves; ↺ Reset clears the saved copy too.
- If the browser can't store data (private window, quota), the banner says so
  instead of letting changes vanish silently.

**Fix: merchant variants of your own shops wouldn't stay merged**

"Walmart", "WAL-MART" and "WM SUPERCENTER" have always collapsed into one
merchant; "Maleda Market" and "Maleda" didn't. Two separate causes, both fixed.

**1. The city/state stripper was eating the merchant's name.** `extractMerchant`
removed a trailing city and state code with `[A-Z .]+` for the city — and a
character class containing a space matches *across* words, so it deleted
everything between the first word and the state:

    HOME DEPOT ATLANTA GA          ->  "Home"
    TRADER JOES DECATUR GA         ->  "Trader"
    WHOLE FOODS MARKET ATLANTA GA  ->  "Whole"
    MALEDA MARKET ATLANTA GA       ->  "Maleda"

That is how one shop becomes two merchants: the same store arrives as "Maleda
Market" on a line without a city and "Maleda" on one with it. It had also
quietly disabled every brand alias needing more than one word, since
`^HOME DEPOT` cannot match "Home".

Now it takes one city word, and a second only when the first is the tail of a
famously two-word city ("SANDY SPRINGS", "NEW YORK"), with a short list of
business words — MARKET, GRILL, PHARMACY — that are never a city in that
position. Erring short leaves a stray city word occasionally, which is visible
and fixable; erring long deletes the merchant's own name and looks like correct
output, which is how "Home Depot" became "Home" and stayed that way.

**2. Merges didn't survive the next import.** The brand list is applied on every
merchant upsert, so Walmart could never come apart. A merge *you* performed only
rewrote existing rows — so the next statement containing "MALEDA MARKET" found
no merchant by that name and created it again, right beside the one it had just
been folded into. The merge appeared to work and then silently came undone.

Merges are now remembered: a new `MerchantAlias` table records each source name
against the target, and merchant lookup consults it before anything else. Your
own merges now behave exactly like the built-in brand list. Only actual merges
write rows there, so it records decisions rather than guesses.

**Merged merchants are named after the spelling you see most**, not the shortest
one — "Maleda Market" over "Maleda" when that's what the statements say. The
shortest name is still what decides things *belong* together, which is a
different question from what to call the result. Brand groups keep the brand
name, or the usage rule would relabel Walmart as "WM Supercenter".

Existing data: press **Auto-merge similar** in Settings → Merchants once after
upgrading. It'll combine what's already split and remember it.

Also, the demo's Auto-merge was a stub that returned zero and reported success.
It runs the real grouping now — the pure half moved to `merchantCore.ts` so the
demo can import it without dragging Prisma into the bundle.

**Fix: the row menu opened about two rows too low**

Reported as intermittent, which is what made it interesting. The placement
arithmetic was right — measured in a real browser against a copy of the app's
shell, the menu landed 4px under its trigger in every variant.

The cause was one line of CSS. `.card` runs `animation: rise` on mount, and
`rise` animates `transform`. A transformed element becomes the containing block
for its `position: fixed` descendants, so for the 0.35s that animation runs, a
menu positioned from `getBoundingClientRect()` — viewport coordinates — is
resolved against the *card* instead of the window, landing offset by the card's
distance from the top of the viewport. The sticky header plus the page padding.
About two table rows.

And re-renders restart the animation, so it happened after every refresh rather
than only on first load — hence "sometimes".

The menu now portals to `document.body`, which is what mature menu components
do and for this exact reason: nothing between it and the root can establish a
containing block, clip it, or trap it in a stacking context. Fixed positioning
still does the job it was chosen for, keeping the menu out of the table's
`overflow-x-auto` wrapper.

While in there: the menu now follows its trigger as you scroll instead of
closing, and closes only once the row leaves the viewport; focus is set with
`preventScroll`, so opening a menu can't scroll the page under it; and the
trigger gained a caret, since "⋯" says there is more but not that it opens
downward.

The hazard is noted in `index.css` next to the animation, because the next
`position: fixed` thing placed inside a card will hit it too.

**One row menu instead of Edit and Delete side by side**

Twenty-five rows of two buttons each is a lot of chrome for actions you take
occasionally — and it leaves a destructive action permanently one mis-aimed tap
from a routine one. Both now live behind a single "⋯" per row.

The menu is fixed-positioned and measured from its trigger, which looks like
over-engineering and isn't: the table sits inside `overflow-x-auto`, and CSS
promotes the other axis to `auto` as soon as one axis isn't `visible`. An
ordinary absolutely-positioned dropdown is therefore clipped by the scroll
container on exactly the rows where it opens downward — the last ones on the
page. It flips upward when there's no room below, closes on Escape, outside
click, scroll and resize, and returns focus to the trigger.

The geometry lives in `lib/menuPosition.ts` as a pure function, because a menu
rendered off-screen still "works": every handler fires, nothing throws, there's
just nothing to see, and you'd only catch it by scrolling to the last row of a
long table and clicking. A test sweeping every trigger position found an
off-by-four — with exactly enough room below, the menu didn't flip and the 4px
gap pushed its last four pixels past the bottom of the window.

**Delete transactions, find duplicates, and undo it**

There was no way to remove a transaction from the UI at all — the API had a
delete route, nothing called it. Now there's Delete on each row, in the edit
dialog, and on the bulk bar.

**Undo rather than a confirm.** The server returns the full rows it deleted, and
the client holds them for ten seconds behind an Undo. That is real undo without
an `archived` column and every query, total and report in the app learning to
exclude it. It also beats a dialog: people dismiss confirms reflexively, and a
confirm does nothing once the thing is actually gone. A single row deletes
straight away; bulk still asks, because ten rows vanishing at once is harder to
recognise as a mistake from the list afterwards.

The toast waits ten seconds, not three — the moment you realise you deleted the
wrong row is the moment after you look at the list again — and its timer stops
on hover, so reaching for Undo isn't a race.

**Finding them.** Worth knowing first: `Transaction.hash` is `@unique`, so exact
duplicates cannot exist. Anything duplicated got there one of two ways, and the
new **Find possible duplicates** view separates them:

- **Imported over a warning.** When someone ticks "import anyway", the row is
  stored with a `:dup-` suffix on its hash so the unique constraint lets it
  through. That marker means the app already knows, exactly and for free, which
  rows were double-entered. No guessing.
- **Same merchant and amount within three days.** The case the hash genuinely
  can't see: one charge, two postings, a description the bank reworded.

Three days, not thirty, and merchant has to match. A tool that calls every
Netflix payment a duplicate gets dismissed unread — and then the one time it's
right, you click through it anyway. Running an earlier, looser version over a
year of data paired a $5.98 transit fare with a $5.98 coffee the next day: same
number, unrelated events, and the offered action is deletion. Erring narrow
misses some real duplicates, which is the right way to be wrong here.

Groups are ordered certain-first then by amount, largest first, so working down
the list is working through the part that distorts the numbers most. Nothing is
deleted automatically and there's no "remove all" — the exact group could
support one, the near-match group couldn't, and a button that's safe for half
its input is worse than no button.

**The demo now contains one deliberate double-charge**, because the screen was
otherwise permanently empty there — and an empty screen reads as "this feature
does nothing" rather than "your books are clean". Both legs cost the same, so
every accounting invariant still holds.

Two things the existing guards caught while building it: the planted row used a
category that isn't in the defaults, and its description — "…PURCHASE" —
contains "chase", which tripped the real-brand-name tripwire.

**Bulk edit sets the category, not just the account**

Ticking rows in Transactions could only ever do one thing to them: assign an
account. Categorizing — the far more common cleanup after an import — had to be
done a row at a time.

The bar is now `Set [Account ▾] to [value ▾]` rather than a bare account
dropdown, which keeps it to one row on a phone and makes a third field cost
nothing later.

Three decisions behind it:

- **A transfer-type category sets `isTransfer`.** This is the one that would
  have been a real bug. Transfers and Savings are excluded from income and
  spending through that flag, so moving nine months of internal transfers into
  the Transfers category *without* setting it leaves them counted as spending —
  and every total on the dashboard, every savings rate and every budget is
  quietly wrong, with nothing on screen to suggest it. Single-transaction edits
  already did this; bulk now does too, and a test fails if it stops.
- **It sets the flag, never clears it.** Moving rows into an ordinary category
  leaves an existing transfer flag alone, matching what a single edit does. The
  flag is also set by hand and by transfer detection, and a recategorize is not
  evidence that something stopped being a transfer.
- **No rule learning.** Editing one transaction remembers merchant → category
  and applies it to future imports, which is right when you have looked at the
  row in front of you. From a bulk selection it would write a rule for every
  distinct merchant in it, so one careless drag teaches the importer a dozen
  wrong associations that then apply silently, forever, to data that doesn't
  exist yet. The bar says so in a line when a category is chosen, because
  behaviour that differs from the obvious neighbouring case should say so rather
  than surprise someone later.

Also: **"Select all N matching" now confirms before it writes.** One click
selects everything behind the current filter and the next can rewrite all of
it, with no undo. Ticking thirty boxes is a decision made thirty times; this is
a decision made once, about a number you may not have read. Explicitly ticked
rows still apply without a dialog — a confirm on the ordinary case is one
people learn to dismiss unread, which would cost the warning its meaning where
it matters.

An empty id list is now rejected rather than treated as "no ids, so match
everything", which would have turned a stray click into a full-ledger rewrite.

**Also unreleased: dashboard, dependency and upload fixes**

- **The dashboard says "month to date" while a month is in progress.** From
  the 15th to the end of a month it opens on a month holding one paycheck
  against most of its spending, and showed e.g. a red −21% savings rate with
  nothing to say the month wasn't over. The summary now carries `complete`;
  while it's false the dashboard labels the month, the Savings Rate card reads
  "month to date" and isn't coloured good/bad yet, and the Cash Flow title
  reads "<Month Year> to date" (#18)
- **Production dependency advisories cleared** (#19): proxy-addr (critical),
  body-parser, papaparse, react-router, qs, and zod 3 → 4. Under zod 4 an
  optional field with a default fills the default in when its key is missing,
  so every PATCH built with `.partial()` would have reset the fields it left
  out — renaming a goal would have zeroed its saved amount. PATCH routes now
  use `patchSchema()`, which drops defaults first
- **multer 1.x → 2.x** (#20). A rejected upload is now a 413 ("That file is
  too large to upload.") or a 400 naming the wrong field, instead of
  "Internal server error"
- The demo test that judged the savings rate on whatever month the dashboard
  opened on failed in the second half of every month; it now checks finished
  months, with the clock faked across a year (#17)
- README roadmap brought up to date (#21); the last old app names (Menged,
  Eked) replaced with Ikid outside the rename migration
- This changelog: bills, reconciliation and demo mode added to 0.7.0, where
  they shipped; and the "Unreleased" list that had been left below 0.6.0
  sorted into the releases it actually went out in (0.6.0 and 0.7.0)

## 0.7.0 — early-access routes, a real address, installable on a phone

Desktop installers build from the `v0.7.0` tag as usual. There is no mobile app
and no app store — "mobile" here means the same responsive client, installable
to a home screen.

**Installable on a phone**

The app has been usable on a phone since the mobile navigation landed; it just
couldn't be *kept* on one. Now it can: a web manifest, a maskable icon, and the
Apple-specific tags iOS reads instead of the manifest. Add to Home Screen on
iOS, Install on Android and desktop Chrome.

Four decisions inside that are worth writing down:

- **Every path in the manifest is relative.** One file has to serve the app at
  a server root and the demo at `/ikid/demo/` — and `/demo/` after a domain
  move. An absolute icon path works in one and 404s in the other, and a 404
  icon doesn't error; the browser just quietly declines to install.
- **The service worker never touches `/api`.** Chromium won't offer to install
  without a service worker that has a real fetch handler, but a cache in front
  of a finance app is a way to leave someone's transactions on a shared laptop
  after they log out. The shell — HTML, hashed assets, icons — is identical for
  every user and carries no account data. Nothing else is cached, in either
  direction, and the bypass is tested by running the actual handler.
- **No service worker in the desktop app.** Electron serves the client over
  `http://localhost`, which counts as a secure origin, so it would register
  there quite happily. It has nothing to offer an app that is already
  installed, and one thing to cost: desktop updates replace the client bundle
  wholesale, and a cache in front of that is how a freshly updated app keeps
  serving the old build.
- **The demo is deliberately *not* installable.** A home-screen icon is
  divorced from the banner explaining that none of the data is real. Someone
  would install what they took to be the app and then find their money is
  somebody else's. The manifest link is stripped from the demo build and the
  build verifier fails if it comes back. The service worker stays, so the demo
  works with the network off — which for an app claiming your data never leaves
  your machine is a demonstration rather than a promise.

Icons are generated from the brand mark by `scripts/build-icons.sh`. Note that
`client/public/brand/*.svg` are an older green palette referenced by nothing;
generating from those would have put an icon on people's home screens in a
colour that appears nowhere else in the product. A test pins the icon to the
same red as the favicon.

**One place that says where the site is deployed**

Groundwork for moving off `damare42.github.io/ikid/` onto a real domain
(`docs/CUSTOM-DOMAIN.md`), and a fix for a trap found while planning it.

The deploy base `/ikid/` was written down three times: a `--base` flag in the
demo build script, the same string hardcoded in the build verifier, and the
absolute URLs in the site's `<head>`, `sitemap.xml` and `robots.txt`. Moving
domains means changing all of them, and neither way of getting it wrong looks
wrong:

- Wrong base — a valid page whose every asset 404s. White screen, no server
  error, nothing in the build to catch it.
- Stale canonical tag — the site keeps telling search engines that the *old*
  address is the real one, so the new domain never ranks. No visible symptom
  at all, and a months-long feedback loop.

Now `site.config.json` holds the origin and base, `vite.config.ts` and
`verify-demo-build.mjs` both read it, and a new `scripts/verify-site-urls.mjs`
asserts that `site/CNAME`, the config and every absolute URL agree — including
the specific case of a custom domain left with a project-path base. It runs in
the Pages workflow, so a half-finished domain move fails the deploy instead of
shipping. Verified by actually performing a move against a placeholder domain
and checking the guard fires in all three directions.

Switching domains is now: write `site/CNAME`, edit two values, run one `sed`.

**The online plan, rewritten against the code**

`docs/ONLINE-PLAN.md` was drafted before a lot of what it proposed got built.
Re-checked against the source: its Phase 1 is essentially done — Docker, Caddy
with automatic HTTPS, backups, rate limiting, scrypt with per-credential salts,
CORS and secure-cookie flags, per-account database isolation, data export.
Phase 2 has not been started, and the gate is smaller and harder than the plan
implied: **there is no email address on an account**. Not a feature so much as
a missing column, and verification, password reset and breach notification all
hang off it. Today a forgotten password means the data is gone permanently —
fine for software you installed, not for a service someone signed up for. Nor
is there account deletion or CSRF protection.

So the plan now records a decision rather than a roadmap: move the site to a
domain we own; defer the hosted app; keep `app.<domain>` unused so the option
stays open. Plus a short list of what would change that decision, written down
so the pause stays a position instead of becoming a drift.

**Two more doors out of a 401k before 59½: the Rule of 55 and 72(t)**

Checked the retirement section against a Money Guy Show episode on retiring
early, on the theory that a planner's list of methods is a good audit of the
app's. Five methods; the app had three (taxable brokerage, Roth conversion
ladder, Coast FIRE in the Calculators). It had no notion of the other two, and
the gap was not neutral — the bridge planner stated flatly:

> Traditional 401k/IRA dollars don't help the bridge at all — that's exactly
> what the ladder converts out of.

Which is wrong in the expensive direction for the people the page is most for.
Someone retiring at 56 with everything in a 401k was told to build a five-year
conversion ladder when the **Rule of 55** would let them draw on that plan the
day they walked out. And the ladder is not available at all to someone whose
bridge is shorter than the five-year seasoning window — the page offered no
alternative, when **72(t)** is exactly the alternative.

New `services/earlyAccess.ts`, and `simulateRetirement` now returns
`accessRoutes` alongside the projection, so the page and the demo can't drift
apart. Rules verified against the IRS rather than recalled:

- Rule of 55 — separation during or after the **calendar year** you turn 55
  (50 for qualified public safety), and it is the calendar year, not the
  birthday. It covers only the plan at the employer you left: not an IRA, not a
  previous job's 401k. Rolling that 401k into an IRA forfeits it permanently,
  which makes the single most standard piece of advice on leaving a job the
  most expensive thing you can do at 55+ with plans to spend the money.
- 72(t)/SEPP — payments must continue for the **longer of five years or until
  59½**, with no additions and no other withdrawals; modifying the series
  triggers the recapture tax, which is the 10% penalty applied retroactively to
  every payment already taken, plus interest.

Presentation choices worth recording:

- The routes are ordered by how little each costs you in flexibility, and that
  ordering *is* the advice. Nobody should start a 72(t) while a taxable account
  is sitting there.
- Closed routes are shown, greyed, rather than hidden. Learning that the Rule of
  55 exists and that you miss it by a year is worth more than not learning it
  exists — retirement dates are a thing people can still move.
- The Rule of 55 carries **no dollar figure**. The plan tracks one pre-tax pot,
  401k and Traditional IRA merged, and the exception reaches only the employer
  plan. A number the app cannot stand behind is worse than no number.
- No colour on the three-step cost scale. The only ordinal pair in the palette
  is semantic in/out — money in, money out — so borrowing it would have said
  "irreversible = a loss". The words carry it.

A smoke test caught the wiring sized from *today's* balances rather than
balances at retirement — both plausible numbers, silently a decade apart. Now
pinned by a test.

**The HSA's place in the bridge, checked against IRS Pub 969**

The projection was already right: it counts the HSA toward the penalty-free
bridge only up to `annualMedical × bridgeYears`, never the whole balance. What
was wrong was everything describing it.

The rules, confirmed rather than recalled:

- Qualified medical expenses — tax-free and penalty-free at **any age**.
- Anything else before **65** — income tax **plus a 20% additional tax**. That
  is double the 10% on a Traditional account, and the threshold is 65, not 59½.
  So for general bridge spending the HSA is the *worst* account in the stack.

Three corrections:

- The label read `brokerage + Roth basis + HSA`, implying the whole balance.
  Now `HSA (medical only)`.
- Yesterday's `fundIn` list said "an HSA, for medical costs" — in a list of
  places to put money to close the gap. Beyond projected medical spending, extra
  HSA contributions are capped out of the bridge entirely, so that is the same
  error just fixed for Traditional accounts, and I introduced it. The HSA has
  moved to `notIn` with the 20% and the age 65 stated.
- The footnote now says the earnings in a Roth are not withdrawable
  penalty-free, only the basis.

One thing deliberately not modelled: qualified expenses incurred any time after
the HSA was opened can be reimbursed later with **no deadline**, so receipts
paid out of pocket become a stock of tax-free withdrawals available at any age.
That genuinely enlarges the bridge — but only for someone who kept the receipts,
which the app cannot know, so it does not assume it. The engine says so where
the cap is applied.


**The bridge plan says which account to put the money in**

It read: *"To close the $70,718 gap by age 48, invest about $279.15/mo more for
the next 13 years."* Correct arithmetic, and following it inside a Traditional
401k would have closed none of the gap — the bridge exists **because**
Traditional money costs a 10% penalty plus income tax before 59½. Adding to it
grows the pot you already can't reach while looking like progress.

The guidance was on the page, as 11px grey text below the callout. That is
backwards for a number whose correctness depends on it. The destination is in
the sentence now — *"put about $279.15/mo more into a taxable brokerage account
or Roth IRA"* — with the exclusion stated rather than implied.

`BridgePlan` carries `fundIn` and `notIn`, so the constraint travels with the
number for every consumer rather than living in one component's JSX. Pinned by
tests, including that it says Roth *contributions*: earnings inside a Roth are
not penalty-free before 59½, and saying just "Roth" is the same class of error
as omitting the account.


**The dashboard headline fits a phone instead of scrolling**

The five stat cards were a horizontally-scrolling strip. I built it that way on
the reasoning that five money figures cannot be legible at 60px each, so a swipe
was the honest failure — the premise was right and the conclusion was wrong.
Nobody swipes a dashboard. A number you have to scroll to is a number you don't
read, so the strip wasn't presenting Net Worth to phone users, it was hiding it.

Two across on a phone, five across from `sm`. At 375px each card gets 163px and
the widest value — `+$21,801` — needs 99px, so the type floor went *up* from
18px to 20px. The pairing falls out of the meaning: income against spending,
then what's left against the rate it represents, then net worth on its own line
because it is a balance rather than a flow.

Net Worth is a `<button>` now instead of a div with a click handler, so it is
reachable by keyboard and announced as the navigation it is.

**Transactions loads 25 rows, not 50**

Fifty is several phone screens of near-identical lines before the pager, which
is a lot of scrolling to discover there is a page two.


**Transactions: search out front, the other seven behind a funnel**

The filter bar showed eight controls at once. On a phone that is a **362px
block — 45% of the viewport — before a single transaction**, and you scrolled
564px to reach the first row.

Search stays visible, because searching is what people come to this page to do.
Category, merchant, account, date range and amount range moved behind a filter
button carrying a count. Anything currently applied appears as a removable chip
above the results, so nothing is hidden while it is still affecting the list —
a filter you can't see and don't remember setting is how people conclude their
data has vanished.

**A clutter audit of the whole app, measured**

Counted every control and how far you scroll before real content, at 375px:

| page | controls | before first data |
|---|---|---|
| `/settings` | **266** (205 buttons) | 1,035px |
| `/transactions` | 112 | 564px → now ~90px |
| `/retirement` | 26 inputs | **2,130px — 2.6 phone screens** |
| `/bills` | 48 buttons | page is 4,465px tall |

Retirement was the worst: seventeen numbers over two and a half screens before
a single result. Its Accounts and Strategy sections now fold, each showing a
one-line summary of what's inside — "$425,000 invested · $46,300/yr going in" —
so folding tells you what you're not looking at instead of hiding it. About You
stays open; it is four fields and the ones people actually change.

`FoldingCard` is in the shared UI for the same treatment elsewhere; Settings at
266 controls is the obvious next candidate.


**The engine tests plans against history, not just averages**

Every projection was a single smooth line: pick a return, grow the balance, read
the answer. That is a fine way to *size* a goal and a poor way to *test* one,
because withdrawals during a crash sell more shares to raise the same income and
those shares aren't there for the recovery. Two retirees with identical 30-year
average returns end up in very different places depending on the order the
returns arrived.

The app was quietly having it both ways: applying a 4% withdrawal rate *derived*
from worst-case historical sequences, while projecting on an average one.

- `marketHistory.ts` — S&P 500 total return, 10-year Treasury total return and
  CPI, 1926–2024. Real years, so every output traces to something checkable.
- `sequenceRisk.ts` — replays a plan across every start year in the record and
  reports the success rate, the worst cohort, and how close the survivors came.
  Deterministic; no RNG in an engine whose promise is auditable numbers.

It reproduces the published results: 4% over 30 years at 75% equity survives
**94.3%** of start years with **1966** as the binding cohort — Bengen's number
and Bengen's year. Median outcome is to end with more than you started, which is
the half of the story a success rate hides.

And it answers a question the app had been ducking. A 35-year-old retiring at 53
has a 42-year horizon; the record supports **3.49%**, not 4%. On 4% that plan
fails 12% of the time, and the 1966 cohort runs out 26 years in.

**Four standard rules, implemented properly**

- **Emergency fund.** Was `avgMonthlyExpenses × 6`. Sized on *essential*
  spending now — in a month with no income you stop buying the optional things —
  and scaled by income stability: 3 months for two stable salaries, 12 for a
  business owner. "Three to six months" compresses that range, and the
  compression is where it goes wrong in both directions.
- **Mortgage affordability.** The house scenario compared the mortgage payment
  to current monthly savings. It now runs 28/36 against gross income on full
  PITI including PMI below 20% down. A $450k house on $60k down turns out to
  fail at 32.5% front-end, with the real ceiling at $394k.
- **Invest vs prepay.** After-tax debt rate against after-tax expected return,
  with a 2-point margin below which it says "close call" rather than pretending
  to know — a guaranteed return and an expected one are not the same kind of
  number. An unclaimed employer match outranks both.
- **Savings rate → time to independence.** Reproduces the published table
  (10% → 51 years, 50% → 17, 75% → 7). My first version mixed income-years with
  spending-years and returned 10 years where the answer is 17; the test caught it.

**Real and nominal returns are no longer the same field**

`fireProjection` documented its rate as real; `compoundGrowth` took a bare rate
the UI labelled "Annual return". Same engine, two meanings, no conversion — and
a 30-year projection read in the wrong basis is out by about 2.4×, which looks
entirely plausible. `rates.ts` carries the basis, converts through Fisher rather
than subtraction, and results state which dollars they are in.


**The dashboard opened on an empty month on the 1st**

CI failed at 00:58 on the 1st of September asserting `income > 0`, and it was
right to. The demo's dataset stops at the day it is generated and never invents
the future, so the "current month" held nothing — and the dashboard, which asked
the API for the current month, came up blank: $0 income, $0 spending, an empty
cash-flow chart, every spending-plan bucket at 0%.

Not a flaky test. Every visitor on the 1st of a month would have seen that
screen, and so would any real user who imports statements monthly rather than
daily — for them it's the first week of every month, not one day.

`periodCore.resolveMonth` now picks the month: this one as soon as it holds
something, otherwise the most recent one that does, never a future one, and an
explicit choice is always honoured. The dashboard stopped hard-coding today's
month into the request.

The first version of this fix defined "holds something" as *any* transaction,
which was still wrong — September held two coffees and no salary, so the app
opened on a month showing $0 income and a 0% savings rate, because every
headline number there is a ratio of income. A month needs both sides of the
ledger before it is worth opening on.

The test fixtures are built from local calendar dates rather than `Z` instants:
`2026-09-01T00:58:00Z` is the 31st of August in New York and the 1st of
September in London, and a timezone disagreement between CI and a laptop is
what produced this in the first place. The suite passes under UTC, New York and
Tokyo.


**Pie charts were drawn on top of the lists beside them**

Four cards put a chart and its category list side by side in a flex row, with
the chart in a `ResponsiveContainer width="55%"` (or 50%, or 60%). That is
under-defined: the percentage resolves against the flex container, but the
item's basis is its content and it is still allowed to shrink, so the width
Recharts measured and the width the item ends up with disagree — and Recharts
positions its `<svg>` absolutely, so the overflow doesn't clip. It lands on the
list, and neither is readable.

Chart above, list below, in two columns at `text-xs`. Six categories take three
lines rather than six, so the list costs roughly the height the pie gave back.
Dashboard's Largest Categories and Conscious Spending Plan, Analytics' Category
Breakdown, and the Reports page.

The Reports card is also what **Save as PDF** prints, where the mismatch is
worse and unfixable by the reader: the print viewport is the paper, not the
window, so the container narrows while the svg keeps its screen width. The
print stylesheet now holds charts to their own box, keeps colour (browsers drop
backgrounds by default, which printed every category chip as an empty outline),
and stops a heading being split from the chart it names.


**32 measured contrast failures, from three causes**

Walked the live demo in both themes and computed the rendered contrast of every
visible text node against its actual background — 22 failures in light, 10 in
dark.

*Category chips painted their label in the category's colour.* The shipped
defaults are stock Tailwind hues, so Transportation rendered at **2.15:1**,
Groceries 2.28, Utilities 2.77, Dining 2.80. The app rebuilt its own ramps
precisely because stock hues fail as text, then handed the category defaults a
way around it. `Badge` now puts the colour in the dot and leaves the label in
body text — and that is not just a workaround, because the colour is
user-editable: no palette can guarantee a colour someone else picked is legible.

*The default palette wasn't accessible either.* The test written for the above
caught the follow-on: Utilities' dot was only 2.42:1 against its own chip.
Every default has been nudged in lightness — **hue preserved exactly**, 15 of 23
changed — until each clears 3:1 on white, on the dark panel, and as a dot on its
own tint over both.

*Chart legends inherited the series colour.* Recharts paints legend labels in
the fill colour, which quietly moves a value chosen for the 3:1 graphical rule
into the 4.5:1 text rule. The dark-mode money-out crimson measured 3.56:1 as a
legend label — a colour this project chose, used somewhere it didn't intend.
Legend labels are body text now; the swatch carries the colour.

Also: `text-rose-500` and `text-emerald-600` appeared as money and status text
with no dark-mode variant (2.80 and 3.34 on the dark panel) across twelve files,
and the 12px section kicker used `slate-400`, a token documented for icons at
the 3:1 floor, as small text at 3.16:1.


**Recurring payments were 85% of spending, because groceries counted**

The detector asked for amount similarity: three charges within 15% of the
median. On two years of data that is the wrong signal in both directions.

A shop visited twice a month for two years is 46 charges, and three landing
near the median is arithmetic rather than evidence — so groceries, fuel, dining
and transit were all reported as subscriptions, and "you spend $4,071/month on
recurring payments" appeared against $4,790/month of total spending. Meanwhile
an electricity bill (38% of charges near its median) and a streaming service
that had raised its price (58%) were excluded, though both plainly recur.

The signal is *when*, not *how much*:

| | gap between charges | variation |
|---|---|---|
| real billing | ~30.4 days | **0.03** |
| groceries, fuel, dining | 6–65 days | 0.60–1.16 |

`recurringCore.ts` tests cadence regularity instead, shared by server and demo.
The demo now finds **13 payments totalling $2,840/month** — mortgage, car
finance, insurance, utilities, fibre, gym, mobile, three streaming services —
and no groceries. The estimate is also derived from the observed interval
rather than `median × min(perMonth, 1.5)`, which inflated anything arriving
more often than monthly and under-reported anything weekly.

**The app judged months that hadn't finished**

The Conscious Spending Plan compares each bucket to a share of a whole month's
income and colours the result green or red. On the 3rd, rent has landed and
fixed costs read as nearly everything while guilt-free reads as nothing — so
the demo's dashboard showed "21.9%" against a "target 50–60%" in amber, an
alarming verdict about an accounting period three days old. The breakdown now
reports whether the period has closed, and the dashboard withholds the verdict
and says "month in progress" until it has.

**The last duplicated definitions**

`cspCore.ts` holds the fixed-cost category list and the target bands, which the
demo had been keeping a second copy of. They agreed — so had the health score,
right up until it didn't.


**The demo's Insights page was a quieter, slightly wrong version of the product**

Third instance of the same drift, found by auditing for it rather than
stumbling into it. `generateInsights` was pure below its fetches, so the demo
had written a short version of its own — and it disagreed:

- it required a **$40 and 25%** movement where the product asks $25 and 10%
- it compared the **running** month against the previous complete one, so on
  any day but the last of the month every category read as "down"
- it produced category movements only: no merchant movement, no unused
  subscription warnings, no recurring total, no dining opportunity

`insightsCore.ts` holds the heuristics; the service is now only the fetching,
and the demo calls the same function over its own data. The demo's Insights
page goes from a handful of category rows to 15 insights across five kinds.
Pinned by `insights.test.ts`, including the boundaries each rule was written
for and that the running month is never treated as complete.

**Search existed only above 640px**

The header search box is `hidden sm:block`, with nothing in its place — so on a
phone the app had no way to search transactions at all. Same shape as the
missing navigation, one control smaller. It's in the drawer now.

**Seven more unbounded grids**

The `/analytics` fix found twelve; a stricter check found seven the first
pattern missed, including Transactions' filter bar and the Landing page.


**The demo banner's ⓘ flickered on hover**

Opening the panel inline made the banner taller, which moved the button out
from under the cursor, which fired `mouseleave`, which closed it, which moved
the button back under the cursor. A hover that reflows the layout containing
the hovered element is a feedback loop and oscillates at frame rate. The panel
is positioned against the banner now, so it takes no space and the button never
moves; a 120ms close delay keeps it reachable with the pointer.


**Two more sideways-scrolling pages, and the cause behind twelve latent ones**

`/analytics` was 201px over. The container was `grid gap-4 lg:grid-cols-2` —
no base column count, so on a phone the grid has no explicit track, the
implicit one sizes to `auto` (max-content), and a card holding a chart and a
long unwrapping title computed a **556px track inside a 335px parent**. Adding
`grid-cols-1` makes the track `1fr` and bounds it to the container. Twelve
grids in the app had the same shape; all twelve are fixed, not just the two
that happened to hold content wide enough to show it.

`/settings` was 7px over: an `<input>` carries an intrinsic minimum width from
its `size` attribute, so `flex-1` does not let it shrink below ~170px. Beside a
`<select>` and a button that is enough to push past 375px. Six inputs given
`min-w-0`.


**The demo banner is one line now**

It sat on every screen and repeated five lines of explanation on each one,
which on a phone meant the whole first viewport was a disclaimer. The sentence
that must land — "None of these numbers are real." — stays visible; the rest
moved behind an ⓘ that opens on hover *and* on tap, since a phone has no hover
and the phone is where the space was being wasted.

**Four pages scrolled sideways on a phone**

Measured on the live demo at 375px rather than guessed:

| route | overflow | cause |
|---|---|---|
| `/` | 212px | two unwrapped tables |
| `/settings` | 52px | button rows that wouldn't wrap |
| `/retirement` | 39px | a 288px tooltip centred on an icon near the edge |
| `/planner` | 36px | the conversation toolbar |

The `/retirement` one is the interesting one: the popover was still
`invisible`, and visibility doesn't remove an element from layout, so the page
scrolled 39px with nothing on screen to explain why. It's pinned between the
screen edges on a phone and anchored to its icon from `sm` up.

The `/` tables were missed by the earlier static pass because it grepped
per-file, and `Dashboard.tsx` already contained "overflow-x-auto" for the stat
strip — so a file-level check called it handled while its two tables hung 212px
off the side. Six more tables found the same way.


**The demo hadn't been deploying**

The Pages workflow was filtered to `paths: ["site/**"]`, but the demo bundle is
built by that workflow from `client/`, `shared/` and the pure engines in
`server/src/services/` — `site/demo/` is gitignored so a stale build can't be
committed. So the filter watched the one directory the demo is *not* built
from. The last commit to touch `site/` was `fccefd9`; everything since — the
Planner fix, the chart palette, the mobile navigation — landed on main without
ever publishing.

The filter is gone. A hand-maintained list of "what the demo depends on" is a
second source of truth, and this one was already wrong. A redundant deploy
costs a minute; a stale demo costs the visitor's only impression of the app.

**Usable on a phone**

Below 768px the sidebar was `hidden md:flex` with nothing behind it, so a
visitor on a phone could reach the Dashboard and none of the other twelve
screens. Roughly half the people who open a demo link are on a phone.

- A slide-over navigation covering every destination, sharing its link markup
  with the desktop rail so the two can't drift. Closes on tap, scrim and Escape
- The demo banner rendered in a ~40px column on a phone — one word per line,
  filling the entire first screen. `flex-1` let it shrink instead of wrap; it
  now takes a full-width basis until `sm`
- Six tables that would have dragged the whole page into horizontal scrolling
  now scroll within their own card
- Form rows of three number inputs go two-across on a phone

**The health score stopped contradicting itself**

The demo scored `savingsRate * 250` clamped to 100, so its dashboard read
**100/100 directly above "3 budgets over limit"** — using a formula the
installed app has never used. Same class of drift as the Planner bug.

- `healthCore.ts` holds the product's real formula; server and demo both call
  it. The demo's dashboard now reads 65/100 with three notes that add up
- Pinned by `health-score.test.ts`, including that a perfect score is
  impossible while a budget is over

**Import explains itself before you drop a file**

The app's most prominent button opened a dropzone reading "Drop a CSV or PDF
statement here", and only objected after a file was chosen. For an app whose
claim is that your data never leaves your machine, inviting a stranger to drag
a real bank statement into a page on github.io and explaining afterwards is the
wrong order. In demo builds it now says up front why it's off, and what the
feature does when you run it yourself.

**The demo's Planner works**

It rendered blank. `/api/planner/status` returned `{ profile: "demo" }` where
the page expected a numbers object, so `fmtMoney(undefined)` threw during
render and React unmounted the route. The chat handler had the same problem one
layer down: it parsed the question and then dropped the result, so no scenario
ever ran.

- The demo builds a real profile from its own transactions and runs the actual
  scenario engine — "buy a house for $450k with 20% down" now answers with
  $103,500 upfront and a 24-month projection, same as the installed app
- `runScenario`, `statsFromSeries`, `profileAverages` and `fallbackReply` moved
  from `plannerService` (which imports Prisma) into the pure `scenarios` engine
  so both the server and the browser run one copy
- Saved conversations save, list, load, update and delete in the demo
- `ParsedIntent` is a discriminated union instead of
  `Record<string, number | string>`, removing the `as any` casts from the one
  function that decides which arithmetic runs
- `asDate` no longer returns an invalid Date, which was one missing timestamp
  away from blanking a page the same way

**Chart colour means one thing again**

Green and crimson had drifted from "money in / money out" to "good / bad", and
once that happens the income chart can't be trusted either. The amortization
chart showed it plainly: principal in green, interest in crimson, when both are
cash leaving your account on the same day.

- New `client/src/lib/chartPalette.ts` splits semantic colour (`in`, `out`)
  from categorical colour (`series[0..3]`, `muted`, `reference`). Green and
  crimson are now reserved for the direction money moved
- Principal vs interest, Roth vs brokerage, scenario vs baseline, goal
  progress, budget bars under 100% and the FIRE target line all moved off the
  verdict colours
- The palette is mode-aware (`useChartColors()`): no crimson clears 3:1 on both
  white and the dark panel while still looking like crimson
- `server/src/tests/chart-palette.test.ts` pins contrast and colour-blind
  separability per chart. It caught the money-out crimson sitting at 2.2:1 in
  dark mode, and that the money pair is carried almost entirely by lightness —
  `in` moved to emerald-500 to widen that gap

**Bills: what's leaving your account in the next 30, 60 or 90 days**

A new Bills page (`/bills`) projects detected recurring payments forward and
sets the total against your average monthly surplus, so the number means
something. It flags subscription price changes ("$15.49 → $17.99 in March"),
and tells a subscription that stopped apart from one that is merely late, and
says so where it can't tell. It doesn't reuse the analytics page's recurring
list: that returns an average, and spotting a price change needs the
individual dated charges.

**Reconciliation: does what's on file agree with the bank?**

A new Reconcile page (`/reconcile`): enter a statement's closing balance and
date, and the difference is broken down rather than just displayed. It splits
into transactions not yet marked cleared, transactions dated after the
statement, and the **residual** neither explains. The residual is the one that
means a transaction is genuinely missing or duplicated. The three buckets
partition the rows, so the residual always equals statement minus cleared
balance, and the tests check it both ways. Mark cleared one at a time or in
bulk, with one-click undo.

- Transfers count here, unconditionally. `isTransfer` keeps internal moves out
  of income and spending, but a card payment really does leave the checking
  account and print on the statement. Leaving it out would put every
  reconciliation off by exactly the transfers, and send you hunting for
  something that was never lost
- New `Transaction.cleared` column, default false. Existing rows start as "not
  yet reconciled", which is the honest starting state, and every profile's
  database picks it up on first launch
- The Transactions filter for "unassigned" read `"false"` as true
  (`z.coerce.boolean()` is truthiness of a string), so the filter did the
  opposite of what the URL said. Fixed, and the new "cleared" filter uses a
  literal enum so it can't repeat the bug

**Demo mode**

Settings can fill a profile with two years of invented transactions (fake
banks, fake merchants, fake salary) so every screen has something to show
before you import anything real, with a banner on every screen saying none of
it is real. It's generated from a fixed seed, so it's identical every time.
The guards matter more than the data: loading refuses any profile that already
holds real transactions, and reset refuses to touch anything demo mode didn't
create.

**Also in this release**

- **Rate limiting on the API** (`server/src/lib/rateLimit.ts`). Running on
  localhost this never fires — the ceiling is 300 requests/minute and a
  dashboard load is about a dozen. It exists for the hosted mode, where the
  server is reachable from the internet: an unauthenticated endpoint answering
  as fast as it can be asked is a free denial-of-service. `/api/auth` is much
  tighter (30 per 5 minutes) because that's where passwords get guessed —
  `authService` already locks a *profile* after repeated failures, but this
  limits an *address*, which is what stops one guess being sprayed across many
  usernames. `/api/health` is deliberately exempt: Docker and the desktop shell
  poll it, and a limiter that can fail a healthcheck is worse than none.
  Written in-house rather than adding `express-rate-limit` — it's forty lines
  of arithmetic, it's unit-tested directly (9 tests, including the exactly-at-
  the-limit boundary and that expired windows get pruned so the limiter can't
  become the memory leak it was added to prevent), and it keeps a dependency
  off the request path of a finance app. Overridable with
  `IKID_RATE_LIMIT_MAX` / `IKID_AUTH_RATE_LIMIT_MAX`
- **Logger no longer treats messages as format strings.** `console.log(line,
  meta)` makes `line` a format string, so a `%s` anywhere in a logged message —
  a filename, a merchant name, an error from a parsed statement — would swallow
  the metadata and print a line describing something that never happened. Now
  always a single argument, so there's nothing to substitute into
- CodeQL scope narrowed again: `.github/skills` and `.github/hooks` hold 44,168
  lines of vendored developer tooling — more than twice the app itself — and
  were the source of most remaining alerts (HTML-filtering regexes, insecure
  randomness, in a browser-automation tool). Not shipped, not ours to fix
- **React Router 6 → 7, which clears the last production advisory.**
  `npm audit --omit=dev` was reporting 2 moderate vulnerabilities
  (GHSA-337j-9hxr-rhxg, arbitrary constructor injection in React Router's SSR
  hydration) and now reports none. The bug was never reachable here — ikid is
  a client-side SPA on HashRouter and does no SSR — but a standing audit
  finding teaches you to skim past audit findings, which is the actual danger.
  No code changes were needed: every router API this app uses is unchanged.
  Worth noting Dependabot's own PR would *not* have fixed this; it proposed
  6.30.6, still inside the affected range
- Routine in-range dependency updates: papaparse 5.7.0, eslint 9.39.5,
  prettier 3.9.6, tsx 4.23.12, autoprefixer 10.5.4, typescript-eslint 8.68.0
- **Security: profile names can no longer be treated as paths.** A profile name
  becomes a filename on disk, which makes it the one piece of user input in the
  app that can turn into a path. `createProfile` and `renameProfile` sanitised
  it; `switchProfile` didn't, and the login route passes a name straight from
  the request body — so the guarantee held only by convention. `getDbPath` is
  the single place every database path is built, so the check now lives there:
  a name must be a bare filename *and* resolve inside the data directory, or it
  throws. Not known to have been exploitable — `/activate` is refused outright
  once accounts are enabled, and login still requires the password — but that's
  a poor thing to rest a finance app on. 7 new tests, including one asserting
  the guard still accepts everything the sanitiser can produce, so it can't
  drift into locking people out of their own data
- **CodeQL was reporting 253 alerts, mostly because of how we'd pointed it.**
  It was scanning `design/` — standalone design-tool scaffolding that nothing
  imports, including a 1,911-line file whose header reads "GENERATED … do not
  edit" — and running the `security-and-quality` suite, whose quality half
  duplicates the ESLint and TypeScript-strict checks already run on every
  commit. It now runs `security-extended`, a *superset* of the default security
  queries, over app code only (`.github/codeql/codeql-config.yml`). Security
  coverage increased; the noise that made 253 unreadable is gone
- Removed a raw NUL byte that had crept into `exportService.ts` inside the
  `importKey` separator. It worked, but it made the file read as binary to
  grep and diff, and an invisible control character is not a separator anyone
  can review. Written as an explicit escape sequence now
- **Marketing site rebuilt for launch** (`site/`, deployed to GitHub Pages).
  It now makes **zero external requests** — the previous version pulled Archivo
  from Google's font CDN, which handed every visitor's IP to a third party on a
  page whose entire argument is "your data goes nowhere". No fonts, no scripts,
  no trackers; the system font stack does the job. Added CSS illustrations of
  the real import, dashboard, budget and planner screens so the page shows the
  product instead of only describing it; a self-hosted social preview image
  (`og.svg` → `og.png`, regenerate with `site/build-og.sh`); `robots.txt`,
  `sitemap.xml`, `404.html` and `.nojekyll`. Contrast measured on all 30
  foreground/background pairs — light-mode green and amber were darkened
  because they fell to 3.85–4.45:1 against the recessed rows and tinted pills.
  The download CTA now leads with clone/Docker and says plainly that installers
  aren't published, rather than linking to an empty releases page
- Honest-limitations section extended: not finished, not multi-currency, not
  audited. Stale README roadmap replaced — it still listed net worth,
  calculators, merchant normalization and retirement as future work
- New `docs/LAUNCH-RUNBOOK.md` with the ordered steps to go live
- **Sign out** now lands on the public welcome page instead of the sign-in form
  for the profile you just left
- **Landing privacy band** was still the pre-redesign brand green
  (`#0e3d33`) — the only hardcoded hex and only green surface on the page. Now
  the warm near-black already used as the dark panel token
- **Lossless JSON export** (Settings → *Your data — take it anywhere*): one
  human-readable `.json` file containing everything in the profile — accounts,
  categories, merchants, tags, import history, every transaction, rules,
  budgets, goals, assets with their full value history, settings, saved
  calculations and planner conversations. Relations are stored **by name**, not
  by database ID, so the file is diffable in a text editor and imports cleanly
  into a different profile or a rebuilt database. Import comes in two modes:
  **merge** (adds what's missing, skips transactions whose dedupe hash you
  already have — so re-importing is a no-op) and **replace** (wipes the profile
  first, behind a confirmation). Dedupe hashes and each transaction's link to
  its import record survive the round trip, so duplicate detection and "Undo
  import" still work afterwards. The file is treated as untrusted input:
  validated with zod before a single row is written, and rejected with a
  readable message — including a specific one for exports made by a newer
  version. `GET /api/settings/export.json`, `POST /api/settings/import.json`.
  20 unit tests cover round-trip fidelity, null preservation, and junk input
- **Debt payoff planner** (Calculators → 🏔️ Debt payoff): compares **snowball**
  (smallest balance first) against **avalanche** (highest rate first) across all
  your debts at once. Shows the debt-free date, total interest, the balance
  curve, and — crucially — the **focus order**: which debt to attack with spare
  money, as distinct from the order debts happen to clear. Prefills from your
  Net Worth liabilities and credit/loan accounts. Honest about the trade-off:
  when the interest difference is small it says so, because the plan you'll
  actually finish beats the mathematically optimal one you abandon.
  Deterministic and unit-tested (21 tests) per PRINCIPLES rule 2
- Money helpers (`services/money.ts`) for exact cent-based arithmetic, so
  totals no longer accumulate floating-point drift — found by measuring the
  real 1,211-transaction database against CashFlux's "money is never a float"
  principle. See `docs/COMPETITIVE-NOTES.md`

## 0.6.0 — redesign & accessibility

Visual overhaul to the "Modernist" design system, plus a measured accessibility
pass. No feature was removed — every screen keeps its full functionality.

**Redesign**

- New design language: brick-red accent, warm neutral palette, Archivo
  typography, square structure with 9px only on interactive chrome
- Sidebar rail rebuilt at 222px with three collapsible groups — **Money**
  (Dashboard, Transactions, Accounts, Budgets, Goals), **Plan** (Net Worth,
  Planner, Calculators, Retirement), **Insight** (Analytics, Reports); open
  state persists
- Settings, Admin, Sign out, and profile switching moved into a header avatar
  menu; 64px header with a section kicker and centred search
- Transactions gained a header kicker, a pulsing table loading skeleton
  (`aria-busy`), and a filter-aware empty state
- Charts recoloured to semantic tokens; logo recoloured to the accent

**Accessibility (measured, not assumed)**

- Fixed four palettes whose text failed WCAG AA: stock `emerald-600` (3.77:1),
  `rose-500` (3.67:1), `amber-500` (2.15:1) and the app's own `slate-500`
  (2.89:1) — all now clear 4.5:1. For reference the previous brand green was
  2.68:1 on white
- "Money out" is no longer the brand colour: negatives use a distinct crimson,
  so a primary button and a loss never read the same
- Active nav is no longer signalled by colour alone (accent text **plus** a 2px
  left rule and heavier weight), per WCAG 1.4.1
- Small-caps kicker labels raised from 10px to 12px
- **25 contrast regression tests** pin every text token in light and dark, so a
  future palette tweak can't silently reintroduce unreadable text

**Robustness**

- Setup failures now return actionable 503s instead of a bare
  "Internal server error": ungenerated database client, an engine binary that
  won't load on this machine, and an unreachable data folder each explain the
  fix. Unexpected errors still return a generic 500 and never leak internals
- Covered by error-handler tests, including a check that error payloads can't
  leak stack traces or credentials

**Security**

- Password hashing strengthened from Node's scrypt defaults (N=16384) to
  **N=65536, r=8, p=2** — 4× the memory hardness, and slightly *faster* thanks
  to `p=2`. Cost parameters are now stored with each hash, so existing
  passwords keep working and are transparently upgraded at the next login.
  Nobody is locked out and nobody needs to reset anything
- `SECURITY.md` with a private reporting path, an explicit threat model, and a
  table mapping each stated guarantee to the test that enforces it
- Dependabot, CodeQL scanning, least-privilege CI tokens, plus CI gates that
  fail on high-severity production advisories or any committed user data
- Patched 6 dependency advisories (13 → 7; every remaining one is dev tooling)
- Audited the rest of the policy's claims against the code: account isolation,
  analytics containing no financial data, no path traversal from upload
  filenames, and no XSS sinks — all verified, now documented

**Also in this release**

- Import History → assign accounts from the filename: each row now has an Account column that auto-suggests the account matching the filename (e.g. "chase-oct.csv" → Chase, "capital-one…" → Capital One), with an Assign button that links all that import's transactions in one click. A header "✨ Auto-assign by filename" button does every unmatched import at once (`POST /api/imports/:id/assign-account`). Account balances update immediately
- Settings → Import History: the file label is now editable — click the filename (✎) to rename an import (e.g. "chase-oct.csv" → "Chase — October"); Enter saves, Escape cancels. Cosmetic only; transactions are untouched (`PATCH /api/imports/:id`)
- Assign accounts to existing transactions: the Transactions page now has an Account filter (including "Unassigned"), an Account column, checkboxes to select rows, and a bulk bar to assign the selection — or all matching the current filter — to any account in one click (or unassign). Individual transactions also gained an Account picker in the edit dialog (`PATCH /api/transactions/:id` now accepts `accountId`; new `POST /api/transactions/assign-account` for bulk)
- Import duplicate detection tightened: a row is a duplicate only when its **date, amount, description, and merchant all match exactly** (per account). Reference numbers are no longer part of the key — banks fill them inconsistently, which caused both missed and false duplicates. Existing transactions are re-hashed to the new format once, automatically, on the next start (collisions preserved, nothing lost)
- Import review: duplicate-flagged rows can now be kept — tick a row's status to import it anyway, or use "Import all anyway" — so a wrong duplicate label is no longer a dead end (identical look-alikes are stored side by side)
- Hosting (Phase 1 self-host beta): run ikid online behind HTTPS with sign-in required and no principle compromises. Server now honors `IKID_TRUST_PROXY` (X-Forwarded-* behind a reverse proxy) and `IKID_ORIGIN` (CORS lock-down), logs its data dir / profiles / auth mode on startup, and prints a clear message instead of crashing when the port is already in use. New `deploy/` artifacts (Caddy auto-HTTPS reverse proxy, production compose, backup script) and `docs/DEPLOY-ONLINE.md` walk through a VPS+Caddy or Fly.io deploy, invite-only setup, and backups. See `docs/ONLINE-PLAN.md` for the full A→B→(C) roadmap
- Retirement: **penalty-free bridge plan** — back-solves how much penalty-free money you need at retirement (5 years of spending + conversion taxes with a ladder, or the full gap without one), compares it to what you're on track to have, and computes the extra monthly investment (compound growth at your real return) or lump-sum-today needed to close any shortfall, with guidance on which accounts to fill
- Retirement: **Medicare IRMAA awareness** — flags years from age 63 whose income would push MAGI over the first surcharge tier (2026: $109k single / $218k joint), raising Part B/D premiums two years later, and reassures when conversions stay under it; plus an explicit tax-optimal withdrawal-order tip. Strategy explanations moved to hover tooltips so they no longer stretch the page
- Accounts page (🏦): per card/account, shows the latest transaction on file, a freshness badge (today / N days ago / never), transaction count, net on file, and the last import — so you know exactly where each account left off and what to upload next. Accounts needing attention (stale or never imported) sort to the top
- Import dialog now shows the selected account's latest-transaction date and last import inline, with an explicit "upload transactions after \<date\>" resume hint; pages can open the importer preselected to a specific account (`GET /api/accounts/status`, unit-tested assembler)

Test suite: **155 passing** (was 116).

## 0.5.0 — accounts, admin & usage analytics

- Central account layer over the existing per-profile databases: each profile is an account with a role (admin/user), an enabled flag, and timestamps. The first account created becomes admin; an existing install adopts its active profile (override with `IKID_ADMIN`)
- Admin page (🛡️, admin-only): user counts, new/active users (7d/30d), a most-used-features chart, a 30-day activity trend, and an accounts table — promote/demote, disable/enable, reset password, and toggle open sign-ups. Guards prevent demoting or disabling the last admin
- Local, privacy-preserving usage analytics: records feature events (page views, key actions) only — never amounts, merchants, categories, or any financial data. Stored in an append-only local file; no third-party calls
- Account isolation preserved: admins manage accounts and see aggregate usage but cannot open another user's financial data. Disabling an account or resetting its password ends its sessions immediately
- `docs/GO-PUBLIC.md`: an honest plan for whether/how to offer a hosted version — the local-first tension, opt-in telemetry and feedback, and what a multi-tenant launch would require (this feature deliberately amends the "never build analytics" line in PRINCIPLES.md)

## 0.4.0 — net worth & investing

- Net Worth page (💎): track assets (cash, investments, property, vehicles) and liabilities (mortgage, loans, credit cards) as dated value snapshots — back-datable, one value per day, full history kept
- Net worth history chart (assets vs liabilities bars + net worth line, 24 months, carry-forward between updates) and summary cards with month-over-month change
- Investment holdings can store units × unit price; updating either recomputes the value
- Loans with a rate + monthly payment show a projected payoff date and remaining interest, and warn when the payment doesn't cover interest
- Calculators page (📐): loan amortization (payment, payoff date, total interest, extra-payment savings, principal-vs-interest yearly chart) and compound interest (contributions vs growth over time)
- FIRE calculator (🔥): FIRE number from retirement spending ÷ safe withdrawal rate, projected FIRE age/date from your balance and contributions, portfolio-vs-target chart (real, after-inflation returns keep everything in today's dollars)
- Coast FIRE calculator (🏖️): the amount that compounds to your FIRE number by retirement with zero further contributions — coast number today, gap or surplus, projected coast age against the rising threshold
- Saved calculations: 💾 Save any calculator setup with a name; a history panel beside the calculators reloads or deletes saved scenarios (stored per profile)
- Retirement Planner (🧭): year-by-year early-retirement simulation across Traditional 401k/IRA, Roth (with contribution basis), brokerage (cost-basis-aware LTCG), and HSA — models the age-59½ rule, Roth conversion ladders with 5-year seasoning, RMDs (Uniform Lifetime Table), and a tax-aware withdrawal waterfall
- Federal tax engine with verified 2026 brackets/standard deduction/LTCG thresholds (Rev. Proc. 2025-32), conversion-headroom math for filling low brackets, all unit-tested (federal only, real dollars; constants documented for yearly updates)
- Bridge analysis for retiring before 59½: how much must live in brokerage/Roth basis/HSA, gap detection, penalty flagging, and deterministic funding-order guidance
- Retirement plans can be saved and reloaded (💾 Save plan + saved-plans chips), sharing the per-profile saved-calculations store
- Planner understands investing: "Invest $500 a month at 7% for 20 years" runs the deterministic compound engine with a contributions-vs-balance chart
- Dashboard shows a Net Worth card (once you've added assets) that links to the new page
- New pure `finmath` engine (amortization, payoff, compound growth) — unit-tested, per PRINCIPLES.md every number is reproducible; 61 tests total

## 0.3.0 — desktop app

- Electron desktop app (`desktop/`): double-clickable ikid for macOS (.dmg, arm64 + Intel), Windows (.exe), and Linux (.AppImage) — no terminal or npm required
- Data lives in the OS per-user application folder; first launch installs a seeded template database
- Automatic on-upgrade schema migration per profile via bundled Prisma CLI, with pre-upgrade backups
- Release workflow: pushing a `v*` tag builds installers on GitHub Actions and attaches them to a draft release
- Portable data directory: `IKID_DATA_DIR` / `IKID_DATABASE_URL` / `IKID_CLIENT_DIST` env overrides; database setup unified behind `prisma/setup.ts`
- Desktop guide (`docs/DESKTOP.md`) including unsigned-build first-open instructions

## 0.2.0 — self-hosting

- Docker support: multi-stage image with healthcheck, persistent `/app/database` volume, and `docker-compose.yml` with an optional Ollama service (`--profile ai`)
- `IKID_REQUIRE_AUTH=1` forces sign-in even before any password exists (default in the Docker image, so networked instances never run in open mode)
- `IKID_SECURE_COOKIES=1` adds the `Secure` flag to session cookies for HTTPS deployments
- Profile renaming with permanent per-profile account IDs that survive renames
- Deployment guide (`docs/DEPLOY.md`): HTTPS via reverse proxy, volume backups, upgrade flow

## 0.1.0 — first public release

- Statement import (CSV + PDF, any bank) with column auto-detection, duplicate hashing, and a review/correct step
- Auto-categorization with 190+ seeded rules, learning from every manual correction
- Dashboard (month / year-to-date) with click-through drill-downs on every chart
- Conscious Spending Plan breakdown (fixed / investments / savings / guilt-free)
- Budgets with end-of-month forecasts; goals with completion-date math and what-if previews
- Analytics: trends, category & merchant breakdowns, top-10 merchants per category, recurring payment detection, spending heatmap
- Planner: deterministic what-if engine (house, car, wedding, moving, career break, emergency fund) + optional local AI via Ollama; conversations can be saved
- Smart insights, CSV export, print-to-PDF reports
- Merchant normalization (auto-merge variants) and manual merging
- Profiles: fully isolated per-person SQLite databases
- Accounts: scrypt-hashed passwords, HttpOnly session cookies, login rate-limiting, per-request database isolation, public sign-up
- Public landing page; light/dark theme; 47 unit tests
