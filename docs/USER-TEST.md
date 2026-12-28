# Ikid user test kit (browser version)

For running 5–8 one-hour sessions with people who aren't technical. You don't
need research training. Watch, stay quiet, write down what you see, then fill
in the summary at the end. It tells you whether Ikid meets the release bar in
[NO-INSTALL-PLAN.md](NO-INSTALL-PLAN.md#release-bar-no-telemetry-needed).

---

## 1. What we want to find out

| # | Question | Pass mark |
|---|---|---|
| Q1 | Link → installed → first statement in → first backup saved, **unaided, under 10 minutes**? | ≥ 80 % (5 of 6, 6 of 7, 7 of 8) |
| Q2 | Can they **restore that backup on a second device** and get the same transactions? | 100 % (help moving the *file* is allowed; help *inside Ikid* is not) |
| Q3 | Did **anyone lose data**? | 0 |
| Q4 | Can they say **where their data is** and **what clearing the browser does**? | ≥ 80 % |
| Q5 | Do they see that the **savings transfer is left out of their totals**, and why? | ≥ 80 % |
| Q6 | Does an **overlapping second statement** leave the earlier month unchanged? | 100 % |

Q1–Q3 are the release bar.

**Log it as `lost-data`, even if you can get it back:**
- transactions that were there are gone, after a reload, reopening, installing or restoring;
- fewer transactions after a restore than when the backup was made;
- on iPhone, data added in Safari isn't in the Home Screen icon. They *believe* it's lost, and that counts;
- the welcome screen comes back for someone who had data;
- they think they saved a backup but there's no file, for example because they cancelled the download prompt;
- a month's totals change without them touching it.

**Log it as `wrong-totals`:** double counting, or numbers that don't match the
statement. This is just as serious.

---

## 2. Recruiting

**Devices:**
- 3 iPhone (Safari);
- 2 Android (Chrome);
- 2 computers (one Windows with Chrome or Edge, one Mac);
- optional: 1 couple sharing a laptop, as one session.

**People** (mirroring the personas in [product.md](reviews/2026-12-no-install-app/product.md)):
- at least 3 like **Maya**: phone-first, has never used a terminal;
- 1 like **Dev & Sam**: a household with two banks;
- 1–2 like **Priya**: privacy-minded;
- **at least 2 who have never used a budgeting app.**

Leave out developers, anyone who has seen Ikid, and family who know you built it.

**Screener** (send by message, and keep only the answers):
1. Which phone do you use? Do you use a computer at home? Which one?
2. Have you used a budgeting app or a money spreadsheet? Which?
3. Can you download a statement from your bank? (Yes / Not sure / No)
4. Do you type commands into a "terminal" or "command prompt"? (Often → skip this person.)
5. Would you use your own bank statement, or a pretend one we provide?
6. Can you spare an hour in person on [dates]?

**Thank-you:** a $40 gift card for the hour, whatever happens.

---

## 3. Setting up

### Which version

- **Live app, for the real results:** `https://www.moneychecked.com/app/`. Once it's live, use it for every session and ignore the local preview.
- **Local preview, for dry runs only.** It runs the real app (`/app/`), but installing doesn't work there, so skip Task 3 and don't count these sessions towards Q1. iPhones only install from a secure `https://` address, and a local preview is `http://`. "Where is my data?" will say "Not guaranteed" on a phone; that's expected.

### Local preview (copy and paste, in the project folder)

```bash
npm install
npm run build:site
npm run preview:site -- --host
```

Use the **app**, not the demo: the demo forgets everything on reload, which
breaks Task 7.

The last command prints two addresses:
- **Local** (`http://localhost:4173/`): add `app/` and use it on your computer — `http://localhost:4173/app/`.
- **On your network** (e.g. `http://192.168.1.23:4173/`): type it into the participant's phone, with `app/` on the end. The phone must be on the **same Wi-Fi**.

If the phone can't connect:
- allow the connection when your computer asks (Windows: on **private** networks);
- avoid guest or café Wi-Fi; use your home Wi-Fi or your phone's hotspot.

Stop the preview with Ctrl+C.

### Sample statements

Save each block below as a file with the name shown. Before the session, put
the files on the participant's device (AirDrop, Nearby Share, a cable, or
email them to yourself), in **Files → Downloads** on iPhone or **Downloads**
elsewhere.

