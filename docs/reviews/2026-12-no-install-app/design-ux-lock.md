# App lock (Phase 3) — design/UX check

Run by the ux-designer agent at iPhone 13, Pixel 7 (dark) and desktop
1440×900; written down by the manager session. Screenshots in
`shots-lock-ux/` (01–15).

**Verdict: ship after the six majors. No blockers.** Every journey finishes;
no data lost; zero console errors and CSP violations; phone controls ≥ 44 px,
no sideways overflow.

Works well: focus on the phrase field; `role="alert"` errors that keep what was
typed; the locked-backup `<dialog>` traps focus and closes on Escape; the code
accepts lower case and spaces; Lock now reaches another tab within 1 s;
unlocking returns to the screen you were on; auto-lock counts idle time; no
"password / account / key" wording.

## Major

- **M1. Second phrase prompt after restoring a locked backup, unexplained**
  (shots 11–12). After "This backup is locked" the page reloads to a plain lock
  screen. Opened with the recovery code, the person is asked for a phrase they
  may not remember: dead end for L5. Fix (preferred): don't reload into the
  lock screen; open the data with the key just used, and if the code was used
  go straight to "Choose a new unlock phrase". Minimum: a status box —
  "Restored 15 transactions. Type the unlock phrase you had when you saved this
  backup to open them." / code: "…Type your recovery code once more to open
  them and choose a new unlock phrase." (code view open).
- **M2. "Backups you saved before today aren't locked" is wrong** (shot 05):
  same-day unlocked backups exist. Body: "Backups you saved before turning on
  App lock aren't locked. Anyone can open them. Save a locked backup now, then
  delete the old ones (their names don't end in "-locked")." After saving:
  "✓ Locked backup saved: <file>. Now delete the older backup files in your
  Downloads."
- **M3. Focus drops to the body after a wrong phrase or code** (`focus()` runs
  while the input is still disabled), on the lock screen and inside the
  locked-backup dialog. Focus after `busy` clears, or use `readOnly`; return
  focus to "I have a backup file" when the dialog closes.
- **M4. The lock screen ignores dark mode** (shot 14): the theme is applied only
  inside the shell. Apply the stored theme in `main.tsx` before the gate.
- **M5. App lock is hard to find** (L1): the "Keep it safe" line says "in
  Settings" without a link and disappears once a backup is saved; Settings
  sits behind an avatar icon. Fix: "Sharing this device? [Turn on App lock]"
  linking to the card (`id="app-lock"`), kept after saving; a "Settings" label
  or gear on desktop.
- **M6. "Lose both and it's gone" is never said before turning it on** (L4).
  Add to the code step: "If you lose both your phrase and this code, nobody can
  open your data or your locked backups — not even the people who make Ikid.
  That's what keeps it private." Forgot screen intro: "Your recovery code is on
  the paper you printed or in ikid-recovery-code.txt. No code? A backup file
  brings back what was in it."

## Minor

1. Post-restore toast lingers and later contradicts the screen: dismiss after
   ~8 s or on navigation; "Restored 15 transactions from {file}. App lock is
   on, with the same unlock phrase as this backup."
2. No confirmation after a new phrase via the code: "New unlock phrase saved.
   Your recovery code hasn't changed. Locked backups you saved before open with
   your old phrase or this code."
3. Code view repeats its title: "Use your recovery code"; hint "Dashes, spaces
   and capitals don't matter."
4. Recovery code wraps with a leading dash on phones: nowrap per group, break
   between groups; consider bolding the last group.
5. Printed/downloaded code has no instructions: "Ikid recovery code", "Made on
   <date>.", "To use it: open Ikid, choose Forgot it?, then Use my recovery
   code."
6. "Move it off this device" (iOS): "Saved in the Files app, in Downloads.
   Write it on paper or put it in your password manager, then delete the file."
7. Confirm step heading: "Check your recovery code".
8. Change phrase second field: "New unlock phrase".
9. "What App lock doesn't do": practical items first, the site line fourth.
10. Lock screen: left-align the logo; drop the "stays on this device" footer
    from the Erase view.
11. Desktop text links under 24 px ("Back", "Forgot it?"): `min-h-[24px] py-1`.
12. Disabled "Erase and start over": hint "Type erase above to turn this on."

Unlock ≈ 0.7 s, set-up ≈ 0.25 s in headless desktop Chromium; a mid-range phone
is still to be checked against the ≤ 2 s target.

## Follow-up (78c9ff3)

All majors and minors fixed, M1 with the preferred fix: a locked backup opened
in this tab keeps the key and opens without a second prompt; opened with the
recovery code, it goes straight to "Choose a new unlock phrase". No write path
changed. Re-checked at iPhone 13: 26/26 checks, zero CSP violations or console
errors. Still open: Settings' locked restore doesn't return focus to its
picker after Cancel; unlock time on a mid-range phone not measured.
