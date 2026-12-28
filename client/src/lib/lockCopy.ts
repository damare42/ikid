/**
 * The words of App lock (phase3-spec §4), in one place.
 *
 * Kept pure, so the wording is tested without a browser
 * (server/src/tests/lock-screens.test.ts) and keeps to the glossary: App
 * lock, unlock phrase, recovery code, Lock now, locked backup. Never
 * password, login, account, vault, encrypt, key or passphrase — the one
 * exception is "password manager", the name of the thing people keep a
 * phrase in.
 */

export const LOCK_TITLE = "App lock";

/** The Settings card's first line. */
export function lockStatusLine(on: boolean, minutes: number): string {
  return on
    ? `On. Locks after ${minutes} minutes away.`
    : "Off. Anyone who opens Ikid in this browser can see your data.";
}

// Turning it on --------------------------------------------------------------

export const EXPLAIN_TITLE = "Lock Ikid on this device";
export const EXPLAIN_BODY =
  "You'll type an unlock phrase to open Ikid. Your data and backup files are scrambled so nobody can read " +
  "them without it. We never see your phrase, so we can't reset it. If you forget it, your recovery code is " +
  "the only way back in.";
export const CONTINUE = "Continue";
export const NOT_NOW = "Not now";

export const CHOOSE_TITLE = "Choose an unlock phrase";
export const CHOOSE_HINT = "A short sentence only you would think of is easiest to remember.";
export const PHRASE_LABEL = "Unlock phrase";
export const PHRASE_AGAIN_LABEL = "Type it again";
export const PHRASE_MIN = "At least 8 characters.";
export const PHRASE_MISMATCH = "The two don't match.";
/** While the phrase is turned into what opens Ikid: a second or two on a phone. */
export const PREPARING = "Getting ready…";

export const CODE_TITLE = "Save your recovery code";
export const CODE_BODY =
  "If you forget your unlock phrase, this code opens Ikid and your locked backups. Write it on paper or keep " +
  "it in a password manager, not in the same folder as your backups.";
/**
 * What losing both means, said before the lock is on (spec §8: 4/5 can say
 * "if I lose both, my data is gone").
 */
export const CODE_LOSE_BOTH =
  "If you lose both your phrase and this code, nobody can open your data or your locked backups — not even the " +
  "people who make Ikid. That's what keeps it private.";
export const CODE_DOWNLOAD = "Download as a file";
export const CODE_PRINT = "Print";
export const CODE_COPY = "Copy";
export const CODE_COPIED = "Copied. Paste it somewhere other than this device.";
export const CODE_COPY_FAILED = "This browser wouldn't copy it. Write it down or download it instead.";
/** The recovery code file's name. */
export const CODE_FILENAME = "ikid-recovery-code.txt";
/**
 * Where the file went. On a phone, Print and Download both end in the Files
 * app (spec §3 J1 step 4), so it says where to look.
 */
export function codeSavedLine(ios: boolean): string {
  return ios
    ? "Saved in the Files app, in Downloads. Write it on paper or put it in your password manager, then delete the file."
    : `Saved as ${CODE_FILENAME}. It's in your Downloads. Move it off this device.`;
}
/** The heading of the printed or downloaded code. */
export const CODE_FILE_TITLE = "Ikid recovery code";
/** When the code was made, so an old printout can be told from a new one. */
export function codeMadeOnLine(at: Date): string {
  return `Made on ${at.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}.`;
}
/** How to use it, for someone holding the paper and nothing else. */
export const CODE_HOW_TO_USE = "To use it: open Ikid, choose Forgot it?, then Use my recovery code.";
/** The text of the downloaded code. */
export function codeFileText(code: string, at: Date = new Date()): string {
  return [
    CODE_FILE_TITLE,
    codeMadeOnLine(at),
    "",
    code,
    "",
    CODE_HOW_TO_USE,
    "If you forget your unlock phrase, this code opens Ikid and your locked backups.",
    "Keep it somewhere other than the device Ikid is on, and not in the same folder as your backups.",
    "",
  ].join("\n");
}
/**
 * The code in its groups, for showing it: each group kept whole, so a narrow
 * screen breaks the line between groups and never leaves a dash at the start
 * of one.
 */
export function codeGroups(code: string): string[] {
  return code.split("-").filter(Boolean);
}

export const CONFIRM_TITLE = "Check your recovery code";
export const CONFIRM_LABEL = "Type the last 4 characters of your code";
export const CONFIRM_SAVED = "I've saved it somewhere other than this device";
export const CONFIRM_BUTTON = "Turn on App lock";
export const CONFIRM_WRONG = "That's not the end of your code. Check the copy you saved.";
export const TURNING_ON = "Turning on…";
export const SHOW_CODE_AGAIN = "Show my code again";

