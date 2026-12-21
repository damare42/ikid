/**
 * A one-line success message that survives a page reload.
 *
 * Choosing how to start, or restoring a backup file, reloads the page so
 * every screen starts from the new data. The "it worked" message has to
 * outlive that reload, so it waits in this tab's sessionStorage until the
 * app shell takes it and shows it once.
 */
const KEY = "ikid-flash";

export function setFlash(message: string): void {
  try {
    sessionStorage.setItem(KEY, message);
  } catch {
    // Storage refused (some private modes): the message is lost, the action isn't.
  }
}

/** The waiting message, if there is one — removed as it's read, so it shows once. */
export function takeFlash(): string | null {
  try {
    const message = sessionStorage.getItem(KEY);
    if (message != null) sessionStorage.removeItem(KEY);
    return message;
  } catch {
    return null;
  }
}
