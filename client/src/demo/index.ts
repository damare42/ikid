/**
 * Entry point for the in-browser API.
 *
 * Importing this file registers every handler as a side effect, which is why
 * the modules are imported for effect rather than for their exports. `api.ts`
 * imports this lazily, so a normal (non-demo) build never pulls any of it in.
 */
import "./core.js";
import "./analytics.js";
import "./planning.js";
import "./imports.js";
import "./backup.js";
import "./stubs.js";

export { handle, DemoHttpError } from "./router.js";
export {
  flush, persistStatus, ready, readOnlyState, reset, setPersistBackend, setSnapshotSchema,
} from "./store.js";
export { classifySnapshot, memoryBackend, MIGRATIONS, SNAPSHOT_VERSION } from "./persist.js";
export { setAskOnFirstVisit, startEmpty } from "./store.js";
// App lock (Phase 3): what the screens call, through lib/appLock.ts.
export {
  cancelPreparedLock, changeLockPhrase, confirmLock, disableLock, lockNow, lockState, prepareLock, unlock, LockedError,
  LOCK_MESSAGE,
} from "./store.js";
export { pdfTextWith, setPdfTextExtractor } from "./imports.js";
export { restore, restoreLockedBackup, restoreOverLocked, restoreOverUnreadable, rawSnapshot, LAST_EXPORT_KEY } from "./backup.js";
// "Forgot it?" (phase3-spec §3 J5): the locked record is kept aside first.
export { replaceLockedData, replaceUnreadableData, startOver } from "./store.js";