export const DONE_TITLE = "App lock is on.";
export const DONE_BODY =
  "Backups you saved before turning on App lock aren't locked. Anyone can open them. Save a locked backup now, " +
  "then delete the old ones (their names don't end in \"-locked\").";
/** After "Save a locked backup" on the Done screen. */
export function lockedBackupSavedLine(filename: string): string {
  return `Locked backup saved: ${filename}. Now delete the older backup files in your Downloads.`;
}
export const SAVE_LOCKED_BACKUP = "Save a locked backup";

// Locked backup files ---------------------------------------------------------

export const LOCKED_FILE_TITLE = "This backup is locked";
export const LOCKED_FILE_BODY = "Enter the unlock phrase you had when you saved it, or your recovery code.";
export const LOCKED_FILE_OPEN = "Open backup";
export const LOCKED_FILE_OPENING = "Opening…";
export const LOCKED_FILE_WRONG_PHRASE =
  "That phrase didn't open this backup. Use the phrase you had when you saved it, or your recovery code.";
export const LOCKED_FILE_WRONG_CODE = "That recovery code didn't open this backup. Check it against the copy you saved.";
export const LOCKED_FILE_DAMAGED =
  "Your unlock phrase or recovery code is right, but this backup is damaged. Nothing was changed. Try another backup file.";
export const LOCKED_FILE_NEWER =
  "This backup was saved by a newer version of Ikid. Update Ikid, then try again. Nothing was changed.";
/** Restored into the browser app with the file's lock taken on (spec §4). */
export const RESTORED_LOCKED_TAIL = "App lock is on, with the same unlock phrase as this backup.";
export const RESTORED_LOCKED = `Restored. ${RESTORED_LOCKED_TAIL}`;
/** A plain (unlocked) backup restored over locked data: the lock went with it. */
export const RESTORED_LOCK_OFF_TAIL = "This backup wasn't locked, so App lock is now off. You can turn it on again in Settings.";
export function restoredLockOffLine(restoredLine: string): string {
  return `${restoredLine} ${RESTORED_LOCK_OFF_TAIL}`;
}
/** The message once the restored data opens: what was restored (settingsCopy `restoredLine`), then the lock. */
export function restoredLockedLine(restoredLine: string): string {
  return `${restoredLine} ${RESTORED_LOCKED_TAIL}`;
}

// Every day ------------------------------------------------------------------

export const LOCKED_TITLE = "Ikid is locked";
export const UNLOCK = "Unlock";
export const UNLOCKING = "Unlocking…";
export const FORGOT_LINK = "Forgot it?";
export const LOCKED_FOOTER = "Your data stays on this device.";
export const WRONG_PHRASE = "That phrase didn't unlock Ikid. Check caps lock and try again.";
export const WRONG_CODE = "That recovery code didn't unlock Ikid. Check it against the copy you saved.";
/** What's stored changed in another tab while this one asked (turned off, cleared, locked afresh). */
export const CHANGED_ELSEWHERE = "Ikid was changed in another tab just now. Try again.";
export const SHOW = "Show";
export const HIDE = "Hide";

export const LOCK_NOW = "Lock now";
/** Lock now couldn't keep the last change (it never drops one): still unlocked. */
export const LOCK_NOW_UNSAVED = "Ikid didn't lock, because your last change isn't saved yet. Try again in a moment.";

export const AUTO_LOCK_LABEL = "Lock when I've been away for";
export const autoLockChoice = (minutes: number) => `${minutes} minutes`;

// Forgot it? -----------------------------------------------------------------

export const FORGOT_TITLE = "Forgot your unlock phrase?";
export const USE_CODE = "Use my recovery code";
export const RESTORE_FILE = "Restore from a backup file";
export const START_OVER_LINK = "Start over on this device";
export const BACK = "Back";
export const CODE_LABEL = "Recovery code";
export const CODE_HINT = "Dashes, spaces and capitals don't matter.";
/** The lock screen's code view: what to do, not the field's name again. */
export const CODE_VIEW_TITLE = "Use your recovery code";
/** "Forgot it?": where the code is, and what a backup file does without it. */
export const FORGOT_BODY =
  `Your recovery code is on the paper you printed or in ${CODE_FILENAME}. No code? A backup file brings back what was in it.`;
export const NEW_PHRASE_TITLE = "Choose a new unlock phrase";
export const NEW_PHRASE_BODY = "Your recovery code worked. Choose a new unlock phrase; your recovery code stays the same.";
export const SAVE_NEW_PHRASE = "Save new phrase";
/** Once a new phrase is saved after the recovery code opened Ikid. */
export const NEW_PHRASE_SAVED =
  "New unlock phrase saved. Your recovery code hasn't changed. Locked backups you saved before open with your old phrase or this code.";

