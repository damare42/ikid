# Phase 3 spec: App lock

Product spec for items 17–19 of [NO-INSTALL-PLAN.md](../../NO-INSTALL-PLAN.md). Written against the working branch after Phases 0–2: `client/src/demo/persist.ts` (one snapshot record, `generation` compare-and-set, `classifySnapshot` → absent/ok/newer/unreadable), `client/src/demo/store.ts` (`ready()`, `readOnly`, `firstRun`, `flush()` on `pagehide`), `client/src/lib/browserBackup.ts`, `server/src/services/{exportService,backupFileCheck}.ts`. Nothing below exists yet unless marked **exists**.

## 1. Who it's for

- **Dev & Sam (shared laptop, two phones).** *Job:* "When I walk away from the laptop, nobody else in the house can open our money." This is the persona the lock is for.
- **Maya (iPhone, Home Screen app).** *Job:* "If my phone is borrowed or stolen, my spending isn't one tap away." Wants it to stay out of her way; unlocks once a day at most.
- **Priya (privacy-minded).** *Job:* "Prove a backup sitting in iCloud is useless to anyone else, and tell me exactly what the lock does not cover."

## 2. Scope decisions

| Question | Decision | Why |
|---|---|---|
| Recovery code in v1? | **Yes, required.** | Encrypted backups use the same key. Without a code, a forgotten phrase means the data on the device *and every backup* are gone. The code is a second wrapped copy of the data key, so it costs very little to build. |
| Encrypted backups in v1? | **Yes, ship together with the lock** (build order: lock first). | With the lock on, the "Keep it safe" step and the reminders would otherwise keep putting readable files in iCloud and Downloads, and people would think those files were protected. |
| Auto-lock | **v1: a single setting with three choices, 5 / 15 / 60 minutes. Default 15.** Leaving Ikid (closing the tab or app) always locks. | The idle timer can't be trusted on phones because iOS pauses timers in the background. So check how long the app was away when it comes back, using the clock, as well as running a timer while it's open. |
| Change the unlock phrase | **v1** | Only the key wrapper is re-done, not the data. If people can't change it, they turn the lock off and on, and that issues a new recovery code. |
| Turn the lock off | **v1, asks for the phrase** | The lock must never be a trap. |
| "Suggest a phrase", strength meter, attempt limits, "erase after N tries", new recovery code without turning off | **Later / never** | A word list and a strength meter add dependencies. Wiping after failed tries is a data-loss feature. Lockouts are pointless anyway, because PBKDF2 already slows every guess. |
| Fingerprint/face, unlock all tabs at once | **Later / never** | Already decided in the plan. Passing the key between tabs is ruled out on purpose (engineering §3b). |
| Lock in the first public release? | **Right after** (as the plan recommends). Do the 5–8 person test on Phases 0–2 first. | The bigger risk is losing data, not someone looking. |

**Over-built, cut:** asking for the lock in the welcome flow (design-ux §2 "Create a vault" sits right after "Use my own data"). That screen is **not** built. The plan already says the lock is offered *after* the first import, and only from Settings and one quiet line on the "Keep it safe" step.

## 3. Journeys

Legend: **E** exists today, **M** missing, **F** friction.

**J1 Turn it on (Settings → App lock → Turn on)**
1. Explainer screen (M): what it does, what it doesn't do, and "keep a backup".
2. Choose a phrase and type it again (M). The minimum is 8 characters, with no character rules. Password managers are allowed to save it (`autocomplete="new-password"`).
3. Recovery code screen (M): `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX` (Crockford base32, 120 bits). Buttons: **Download as a file**, **Print**, **Copy**.
4. Confirm (M): type the last 4 characters, and tick "I've saved it somewhere other than this device". F: on a phone, Print/Download goes to the Files app, so the copy has to say where the file went.
5. Encrypt (M): encrypt in memory, decrypt it again and compare, write with compare-and-set, then read back and decrypt. If any step fails, write the plaintext back (it is still in memory) and show an error.
6. Done screen (M) with a **Save a locked backup now** button. Backups saved before the lock are still readable, so the screen tells the person to delete them.

**J2 Unlock every day.** Open Ikid → unlock screen → phrase → **Unlock** → shows "Unlocking…" (≤2 s on a mid-range phone) → the same screen as before. All M. On the desktop, the password manager fills the phrase. On an iPhone Home Screen app, iOS often unloads the app in the background, so expect an unlock on almost every open. That's honest and fine.

**J3 Wrong phrase.** Inline message, the field is kept, no attempt count. **The welcome screen, sample data, the backup reminder and the "first run" state must never appear while the data is locked** (M; today `ready()` would call an envelope "unreadable", which is safe but the wrong screen).