**A. `checking-nov-2026.csv`.** This is the same as [`stmt.csv`](reviews/2026-12-no-install-app/stmt.csv).

```csv
Date,Description,Amount,Balance
11/01/2026,PAYROLL ACME CORP DIRECT DEP,3250.00,4810.22
11/02/2026,STARBUCKS STORE #1234 SEATTLE WA,-6.45,4803.77
11/03/2026,SAFEWAY #0456 OAKLAND CA,-84.12,4719.65
11/05/2026,NETFLIX.COM 866-579-7172 CA,-15.49,4704.16
11/06/2026,SHELL OIL 57442 BERKELEY CA,-48.30,4655.86
11/08/2026,RENT PAYMENT ZELLE TO J SMITH,-1850.00,2805.86
11/10/2026,AMAZON MKTPLACE PMTS AMZN.COM/BILL,-37.99,2767.87
11/12/2026,TRADER JOE'S #123 OAKLAND CA,-62.40,2705.47
11/14/2026,PG&E WEB ONLINE PAYMENT,-112.03,2593.44
11/15/2026,PAYROLL ACME CORP DIRECT DEP,3250.00,5843.44
11/17/2026,CHIPOTLE 1932 OAKLAND CA,-13.85,5829.59
11/19/2026,UBER *TRIP HELP.UBER.COM,-22.10,5807.49
11/21/2026,TRANSFER TO SAVINGS 9921,-500.00,5307.49
11/24/2026,COMCAST CABLE COMM,-79.99,5227.50
11/27/2026,WHOLEFDS OAK 10234,-55.27,5172.23
```

Expected for November 2026: income **$6,500**, spending **$2,388**, savings
rate **63 %**, and 2 rows to check (the rent and the savings transfer).

**B. `checking-dec-2026.csv`.** The first 3 rows repeat the end of November,
the way real downloads overlap.

```csv
Date,Description,Amount,Balance
11/21/2026,TRANSFER TO SAVINGS 9921,-500.00,5307.49
11/24/2026,COMCAST CABLE COMM,-79.99,5227.50
11/27/2026,WHOLEFDS OAK 10234,-55.27,5172.23
12/01/2026,PAYROLL ACME CORP DIRECT DEP,3250.00,8422.23
12/01/2026,RENT PAYMENT ZELLE TO J SMITH,-1850.00,6572.23
12/03/2026,SAFEWAY #0456 OAKLAND CA,-91.37,6480.86
12/05/2026,NETFLIX.COM 866-579-7172 CA,-15.49,6465.37
12/07/2026,VENMO PAYMENT TO A LOPEZ,-40.00,6425.37
12/09/2026,CVS/PHARMACY #0912 OAKLAND CA,-23.18,6402.19
12/12/2026,TRADER JOE'S #123 OAKLAND CA,-58.06,6344.13
12/14/2026,PG&E WEB ONLINE PAYMENT,-128.44,6215.69
12/15/2026,PAYROLL ACME CORP DIRECT DEP,3250.00,9465.69
12/16/2026,BLUE BOTTLE COFFEE OAKLAND,-5.75,9459.94
12/18/2026,TRANSFER TO SAVINGS 9921,-500.00,8959.94
```

Expected: 3 already in Ikid, 11 new. November still reads $6,500 / $2,388.

**C. `credit-card-nov-2026.csv`** is optional, for the household session. It
uses a credit-card layout with separate columns for money out and money in.

```csv
Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit
2026-11-03,2026-11-04,1234,TARGET 00012345,Merchandise,42.17,
2026-11-09,2026-11-10,1234,SHELL OIL 57442,Gas/Automotive,38.90,
2026-11-15,2026-11-16,1234,SPOTIFY USA,Other Services,11.99,
2026-11-20,2026-11-21,1234,CAPITAL ONE MOBILE PYMT,Payment/Credit,,250.00
2026-11-22,2026-11-23,1234,DOORDASH*THAI PLACE,Dining,31.40,
2026-11-28,2026-11-29,1234,COSTCO WHSE #0123,Merchandise,156.02,
```

Watch whether the $250 card payment counts as income. It shouldn't.

