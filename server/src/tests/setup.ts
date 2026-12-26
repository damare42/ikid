/**
 * The in-browser API under test is the browser app's: it keeps data, asks on
 * a first visit, and uses the app's storage names. A build sets this constant
 * (client/vite.config.ts); here it is a global, so a test can switch to the
 * demo with `vi.stubGlobal("__IKID_BUILD__", "demo")` and a fresh import.
 */
(globalThis as { __IKID_BUILD__?: string }).__IKID_BUILD__ = "app";