**J4 Forgot the phrase, has the code.** "Forgot it?" → **Use my recovery code** → type the code (dashes and case don't matter) → choose a new phrase → unlocked. The code stays the same. All M.

**J5 Forgot both.** "Forgot it?" → **Restore from a backup file** (works with an unlocked backup from before the lock, or a locked backup *plus* the phrase or code) or **Start over on this device**, which erases everything here and requires typing `erase`. Before either one replaces the locked data, the old locked record is moved to one side under a second key, with no screen for it in v1. If they find the phrase later, a later version can open it. All M.

**J6 Turn it off.** Settings → App lock → **Turn off** → phrase → the data is saved unlocked again. Locked backups stay locked. All M.

**J7 Change the phrase.** Settings → **Change unlock phrase** → current phrase → new phrase twice → done. Old locked backups open with the *old* phrase or with the recovery code, and the screen says so. All M.

**J8 Several tabs.** Each tab unlocks on its own. **Lock now** in one tab sends a "lock" message (no secret in it) and every tab locks. A locked tab never saves. **E:** the generation check and "changed in another tab" notice (`store.ts` `syncWithStorage`) already cover the stale-tab cases.

**J9 Installed iOS app.** Safari and the Home Screen app keep separate storage. Turning on the lock in Safari does nothing for the icon. If someone restores a locked backup into the installed app, it is **locked with the same phrase and code automatically**: the file carries the same wrapped keys, and the person is told so. M.

**J10 Backup while locked, restored elsewhere.** **Save a backup file** (E) writes `ikid-backup-2026-12-22-locked.json` (M). To restore in the browser app, use Welcome → "I have a backup file" (E) or Settings, then enter the phrase or code (M). To restore in an installed copy, use Settings → Your data → Import (E). The app sees a locked file, asks for the phrase **in the page**, decrypts it there, and sends plain data only to the copy's own server (M). If the server is sent a locked file directly, it replies with a clear 400 message (M).

## 4. Wording

Use these words: **App lock**, **Unlock phrase**, **Recovery code**, **Lock now**, **Locked backup**. Never use password, login, account, vault, encrypt (in the main text), key or passphrase.

| Where | Text |
|---|---|
| Settings card title | **App lock** — "Off. Anyone who opens Ikid in this browser can see your data." / "On. Locks after 15 minutes away." |
| Explainer | **Lock Ikid on this device** · "You'll type an unlock phrase to open Ikid. Your data and backup files are scrambled so nobody can read them without it. We never see your phrase, so we can't reset it. If you forget it, your recovery code is the only way back in." [Continue] [Not now] |
| Choose | **Choose an unlock phrase** · "A short sentence only you would think of is easiest to remember." · "At least 8 characters." · mismatch: "The two don't match." |
| Code | **Save your recovery code** · "If you forget your unlock phrase, this code opens Ikid and your locked backups. Write it on paper or keep it in a password manager, not in the same folder as your backups." |
| Confirm | "Type the last 4 characters of your code" · ☐ "I've saved it somewhere other than this device" · [Turn on App lock] · wrong: "That's not the end of your code. Check the copy you saved." |
| Done | **App lock is on.** "Backups you saved before turning on App lock aren't locked. Anyone can open them. Save a locked backup now, then delete the old ones (their names don't end in "-locked")." (changed after the design check) [Save a locked backup] |
| Unlock | **Ikid is locked** · field "Unlock phrase" · [Unlock] · link "Forgot it?" · footer "Your data stays on this device." |
| Wrong | "That phrase didn't unlock Ikid. Check caps lock and try again." |
| Forgot | **Forgot your unlock phrase?** [Use my recovery code] [Restore from a backup file] · small link "Start over on this device" |
| Start over | **Erase everything on this device?** "Your locked data will be deleted. If you have no backup you can open, it's gone for good. Type erase to confirm." [Erase and start over] |
| Locked file | **This backup is locked** · "Enter the unlock phrase you had when you saved it, or your recovery code." |
| Restored into the app | "Restored N transactions from {file}. App lock is on, with the same unlock phrase as this backup." — opens straight away; with the recovery code, goes to "Choose a new unlock phrase" (changed after the design check) |
| Auto-lock | "Lock when I've been away for [5 / 15 / 60 minutes]" |
| Damaged | "Your unlock phrase or recovery code is right, but the saved data is damaged. Ikid hasn't changed it. Restore a backup file, or try again after reloading." (read-only, as with `unreadable`) |
| What it doesn't cover | see §5, in Settings under "What App lock doesn't do" |

## 5. Trust and data-loss risks (ranked)

1. **A locked record treated as "no data" and overwritten.** *Mitigation:* a new load result, `locked`, that counts as stored data: never `firstRun`, never sample data, and every write is refused until unlocked. The envelope keeps `generation` in plain text (the IndexedDB index and the compare-and-set need it) and a top-level `version` set **above any snapshot version**. A build from before the lock then says "saved by a newer version" (exists, `classifySnapshot`) instead of offering a fresh start.
2. **Forgotten phrase, so the data is lost.** *Mitigation:* the recovery code must be confirmed; locked backups open with either secret; the old record is kept aside before "start over" or a restore; the lock is optional and offered only after there's data.
3. **Telling a wrong phrase apart from damaged data.** *Mitigation:* AES-KW unwrap of the data key fails only when the phrase is wrong. If the unwrap works and the data then fails to decrypt, that is `unreadable` (read-only, never written over).
4. **The change from unlocked to locked (and back) failing halfway.** *Mitigation:* round-trip in memory, one atomic compare-and-set, read back and check, and restore the plaintext from memory if anything fails.
5. **Losing the last change when the app locks.** *Mitigation:* lock does `await flush()` and then drops the key. The save path refuses to write without a key and never writes plaintext while locked.
6. **Readable copies left behind.** *Mitigation, stated honestly:* the "done" screen tells people about old backups. Settings says the browser may keep fragments of old unlocked data in its own files for a while.
7. **Newer/older builds across tabs.** Covered by 1, plus the existing `newer` read-only banner. An envelope with a newer `envVersion` is read-only *before* asking for the phrase.
8. **Weak phrases against offline guessing.** PBKDF2-SHA256 with 600k iterations, the iteration count stored in the envelope so it can be raised later, and a minimum of 8 characters.

**Not protected, as Settings will say:** anything on screen while Ikid is unlocked; someone who can change the site's code (whoever runs moneychecked.com) could capture the phrase the next time it's typed; malware and browser extensions; bank statement files still in Downloads; backups saved before the lock; the theme and install preferences in `localStorage` (no money data, `App.tsx`, `lib/installOffer.ts`); and the fact that you use Ikid, plus roughly how much data you have.

## 6. Success criteria (no telemetry)

- **Moderated test (5 people, their own phones and laptops):** 5/5 turn on the lock and save the code in under 4 minutes; 5/5 unlock the next day without help; 5/5 get back in with the recovery code; 4/5 can say in their own words "if I lose both, my data is gone"; 5/5 restore a locked backup on a second device.
- **Automated:** every test in §7 passes; a pre-lock build fixture shown a locked envelope reports `newer` and writes nothing; zero issues labelled `lost-data`.

## 7. Build list (one commit each)

1. **Lock maths** in `server/src/services/lockCore.ts` (pure, WebCrypto, reachable via `@engine`). PBKDF2 → key-encryption key, AES-KW wrap of a random 256-bit data key (phrase slot and recovery slot), AES-GCM with a fresh 96-bit IV, the header as AAD, recovery-code generation and normalisation, and JSON with tagged dates. *Accept/test:* round-trip; wrong phrase → `wrongSecret`; a flipped ciphertext bit → `damaged`; a changed header → `damaged`; two IVs never repeat; the code opens it after a phrase change; iterations ≥600k are read from the envelope.
2. **`encryptedBackend` and the `locked` state** in `persist.ts`/`store.ts`: lock, unlock and save refusal, with `flush()` before the key is dropped. *Test (memoryBackend):* a locked store never reaches `firstRun` and never writes; lock after a change saves it encrypted first; the pre-lock fixture classifies the envelope as `newer`; a damaged envelope is read-only; the generation check still catches another tab's save.
3. **Turn on / off / change phrase** with the verified migration. *Test:* plaintext → locked → plaintext is identical; an injected write failure leaves the original readable; turning off with the wrong phrase is refused.
4. **Lock and unlock screens** (`LockScreen.tsx`, the §4 wording), Lock now, auto-lock (timer plus time-away check), and the lock message to other tabs. *Test:* the gate in `App.tsx` shows the lock screen and never `/start`; fake timers lock after 15 minutes and after returning from 20 minutes away; Lock now in tab A locks tab B; keyboard and screen-reader pass.
5. **Forgot path:** recovery code, restore, start over, and keeping the old record aside. *Test:* the code unlocks and sets a new phrase; start over needs the typed `erase`; the record kept aside matches the original.
6. **Locked backups:** the `ikid-export-locked` format in `docs/EXPORT-FORMAT.md`, the locked filename, `looksLikeBackupFile` that recognises it, decryption in the page for the browser app *and* the installed copy, the same lock adopted when restoring into the app, and a 400 from the server for a raw locked file. *Test:* browser → locked file → install is exact; the old phrase and the code both open a file made before a phrase change.
7. **Settings copy:** "What App lock doesn't do", the Done-screen warning about old backups, and a script for the user test in `docs/USER-TEST.md`. Then run `ux-designer` again on phone and desktop.