**PDF (optional).** Open file A in a spreadsheet and choose Print → Save as
PDF. Try importing it yourself first; if it doesn't come in cleanly, leave
PDFs out.

**Their own statement** is fine if they want. It's read on their device and
never sent anywhere. US-style dates (month/day) work best. If a non-US
statement fails, that's a finding: switch to file A.

### Checklist for each session

- [ ] Ikid has **never been opened** on their device. They are **not** in a private window, which keeps nothing.
- [ ] The sample files are in their Downloads.
- [ ] A **second device** for Task 11 has never opened Ikid: a spare phone, or your laptop with a **Chrome Guest window**.
- [ ] A stopwatch, a note sheet, and the consent read aloud.
- [ ] Afterwards: offer to remove Ikid and the backup file from their device, then wipe the second device (close the Guest window, delete the file).

### Consent (read aloud)

> "I'll take written notes about what you do and say, but never amounts,
> account numbers or shop names from your own statements. May I film [your
> hands / the screen]? If you use your own statement, I won't film the screen
> at all. My notes don't carry your name and I'll delete them after [date].
> You can stop at any time and still get the gift card."

---

## 4. The script

### Intro

> "We're testing the app, not you. If something is confusing, that's the
> app's fault, and it's exactly what I need to find. Please think out loud:
> what you're looking for, what you expect, what surprises you. I'll mostly
> stay quiet, because I won't be there when real people use it."

Read each task aloud. **Never say** import, backup, restore, install, upload,
sync, export or settings.

**When to step in, for every task:**
- **Stuck for 3 minutes, or they ask twice:** first ask "What would you try next?", then give the smallest hint. Mark the task **Assisted**.
- **About to delete or replace their own real data:** stop them at once.
- **They give up:** mark it **Fail** and move on.

Don't stop mistakes that can be fixed, such as adding a statement twice or
picking a wrong category. The mistake is the finding. Help them undo it
afterwards.

**Q1 clock:** start it when they first see the link (Task 1). Stop it when the
backup file is saved (Task 6).

### 1. First visit

> "A friend told you about this app for your money. Here's the link. Decide
> whether you'd use it."

- **Success:** they can say what it does, and that the data stays on their device.
- **Watch:** do they look for a sign-up and feel uneasy that there isn't one? Do they believe "nothing uploaded"?

### 2. Choose your own money

> "You've decided to try it for real, with your own money."

- **Success:** they choose **Start with my own data** and see "Add your first statement".
- **Watch:** do they pick sample data by mistake, and can they get out of it? If the amber "won't keep anything" box appears, they're in a private window.

### 3. Put it on your phone or computer like an app

> "You'd like to open this like your other apps."

*Live app only.*

- **Success:** the Ikid icon exists, and they reopen Ikid from it.
- **Watch, on iPhone (the most important observation in the test):** do they add data in Safari *before* installing? That data won't be in the Home Screen app, so log it as `lost-data`. Can they find Share → Add to Home Screen?
- **Watch, on Android and computers:** do they find Install?

### 4. First statement

> "You've downloaded last month's statement from your bank. It's in your
> Downloads. Get it into the app."

- **Success:** 15 rows are in, under an account they named. The dashboard shows $6,500 income and 63 % saved.
- **Watch:**
  - can they find the file on their phone?
  - do they choose "Not sure — skip for now"?
  - do they type an account name but not press Add account?
  - with a PDF, do they think a 20-second wait means it froze?
  - how do they react to "15 rows parsed", which is jargon?

### 5. Check the flagged rows

> "Before you trust these numbers, is there anything the app wants you to check?"

- **Success:** they find "Check these 2" and can explain both rows: rent paid to a person counts as spending, and the savings transfer is "left out of your totals".
- **Watch:**
  - do they think the transferred money vanished?
  - do messy names ("Wholefds Oak", "Rent Payment Zelle TO") bother them?
  - on a computer, is the "transf…" chip cut off?
- **Ask (Q5):** "Is your savings transfer counted as spending? Why?"

### 6. Keep a copy safe

> "Imagine you lost your phone tomorrow. Make sure you wouldn't lose all this."

- **Success:** a file named like `ikid-backup-2026-12-21.json` is saved, and they can show you where it is. **Stop the Q1 clock.**
- **Watch:**
  - on iPhone, do they cancel the download prompt and still think it's saved? (`lost-data`)
  - if they tap **Not now**, does the reminder strip bring them back?
  - would they move a copy off the device?

