/**
 * Which client this bundle is, and the browser storage names that go with it.
 *
 *  - `server` — the installed Ikid, talking to its own server.
 *  - `app`    — Ikid in a browser (`<base>app/`): an in-browser API, saved in
 *               this browser's storage, installable.
 *  - `demo`   — the hosted demo (`<base>demo/`): the same in-browser API on
 *               sample data, kept in memory only. Reload and it starts over.
 *
 * Set by client/vite.config.ts from the build mode, as a replaced constant
 * rather than an import.meta.env value: this file is also typechecked by the
 * server workspace (its tests import the in-browser API), which has no Vite
 * types, and the tests set it as a plain global (see server/src/tests/setup.ts).
 */
import { namespaceFor, parseBuild, storageNames } from "@engine/storageNamespace.js";

declare const __IKID_BUILD__: string | undefined;
declare const __IKID_STORAGE_NS__: string | undefined;
declare const __IKID_APP_PATH__: string | undefined;

export const BUILD = parseBuild(typeof __IKID_BUILD__ !== "undefined" ? __IKID_BUILD__ : undefined);

/**
 * Every browser storage name this build uses. Never write an "ikid…" storage
 * name by hand. The build passes its namespace in resolved, so a bundle holds
 * only its own; the tests derive it from the build.
 */
export const STORAGE = storageNames(
  typeof __IKID_STORAGE_NS__ !== "undefined" ? __IKID_STORAGE_NS__ : namespaceFor(BUILD),
);

/**
 * The hosted demo: sample data only, nothing kept. It never offers to hold
 * someone's own data — it sends them to the app instead (`APP_PATH`).
 */
export const IS_HOSTED_DEMO = BUILD === "demo";

/**
 * Where the browser app is served: `<base>app/`, from site.config.json. The
 * relative fallback is right for the demo too, which sits beside it.
 */
export const APP_PATH = typeof __IKID_APP_PATH__ !== "undefined" ? __IKID_APP_PATH__ : "../app/";
