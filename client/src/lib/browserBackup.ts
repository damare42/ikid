/**
 * Download the full JSON export as a file — the browser version's backup.
 *
 * On an install, "Export everything as JSON" is a plain link the server
 * answers with a Content-Disposition header. The browser version has no
 * server, so the document comes from the in-browser API and is handed to the
 * browser as a Blob download instead. Same document either way.
 */
import { api } from "./api";

/**
 * Fired after anything that can change what the demo banner should say — a
 * backup made, a backup restored. The app is hash-routed, so moving to another
 * screen is not a reload, and a banner that fetched its status once would keep
 * saying "DEMO DATA" over restored real data until the next full reload.
 */
export const DATA_CHANGED_EVENT = "ikid:data-changed";
export const announceDataChanged = () => window.dispatchEvent(new Event(DATA_CHANGED_EVENT));

export async function downloadBrowserBackup(): Promise<void> {
  const doc = await api.get<unknown>("/api/settings/export.json");
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ikid-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the download a moment to start before the URL is revoked.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  announceDataChanged(); // the "last backup" time moved
}
