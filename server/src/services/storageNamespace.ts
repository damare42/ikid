/**
 * Names for everything a build of the client keeps in the browser.
 *
 * The hosted demo and the browser app are served from the same origin
 * (`<base>demo/` and `<base>app/`). Browser storage is shared per origin, not
 * per path: a database, a BroadcastChannel, a Web Lock, a Cache Storage entry
 * or a sessionStorage key with the same name is the *same* one in both. So
 * without this, the demo's "Start the sample over" could regenerate on top of
 * the app's database, a save in one would tell tabs of the other to reload,
 * and the demo's service worker would delete the app's cached shell when it
 * activated.
 *
 * Each build gets a namespace, and every name is built from it here — one
 * place, so a test can check that nothing in client/src names storage any
 * other way. The installed (server-backed) build keeps the plain `ikid`
 * namespace, so its saved theme and layout choices are where they always were.
 *
 * Pure: no browser APIs, so the server's tests can check it directly.
 */

/** Which client a bundle is. `server`: the installed app talking to its own server. */
export type ClientBuild = "server" | "demo" | "app";

const NAMESPACES: Readonly<Record<ClientBuild, string>> = {
  server: "ikid",
  demo: "ikid-demo",
  app: "ikid-app",
};

/** Read a build name from wherever it was injected; anything unknown is the installed app. */
export function parseBuild(value: unknown): ClientBuild {
  return value === "demo" || value === "app" ? value : "server";
}

export function namespaceFor(build: ClientBuild): string {
  return NAMESPACES[build];
}

/**
 * Bumped when the service worker's cached shell must be thrown away wholesale.
 * The worker (client/public/sw.js) builds its cache name the same way —
 * `<namespace>-shell-v<version>` — and a test holds the two together.
 */
export const SHELL_CACHE_VERSION = 1;

export interface StorageNames {
  namespace: string;
  /** IndexedDB database holding the saved store. */
  database: string;
  /** BroadcastChannel tabs use to announce a save. */
  channel: string;
  /** Web Lock held around every save. */
  writeLock: string;
  /** Cache Storage entry the service worker keeps the app shell in. */
  shellCache: string;
  /** A localStorage or sessionStorage key. */
  key(name: string): string;
}

export function storageNames(namespace: string): StorageNames {
  return {
    namespace,
    database: namespace,
    channel: `${namespace}-store`,
    writeLock: `${namespace}-write`,
    shellCache: `${namespace}-shell-v${SHELL_CACHE_VERSION}`,
    key: (name) => `${namespace}-${name}`,
  };
}

/** The names a given build uses. */
export const storageFor = (build: ClientBuild): StorageNames => storageNames(namespaceFor(build));
