/**
 * The parts that genuinely cannot work in a web page, answered honestly.
 *
 * The rule here: never fake success, and never fail silently. A visitor who
 * clicks "Backup database" should be told why nothing happened, because the
 * reason — there is no server and no database file — is the product's central
 * claim, not an apology.
 */
import { DemoHttpError, route } from "./router.js";
import { DEMO_GENERATED_AT_KEY, DEMO_SEED } from "@shared/demo";
import { isDemoData } from "./imports.js";
import { db, LOCKED_MESSAGE, lockState, persistStatus, readOnlyState, reset, startEmpty } from "./store.js";
import { allTxns } from "./data.js";
import { IS_HOSTED_DEMO } from "../lib/build.js";
import { DEMO_KEEPS_NOTHING } from "../lib/sampleDataCopy.js";
import { storagePersisted } from "./persist.js";

const CANNOT = (what: string, why: string) => () => {
  throw new DemoHttpError(400, `${what} isn't possible here — ${why} The installed Ikid can do it.`);
};

// ---------- auth: the demo is deliberately signed out of nothing ----------

route("GET /api/auth/status", () => ({
  enabled: false,
  current: "this browser",
  signedIn: true,
  isAdmin: false,
  allowSignups: false,
  profiles: [{ name: "this browser", protected: false }],
}));

route("POST /api/auth/login", CANNOT("Signing in", "there are no accounts here; Ikid in a browser keeps one set of data."));
route("POST /api/auth/signup", CANNOT("Creating an account", "accounts live on your own machine."));
route("POST /api/auth/logout", () => ({ ok: true }));
route("POST /api/auth/set-password", CANNOT("Setting a password", "there is no server here to hold one."));
route("POST /api/auth/remove-password", CANNOT("Changing the password", "there is no server here to hold one."));

// ---------- profiles ----------

// Named "this browser", so the word "demo" never reaches the screen.
route("GET /api/profiles", () => ({
  active: "this browser",
  profiles: [{ name: "this browser", id: "browser0", active: true, size: 0 }],
}));
route("POST /api/profiles", CANNOT("Creating a profile", "each profile is a separate database file on your computer."));
route("POST /api/profiles/rename", CANNOT("Renaming", "there is only one set of data here."));
route("POST /api/profiles/activate", CANNOT("Switching profiles", "there is only one set of data here."));

// ---------- admin / analytics collection ----------

route("GET /api/admin/overview", () => {
  throw new DemoHttpError(403, "The admin area belongs to whoever runs the install. There's nobody to administer here.");
});
route("GET /api/admin/users", () => {
  throw new DemoHttpError(403, "There are no accounts here.");
});
route("GET /api/admin/config", () => ({ allowSignups: false }));
// Usage tracking is a local file on a real install; here it goes nowhere,
// which is the correct behaviour rather than a stub.
// Fired on every page view. Without `saves: false` it counted as a write and
// re-saved the whole store every few seconds while someone just browsed.
route("POST /api/track", () => ({ ok: true }), { saves: false, whileLocked: true });

// ---------- database file operations ----------

route("POST /api/settings/backup", CANNOT("Backing up", "there is no database file in a web page."));
route("GET /api/settings/backups", () => []);
route("POST /api/settings/restore", CANNOT("Restoring", "there is no database file in a web page."));
route("POST /api/settings/restore-upload", CANNOT("Restoring", "there is no database file in a web page."));


// ---------- demo self-management ----------

/** Anything the visitor would lose. Categories and rules are defaults, so they don't count. */
const holdsOwnData = (): boolean => {
  const d = db();
  return !isDemoData() &&
    (d.transaction.length + d.account.length + d.budget.length + d.goal.length + d.asset.length + d.import.length) > 0;
};

// Answers while App lock is locked (nothing is loaded then, so it says only
// that), for the screen that asks for the phrase.
route("GET /api/demo/status", async () => {
  const demo = isDemoData();
  const ownData = holdsOwnData();
  const locked = lockState() === "locked"
    ? { message: LOCKED_MESSAGE }
    : readOnlyState();
  const d = db();
  return {
    isDemo: demo,
    profile: demo ? "demo" : "this browser",
    seed: demo ? DEMO_SEED : null,
    generatedAt: (d.setting.find((s) => s.key === DEMO_GENERATED_AT_KEY)?.value as string) ?? null,
    range: null,
    authEnabled: false,
    canLoadHere: !demo && !ownData && !locked,
    blockedReason: locked
      ? locked.message
      : demo
      ? "You're already looking at sample data."
      : ownData
        ? "Ikid already holds your own data here. Sample data only goes into an empty Ikid, so nothing of yours is ever written over."
        : null,
    demoProfileExists: demo,
    counts: {
      transactions: allTxns().length, accounts: d.account.length, assets: d.asset.length,
      goals: d.goal.length, budgets: d.budget.length, imports: d.import.length,
    },
    // Only reads the browser's answer; asking is left to a click.
    browserStorage: { ...persistStatus(), persisted: await storagePersisted() },
  };
}, { whileLocked: true });

route("POST /api/demo/reset", async () => {
  // Reset regenerates the demo. Pointed at someone's own data it would replace
  // it with invented numbers, so it is refused rather than trusted to the UI.
  if (!isDemoData()) throw new DemoHttpError(400, "Starting over only applies to sample data. Ikid holds your own data here.");
  await reset();
  return { ok: true, counts: { transactions: allTxns().length } };
});

route("POST /api/demo/load", async () => {
  if (isDemoData()) throw new DemoHttpError(400, "You're already looking at sample data.");
  if (holdsOwnData()) {
    throw new DemoHttpError(400, "Ikid already holds your own data here, so sample data won't be put over it.");
  }
  await reset();
  return {
    profile: "demo",
    seed: DEMO_SEED,
    note: "Loaded two years of made-up sample data.",
    counts: { transactions: allTxns().length },
  };
});

/** "Start with my own data": wipe the demo, keep the default categories and rules. */
route("POST /api/demo/start-own", async () => {
  // The demo keeps nothing; real data belongs in the app, which does.
  if (IS_HOSTED_DEMO) throw new DemoHttpError(400, DEMO_KEEPS_NOTHING);
  if (holdsOwnData()) throw new DemoHttpError(400, "This browser already holds your own data.");
  await startEmpty();
  return { ok: true };
});
