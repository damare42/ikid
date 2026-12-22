// Browser storage APIs. Named explicitly because this file is also
// typechecked by the server workspace (its tests import the in-browser API),
// whose tsconfig has no DOM lib.
/// <reference lib="dom" />
/**
 * Asking the browser to keep this site's data.
 *
 * A plain module with no imports, so the import dialog and the banner can
 * call it from a click without pulling the in-browser API into the
 * installed build. Nothing here makes a network request.
 */

/**
 * Ask the browser not to clear this site's storage when the disk runs low.
 * Best-effort: browsers may decline without saying so.
 *
 * Call it only from something the person clicked ("Save a backup file").
 * Firefox shows a permission prompt, and one that appears by itself, right
 * after "Start with my own data", reads as suspicious.
 */
export async function requestDurableStorage(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/**
 * Whether the browser has agreed to keep this site's storage, or `null`
 * where it can't say. Only reads; never prompts.
 */
export async function storagePersisted(): Promise<boolean | null> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.persisted) return null;
    return await navigator.storage.persisted();
  } catch {
    return null;
  }
}
