/**
 * The parts that genuinely cannot work in a web page, answered honestly.
 *
 * The rule here: never fake success, and never fail silently. A visitor who
 * clicks "Backup database" should be told why nothing happened, because the
 * reason — there is no server and no database file — is the product's central
 * claim, not an apology.
 */
import { DemoHttpError, route } from "./router.js";
import { DEMO_GENERATED_AT_KEY, DEMO_MARKER_KEY, DEMO_SEED } from "@shared/demo";
import { db, persistStatus, reset, startEmpty } from "./store.js";
import { allTxns } from "./data.js";

const CANNOT = (what: string, why: string) => () => {
  throw new DemoHttpError(400, `${what} isn't available in the demo — ${why} Install ikid and it works normally.`);
};

// ---------- auth: the demo is deliberately signed out of nothing ----------

route("GET /api/auth/status", () => ({
  enabled: false,
  current: "demo",
  signedIn: true,
  isAdmin: false,
  allowSignups: false,
  profiles: [{ name: "demo", protected: false }],
}));

route("POST /api/auth/login", CANNOT("Signing in", "there are no accounts here; the demo is a single sample profile."));
route("POST /api/auth/signup", CANNOT("Creating an account", "accounts live on your own machine."));
route("POST /api/auth/logout", () => ({ ok: true }));
route("POST /api/auth/set-password", CANNOT("Setting a password", "there is no server here to hold one."));
route("POST /api/auth/remove-password", CANNOT("Changing the password", "there is no server here to hold one."));

// ---------- profiles ----------

route("GET /api/profiles", () => ({
  active: "demo",
  profiles: [{ name: "demo", id: "demo0000", active: true, size: 0 }],
}));
route("POST /api/profiles", CANNOT("Creating a profile", "each profile is a separate database file on your computer."));
route("POST /api/profiles/rename", CANNOT("Renaming", "the browser version has a single profile."));
route("POST /api/profiles/activate", CANNOT("Switching profiles", "the demo only has one."));

// ---------- admin / analytics collection ----------

route("GET /api/admin/overview", () => {
  throw new DemoHttpError(403, "The admin area belongs to whoever runs the install. There's nobody to administer here.");
});
route("GET /api/admin/users", () => {
  throw new DemoHttpError(403, "No accounts exist in the demo.");
});
route("GET /api/admin/config", () => ({ allowSignups: false }));
// Usage tracking is a local file on a real install; here it goes nowhere,
// which is the correct behaviour rather than a stub.
route("POST /api/track", () => ({ ok: true }));

// ---------- database file operations ----------

route("POST /api/settings/backup", CANNOT("Backing up", "there is no database file in a web page."));
route("GET /api/settings/backups", () => []);
route("POST /api/settings/restore", CANNOT("Restoring", "there is no database file in a web page."));
route("POST /api/settings/restore-upload", CANNOT("Restoring", "there is no database file in a web page."));

/**
 * The JSON export is the one data operation that *should* work — it proves the
 * no-lock-in claim, and everything it needs is already in memory.
 */
route("GET /api/settings/export.json", () => ({
  format: "ikid-export",
  version: 1,
  exportedAt: new Date().toISOString(),
  profile: "demo",
  note: "Generated sample data from the ikid demo — not anybody's real finances.",
  counts: { transactions: allTxns().length, accounts: db().account.length },
  data: {
    accounts: db().account.map((a) => ({ name: a.name, type: a.type, currency: a.currency ?? "USD" })),
    categories: db().category.map((c) => ({ name: c.name, type: c.type, color: c.color })),
    merchants: db().merchant.map((m) => ({ name: m.name })),
    transactions: allTxns().map((t) => ({
      date: String(t.date instanceof Date ? t.date.toISOString().slice(0, 10) : t.date).slice(0, 10),
      description: t.description,
      amount: t.amount,
      hash: t.hash,
      isTransfer: Boolean(t.isTransfer),
      cleared: Boolean(t.cleared),
    })),
  },
}));

route("POST /api/settings/import.json", CANNOT("Importing", "restoring an export in the browser version isn't built yet."));

// ---------- statement import ----------

route("POST /api/imports/preview", CANNOT(
  "Importing a statement",
  "the demo is pre-filled with two years of generated history so you can see the result without uploading anything.",
));
route("POST /api/imports/commit", CANNOT("Importing a statement", "the demo comes pre-filled."));

// ---------- demo self-management ----------

/**
 * The browser version holds one dataset, and it is either the generated demo
 * or the visitor's own. The marker is the same settings row the installed
 * app's `loadDemoInto` writes, so "is this demo data?" has one answer in both.
 */
const isDemoData = (): boolean =>
  db().setting.some((s) => s.key === DEMO_MARKER_KEY && s.value === "1");

/** Anything the visitor would lose. Categories and rules are defaults, so they don't count. */
const holdsOwnData = (): boolean => {
  const d = db();
  return !isDemoData() &&
    (d.transaction.length + d.account.length + d.budget.length + d.goal.length + d.asset.length + d.import.length) > 0;
};

route("GET /api/demo/status", () => {
  const demo = isDemoData();
  const ownData = holdsOwnData();
  const d = db();
  return {
    isDemo: demo,
    profile: demo ? "demo" : "this browser",
    seed: demo ? DEMO_SEED : null,
    generatedAt: (d.setting.find((s) => s.key === DEMO_GENERATED_AT_KEY)?.value as string) ?? null,
    range: null,
    authEnabled: false,
    canLoadHere: !demo && !ownData,
    blockedReason: demo
      ? "You're already looking at demo data."
      : ownData
        ? "This browser already holds your own data. Demo data only loads into an empty browser, so nothing of yours is ever written over."
        : null,
    demoProfileExists: demo,
    counts: {
      transactions: allTxns().length, accounts: d.account.length, assets: d.asset.length,
      goals: d.goal.length, budgets: d.budget.length, imports: d.import.length,
    },
    browserStorage: persistStatus(),
  };
});

route("POST /api/demo/reset", async () => {
  // Reset regenerates the demo. Pointed at someone's own data it would replace
  // it with invented numbers, so it is refused rather than trusted to the UI.
  if (!isDemoData()) throw new DemoHttpError(400, "Reset only applies to demo data — this browser holds your own.");
  await reset();
  return { ok: true, counts: { transactions: allTxns().length } };
});

route("POST /api/demo/load", async () => {
  if (isDemoData()) throw new DemoHttpError(400, "You're already looking at demo data.");
  if (holdsOwnData()) {
    throw new DemoHttpError(400, "This browser already holds your own data, so demo data won't be loaded over it.");
  }
  await reset();
  return {
    profile: "demo",
    seed: DEMO_SEED,
    note: "Loaded two years of invented demo data.",
    counts: { transactions: allTxns().length },
  };
});

/** "Start with my own data": wipe the demo, keep the default categories and rules. */
route("POST /api/demo/start-own", async () => {
  if (holdsOwnData()) throw new DemoHttpError(400, "This browser already holds your own data.");
  await startEmpty();
  return { ok: true };
});