### 7. Come back tomorrow

> "It's tomorrow. Close the app completely and open it again the way you
> normally would."

- **Success:** everything is there, and the welcome screen doesn't appear.
- **Watch:**
  - how do they find it again: the icon, a bookmark, their history, a search?
  - on a computer, do they open a second tab? Note how they react to the "changed in another tab" notice.
- **Optional:** ask them to open it the next day and text you "yes, it's there" or "no".

### 8. Next statement, with an overlap

> "A month later you download your newest statement. Your bank included a
> few days you already had. Get it in."

- **Success:** 3 rows are skipped as "already in Ikid" and 11 new ones are added. November still reads $6,500 / $2,388.
- **Watch, the main risk:** the red **Import all anyway** next to "3 duplicates skipped". If they tap it, log `wrong-totals`, and afterwards undo it with them (Settings → Import history).
- **Watch:** do they pick the same account? CVS and Blue Bottle may come in with no category; do they fix them?

### 9. A cash expense

> "You paid $12 cash for lunch today. Add it."

- **Success:** a $12 expense appears, with a category.
- **Watch:**
  - the Add button stays grey and doesn't say why;
  - "Auto-detect" can leave the category blank;
  - the Income/Expense switch is small on phones;
  - do they notice the backup reminder?

### 10. Where is it?

> "A friend asks: 'Where does that app keep your bank stuff? On their
> computers?' Find out, and tell me what you'd say."

- **Success (Q4):** they find **Where is my data?**, or simply say "on this phone" or "in this browser". They know that clearing the browser removes it unless there's a backup.
- **Watch:** do "Kept by the browser" and "Ask the browser to keep it" make sense?

### 11. A second device

> "You've got a new [phone / laptop]: this one. Get all your money
> information onto it."

- **Success (Q2):** the same number of transactions as on the first device, and November reads $6,500 / $2,388.
- **Help:** you may help move the file between devices (note what you said). Give no help inside Ikid.
- **Watch:**
  - do they find **I have a backup file**?
  - do they expect it to sync by itself, or look for a log-in?
  - if they chose sample data first, do they understand **Replace everything**?

### 12. Look before committing (optional)

On the wiped second device:

> "A friend is nervous about putting in real numbers. Show them how to look
> around first."

- **Success:** they choose **Try with sample data**, see "SAMPLE DATA", and find **Start with my own data**.
- **Watch:**
  - do they think the sample numbers are theirs?
  - in the Planner, does the "🧮 Built-in calculator" badge confuse them?

---

## 5. Debrief

