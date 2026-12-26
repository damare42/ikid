/**
 * App lock, for the screens: the in-browser store's lock functions, loaded
 * the way api.ts loads the in-browser API — only in a browser build, so the
 * installed build never carries them.
 *
 * Nothing secret passes through here but the phrase or code being typed,
 * straight to the store; nothing is kept.
 */
type Demo = typeof import("@demo");

export async function lockApi(): Promise<Demo> {
  if (import.meta.env.VITE_IKID_DEMO !== "1") throw new Error("App lock is only in Ikid in a browser.");
  return import("@demo");
}