export const START_OVER_TITLE = "Erase everything on this device?";
export const START_OVER_BODY =
  "Your locked data will be deleted. If you have no backup you can open, it's gone for good. Type erase to confirm.";
export const START_OVER_FIELD = "Type erase to confirm";
export const START_OVER_BUTTON = "Erase and start over";
/** Under the button while it's off. */
export const START_OVER_BUTTON_HINT = "Type erase above to turn this on.";
/** The word "Start over" needs typed. */
export const ERASE_WORD = "erase";
/** Whether `typed` is the word: spaces either side and capitals don't matter. */
export function confirmsErase(typed: string): boolean {
  return typed.trim().toLowerCase() === ERASE_WORD;
}

// Settings: on ---------------------------------------------------------------

export const CHANGE_PHRASE = "Change unlock phrase";
export const TURN_OFF = "Turn off App lock";
export const CURRENT_PHRASE_LABEL = "Current unlock phrase";
export const NEW_PHRASE_LABEL = "New unlock phrase";
export const USE_CODE_INSTEAD = "Use my recovery code instead";
export const USE_PHRASE_INSTEAD = "Use my unlock phrase instead";
export const PHRASE_CHANGED =
  "Unlock phrase changed. Locked backups you saved before open with the old phrase or your recovery code.";
export const TURNED_OFF = "App lock is off. Locked backups you saved stay locked.";
export const LOCK_UNAVAILABLE_NO_STORAGE =
  "App lock needs this browser to keep your data, and this one doesn't (for example, a private window).";
export const LOCK_UNAVAILABLE_READ_ONLY = "App lock can't be changed while Ikid can't use the data saved here.";
/** A step that failed, with nothing changed. */
export function lockFailedLine(error: string): string {
  return `Nothing was changed: ${error}`;
}
export const OTHER_TAB_SAVED = "Ikid was changed in another tab just now, so nothing was changed here. Try again.";

// What it doesn't cover (spec §5) -------------------------------------------

export const NOT_COVERED_TITLE = "What App lock doesn't do";
/** Shown on screen while Ikid is unlocked. */
export const NOT_COVERED_SCREEN = "It doesn't hide what's on the screen while Ikid is unlocked. Use Lock now when you step away.";
/**
 * The one risk the page can't rule out: whoever serves it. Named by the
 * address the person is actually on, so it stays true wherever Ikid is served.
 */
export function notCoveredSiteLine(host: string): string {
  return `Whoever runs ${host || "the site Ikid comes from"} could change Ikid's code so that it catches your unlock phrase the next time you type it.`;
}
export const NOT_COVERED_MALWARE = "It can't protect you from malware on this device, or from browser extensions that can read the page.";
export const NOT_COVERED_STATEMENTS =
  "Bank statement files you downloaded are still in your Downloads, readable. Delete them once they're in Ikid.";
export const NOT_COVERED_OLD_BACKUPS = "Backups you saved before turning it on aren't locked. Delete them once you have a locked one.";
export const NOT_COVERED_FRAGMENTS =
  "For a while, the browser may keep pieces of your data from before the lock in its own files.";
export const NOT_COVERED_PREFERENCES = "Your theme and whether you've installed Ikid aren't locked. Neither holds any money data.";
export const NOT_COVERED_USE =
  "Someone using this device can still tell that you use Ikid, and roughly how much data you have.";
/** The list, in the order Settings shows it: the things to do something about first. */
export function notCoveredLines(host: string): string[] {
  return [
    NOT_COVERED_SCREEN, NOT_COVERED_STATEMENTS, NOT_COVERED_OLD_BACKUPS, notCoveredSiteLine(host), NOT_COVERED_MALWARE,
    NOT_COVERED_FRAGMENTS, NOT_COVERED_PREFERENCES, NOT_COVERED_USE,
  ];
}

/**
 * The "Keep it safe" step's one quiet line (spec §2: offered after the first
 * import), then a link to the App lock card (`LOCK_CARD_PATH`).
 */
export const KEEP_IT_SAFE_LOCK_LINE = "Sharing this device?";
export const KEEP_IT_SAFE_LOCK_LINK = "Turn on App lock";
/** Settings, at the App lock card (its `id`). */
export const LOCK_CARD_ID = "app-lock";
export const LOCK_CARD_PATH = `/settings#${LOCK_CARD_ID}`;

/**
 * Words App lock never uses (spec §4). "password manager" is the exception,
 * removed before checking.
 */
export const FORBIDDEN_WORDS = ["password", "login", "account", "vault", "encrypt", "key", "passphrase"] as const;
export function forbiddenWordIn(text: string): string | null {
  const t = text.toLowerCase().replace(/password managers?/g, "");
  for (const w of FORBIDDEN_WORDS) {
    if (new RegExp(`\\b${w}`).test(t)) return w;
  }
  return null;
}