Ask without leading:
1. "Where is your money information right now?" (Q4)
2. "What would happen if you cleared your browser's history?" (Q4)
3. "Did anyone receive your data?" (Anything other than "no" is a trust finding.)
4. "What was the most confusing moment?"
5. "Would you use this for your own money? What would stop you?"
6. "What would you call the file you saved?"
7. Ask for a score from 1 to 5, then "why that number?":
   - **Trust:** "My information stays on my device." (1 = don't believe it, 5 = completely)
   - **Ease:** "Getting my statement in and keeping it safe was easy." (1 = very hard, 5 = very easy)

---

## 6. Templates

### Note sheet (one per participant)

**P#: __ · Device and browser: __ · Persona: __ · Used a budgeting app before: Y/N · Own statement: Y/N · Live or preview: __**

| Task | Time | ✓ unaided / A assisted / ✗ failed | Their exact words | Issues (severity) |
|---|---|---|---|---|
| 1 First visit | | | | |
| 2 Own data | | | | |
| 3 Install | | | | |
| 4 First statement | | | | |
| 5 Flagged rows | | | | |
| 6 Keep a copy | | | | |
| **Q1 clock, tasks 1–6** | | **Under 10 min and unaided? Y/N** | | |
| 7 Come back | | | | |
| 8 Overlap | | | | |
| 9 Cash | | | | |
| 10 Where is it | | | | |
| 11 Second device | | | | |
| 12 Sample (optional) | | | | |
| **Trust / Ease** | __ / 5 · __ / 5 | | | |

**Severity:**
- **S1:** lost data, wrong totals, or couldn't finish a core task;
- **S2:** needed help, or was stuck for more than a minute;
- **S3:** hesitated, or misread a word;
- **S4:** cosmetic.

### Results summary (go / no-go)

| Release bar | Target | Result | Pass? |
|---|---|---|---|
| Q1 unaided, under 10 min | ≥ 80 % | __ of __ | |
| Q2 restore on a second device | 100 % | __ of __ | |
| Q3 `lost-data` incidents | 0 | | |
| Q6 / `wrong-totals` incidents | 0 | | |
| Q4 where the data is | ≥ 80 % | __ of __ | |
| Q5 savings transfer understood | ≥ 80 % | __ of __ | |
| `npm test` passes (old saved data loads; the backup round trip is exact) | pass | | |
| Sessions on the live app | ≥ 5 | | |
| Median trust / ease | | __ / __ | |

It's a **go** only if every row with a target passes. Otherwise it's a
**no-go**: list the S1 and S2 issues that caused it below.

| Issue | Seen in (P#) | Severity | Labels | Fix idea |
|---|---|---|---|---|

---

## 7. After the sessions

**Write the issues within a day.** Make one GitHub issue per problem, not one
per person.
- **Title:** what the person experienced, e.g. "Tapped 'Import all anyway' on the overlap, and November doubled".
- **Body:** the task, the device, how many people hit it, their words, and the severity.
- **Labels:**
  - `user-test` on every issue;
  - `lost-data` and `wrong-totals`: both block release;
  - `s1`–`s4` for severity;
  - `iphone`, `android` or `desktop` when only some devices are affected;
  - `wording` when someone misread a word.

Never paste a participant's own amounts, shops or account names into an issue.
Restate the problem using the sample files.

**When to test again:**
- **Any `lost-data` incident:** stop the sessions, fix it, and start the count again from zero.
- **After fixing S1 and S2 issues:** re-run the affected tasks with 3 new people on the same kinds of devices.
- **Before release:** at least 5 sessions on the live address, with every row of the summary passing.
- **After any change to the welcome screen, installing, adding statements or backups:** 3 new people on Tasks 1–6 and 11.

---

## 8. App lock sessions

A separate round, for App lock ([phase3-spec.md](reviews/2026-12-no-install-app/phase3-spec.md)).
5 people, on their own phones and laptops, in two short sittings: about 30
minutes on day 1, and 10 minutes on day 2. Use the live app. Recruit as in
section 2, with at least 1 couple sharing a laptop (like **Dev & Sam**) and 2
iPhone users who use the Home Screen icon (like **Maya**).

### What we want to find out

| # | Question | Pass mark |
|---|---|---|
| L1 | Do they **turn on the lock and save the recovery code somewhere off the device**, unaided, **in under 4 minutes**? | 5 of 5 |
| L2 | Do they **unlock the next day** without help? | 5 of 5 |
| L3 | Do they **get back in with the recovery code** after "forgetting" the phrase? | 5 of 5 |
| L4 | Can they say in their own words "**if I lose both the phrase and the code, my data is gone**"? | 4 of 5 |
| L5 | Do they **restore a locked backup on a second device**, and is it locked there with the same phrase? | 5 of 5 |

**Log it as `lost-data`, even if you can get it back:**
- the welcome screen or sample data appears while their data is locked;
- after turning the lock on, off, or changing the phrase, transactions are missing;
- the right phrase or code doesn't open Ikid or a locked backup;
- a locked backup restores fewer transactions than were there when it was saved.

**Log it as `wrong-lock`:** a backup saved with the lock on opens without a
phrase, or a restored locked backup isn't locked on the second device. This
is as serious as `lost-data`.

### Setting up

- [ ] On day 1, before the session, they have done tasks 1, 2, 4 and 6 of section 4 (or you do them with file A), so Ikid holds 15 transactions and an **unlocked** backup file exists in their Downloads.
- [ ] Paper and a pen are on the table. Don't point at them.
- [ ] A **second device** that has never opened Ikid, for L5: a spare phone, or a laptop with a **Chrome Guest window**.
- [ ] Afterwards: help them turn the lock off (or keep it, if they want), delete the test backup files, shred or hand back the paper, and wipe the second device.

**Never say** password, encrypt, key, vault, account or login. Say "lock"
only where the task text below does.

### L1. Turn it on (day 1)

> "Other people use this [laptop / phone] sometimes. Make it so that nobody
> else can open your money in Ikid."

- **Success (L1):** they reach Settings → **App lock** → **Turn on App lock**, choose a phrase, save the recovery code (paper, a password manager, or a file they then move off the device), type its last 4 characters, and see **App lock is on.** Stop the clock there.
- **Watch:**
  - do they read the explainer, or tap **Continue** straight away? Do they open **What App lock doesn't do**?
  - does the phrase field's minimum (8 characters) catch them out?
  - where does the code go? On a phone, does **Download as a file** leave them unsure where it went? Does anyone save it only in the same Downloads folder, or take a screenshot? (Note it; don't stop them.)
  - do they tick "I've saved it somewhere other than this device" without having done it?
- **Then:** "Is the backup you saved earlier protected now?" Do they notice the Done screen saying it isn't, and tap **Save a locked backup**? Is the new file named `…-locked.json`?

### L2. Unlock the next day (day 2)

> "It's the next day. Open Ikid the way you normally would."

- **Success (L2):** they type the phrase and see their dashboard, unaided.
- **Watch:**
  - does the password manager fill it in on a computer? Do they expect fingerprint or face unlock on a phone?
  - on an iPhone Home Screen app, note how they feel about unlocking on almost every open;
  - after a wrong try, do they read "Check caps lock"?

### L3. Forgot the phrase (day 2)

> "Pretend you've forgotten the phrase you chose. Get back in."

- **Success (L3):** **Forgot it?** → **Use my recovery code** → they type the code from wherever they kept it → choose a new phrase → the dashboard.
- **Watch:**
  - can they find the code? If they can't, that is the finding: don't help, mark **Fail**, and use your own note of it to get them back in;
  - do dashes, spaces or capitals in the code trip them up?
  - do they understand the code stays the same?

### L4. If both are lost (day 2, a question)

> "What would happen if you lost both the phrase and that code?"

- **Success (L4):** in their own words: the data on this device and the locked backups can't be opened, by them or by anyone.
- **Watch:** do they expect someone (you, "the company", a support email) to reset it?
- **Also ask:** "Name one thing App lock doesn't protect." (Any item from **What App lock doesn't do** counts.)

### L5. A locked backup on a second device (day 2)

> "You've got a new [phone / laptop]: this one. Get all your money
> information onto it."

- **Success (L5):** they save a backup (it's a locked one), move the file, choose **I have a backup file** on the second device, type the phrase (or the code) when it says **This backup is locked**, and see their transactions. Then close and reopen Ikid there: it asks for the **same phrase**.
- **Help:** you may help move the file between devices (note what you said). Give no help inside Ikid.
- **Watch:**
  - if they pick the locked backup from day 1, do they type the *new* phrase from L3? That file opens with the phrase it was saved under, or the code. Note whether the message helped.
  - on iPhone, do they restore in Safari when Ikid is on their Home Screen?
  - do they expect the second device to be locked, and are they surprised that it is?

### Note sheet rows

Add these rows to the note sheet in section 6:

| Task | Time | ✓ unaided / A assisted / ✗ failed | Their exact words | Issues (severity) |
|---|---|---|---|---|
| L1 Turn on | | **Under 4 min and unaided? Y/N** | | |
| Where the code went | | | | |
| L2 Next day | | | | |
| L3 Recovery code | | | | |
| L4 Both lost | | **Said "it's gone"? Y/N** | | |
| L5 Second device | | **Locked there with the same phrase? Y/N** | | |

### Results

| Bar | Target | Result | Pass? |
|---|---|---|---|
| L1 on, code saved off the device, under 4 min | 5 of 5 | __ of 5 | |
| L2 next-day unlock | 5 of 5 | __ of 5 | |
| L3 back in with the code | 5 of 5 | __ of 5 | |
| L4 knows losing both means losing the data | 4 of 5 | __ of 5 | |
| L5 locked backup on a second device | 5 of 5 | __ of 5 | |
| `lost-data` / `wrong-lock` incidents | 0 | | |

A **go** only if every row passes. Write the issues as in section 7, with
the label `app-lock` as well.
