import { useCallback, useEffect, useRef, useState } from "react";
import { HashRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api, IS_DEMO } from "./lib/api";
import { IS_HOSTED_DEMO, STORAGE } from "./lib/build";
import { takeFlash } from "./lib/flash";
import { setCurrency } from "./lib/format";
import { pageEvent, track } from "./lib/track";
import type { SettingsDTO } from "@shared/types";
import type { DemoStatusDTO } from "@shared/demo";
import { Toast } from "./components/ui";
import { ImportDialog } from "./components/ImportDialog";
import { LoginScreen, type AuthStatus } from "./components/LoginScreen";
import { SignupScreen } from "./components/SignupScreen";
import { IkidLogo } from "./components/Logo";
import Landing from "./pages/Landing";
import Start from "./pages/Start";
import Dashboard from "./pages/Dashboard";
import Transactions from "./pages/Transactions";
import Accounts from "./pages/Accounts";
import Budgets from "./pages/Budgets";
import Goals from "./pages/Goals";
import Planner from "./pages/Planner";
import NetWorth from "./pages/NetWorth";
import Calculators from "./pages/Calculators";
import Retirement from "./pages/Retirement";
import Admin from "./pages/Admin";
import Analytics from "./pages/Analytics";
import Reports from "./pages/Reports";
import Settings from "./pages/Settings";
import Bills from "./pages/Bills";
import Reconcile from "./pages/Reconcile";
import DemoBanner from "./components/DemoBanner";
import UpdateNotice from "./components/UpdateNotice";
import LockScreen from "./components/LockScreen";
import { appGate } from "./lib/appGate";
import { LOCK_CHANGED_EVENT, LOCKED_EVENT } from "./lib/appEvents";
import { lockApi } from "./lib/appLock";
import { LOCK_NOW, LOCK_NOW_UNSAVED } from "./lib/lockCopy";
import { useAutoLock } from "./hooks/useAutoLock";
import { THEME_KEY, applyTheme, storedTheme } from "./lib/theme";
import { RESTORED_EVENT, type RestoredDetail } from "./lib/openRestored";

interface ProfilesInfo {
  active: string;
  profiles: { name: string; active: boolean; size: number }[];
}

// Rail is grouped: Money / Plan / Insight. Settings + Admin live in the
// avatar menu, not the rail (per the redesign).
const NAV_GROUPS = [
  {
    key: "gMoney",
    label: "Money",
    items: [
      { to: "/", label: "Dashboard", icon: "📊" },
      { to: "/transactions", label: "Transactions", icon: "🧾" },
      { to: "/accounts", label: "Accounts", icon: "🏦" },
      { to: "/reconcile", label: "Reconcile", icon: "⚖️" },
      { to: "/bills", label: "Bills", icon: "🗓️" },
      { to: "/budgets", label: "Budgets", icon: "🎯" },
      { to: "/goals", label: "Goals", icon: "🏁" },
    ],
  },
  {
    key: "gPlan",
    label: "Plan",
    items: [
      { to: "/networth", label: "Net Worth", icon: "💎" },
      { to: "/planner", label: "Planner", icon: "🧮" },
      { to: "/calculators", label: "Calculators", icon: "📐" },
      { to: "/retirement", label: "Retirement", icon: "🧭" },
    ],
  },
  {
    key: "gInsight",
    label: "Insight",
    items: [
      { to: "/analytics", label: "Analytics", icon: "📈" },
      { to: "/reports", label: "Reports", icon: "📄" },
    ],
  },
];

type NavEntry = { to: string; label: string; icon: string };

/** Under the navigation. The browser build has no SQLite: say what's true there. */
const FOOTER_LINE = IS_HOSTED_DEMO
  ? "Sample data · nothing kept · nothing uploaded"
  : IS_DEMO ? "Saved in this browser · nothing uploaded" : "100% local · SQLite · no cloud";

/**
 * One navigation link, shared by the desktop rail and the mobile drawer.
 *
 * Shared deliberately. The rail was `hidden md:flex` with nothing behind it, so
 * for eighteen months a phone could reach the Dashboard and no other screen —
 * the app had thirteen destinations and a phone visitor could see one. The
 * drawer that fixes that must never drift from the rail, and the cheapest way
 * to guarantee it is for both to render this.
 *
 * `touch` gives the drawer 44px rows (the WCAG 2.5.5 target size); the rail
 * stays denser because a mouse is a precise instrument and vertical space in a
 * 184px rail is scarce.
 */
function NavItem({ item, iconOnly = false, touch = false, onNavigate }: {
  item: NavEntry; iconOnly?: boolean; touch?: boolean; onNavigate?: () => void;
}) {
  return (
    <NavLink
      to={item.to}
      end={item.to === "/"}
      onClick={onNavigate}
      // Collapsed to icons the label has to survive somewhere, or the nav
      // becomes a guessing game: title for pointer users, aria-label for
      // screen readers.
      title={iconOnly ? item.label : undefined}
      aria-label={iconOnly ? item.label : undefined}
      // Active state is NOT signalled by colour alone (WCAG 1.4.1): accent
      // text + a 2px left rule + heavier weight.
      className={({ isActive }) =>
        `flex items-center gap-2.5 border-l-2 transition-colors ${
          touch ? "min-h-[44px] py-2 text-[15px]" : "py-[7px] text-[13px]"
        } ${iconOnly ? "justify-center pl-0" : "pl-2"} ${
          isActive
            ? "border-brand-600 font-extrabold text-brand-700 dark:text-brand-400"
            : "border-transparent font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
        }`
      }
    >
      <span className="w-5 text-center">{item.icon}</span>
      {!iconOnly && item.label}
    </NavLink>
  );
}

/**
 * The phone's navigation: a slide-over holding every destination the rail has.
 *
 * A drawer rather than a bottom tab bar, because there are thirteen
 * destinations in three groups. Tabs would mean choosing five winners and
 * making the other eight unreachable — which is the bug being fixed, just with
 * a smaller number.
 *
 * Closes on: choosing a link, tapping the scrim, and Escape. All three, because
 * a drawer you can't get out of is worse than no drawer, and on a phone the
 * back gesture won't help — the route didn't change.
 */
function MobileNav({ open, onClose, onSearch }: {
  open: boolean; onClose: () => void; onSearch: (q: string) => void;
}) {
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    // Stop the page behind from scrolling under the drawer.
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-30 md:hidden">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <nav
        aria-label="Main"
        className="absolute inset-y-0 left-0 flex w-[17rem] max-w-[85vw] flex-col overflow-y-auto border-r border-slate-200 bg-white px-4 py-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-5 flex items-start justify-between gap-2">
          <Link to="/" onClick={onClose} aria-label="ikid — go to the dashboard" className="rounded-chrome">
            <IkidLogo height={26} />
            <div className="mt-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              local finance
            </div>
          </Link>
          <button
            onClick={onClose}
            className="tap-size -mr-1 grid place-items-center rounded-chrome p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close navigation"
          >
            ✕
          </button>
        </div>
        {/* Search lives here on a phone because the header's search box is
            `hidden sm:block` — so below 640px the app had no way to search
            transactions at all. Hiding a primary action at a breakpoint and
            providing nothing in its place is the same mistake the missing
            navigation was, one control smaller. */}
        <form
          className="mb-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!q.trim()) return;
            onSearch(q);
            setQ("");
            onClose();
          }}
        >
          <input
            className="input w-full"
            placeholder="Search transactions…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search transactions"
          />
        </form>
        <div className="flex flex-col gap-4">
          {NAV_GROUPS.map((g) => (
            <div key={g.key}>
              {/* Always expanded here. The rail's collapsible groups save
                  vertical space on a screen that doesn't have much; a drawer
                  scrolls, so hiding things behind a second tap only adds work. */}
              <div className="px-1 pb-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                {g.label}
              </div>
              <div className="flex flex-col">
                {g.items.map((n) => (
                  <NavItem key={n.to} item={n} touch onNavigate={onClose} />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-5 border-t border-slate-100 pt-3 text-[12px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {FOOTER_LINE}
        </div>
      </nav>
    </div>
  );
}

const ROUTE_LABELS: Record<string, string> = {
  ...Object.fromEntries(NAV_GROUPS.flatMap((g) => g.items.map((i) => [i.to, i.label]))),
  "/settings": "Settings",
  "/admin": "Admin",
};

/**
 * App lock's Lock now: this tab and every other one. Saves the last change
 * first; the lock screen takes over when the store says it has locked.
 */
async function lockEverywhere(): Promise<void> {
  const out = await (await lockApi()).lockNow();
  if (!out.ok && out.reason === "unsaved") alert(LOCK_NOW_UNSAVED);
}

/** 34px avatar → dropdown: profile switcher (open mode), Settings, Admin, Lock now, Sign out. */
function AvatarMenu({ auth, lockOn }: { auth: AuthStatus | null; lockOn: boolean }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<ProfilesInfo | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    // The browser build has one set of data and no profiles to switch.
    if (IS_DEMO) return;
    api.get<ProfilesInfo>("/api/profiles").then(setInfo).catch(() => {});
  }, []);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  // Like the row menus in ui.tsx: focus moves to the first item on open, and
  // Escape closes the menu and puts focus back on the avatar button.
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>("button, a[href]")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const who = (auth?.enabled ? auth.current : info?.active) ?? "?";
  const initial = who.charAt(0).toUpperCase();

  async function activate(name: string) {
    try {
      await api.post("/api/profiles/activate", { name });
      window.location.reload();
    } catch (e: any) { alert(e.message); }
  }
  async function newProfile() {
    const name = prompt("New profile name (e.g. partner, business):");
    if (!name?.trim()) return;
    try {
      const created = await api.post<{ name: string }>("/api/profiles", { name: name.trim() });
      await activate(created.name);
    } catch (e: any) { alert(e.message); }
  }
  async function signOut() {
    await api.post("/api/auth/logout").catch(() => {});
    // Land on the public welcome page rather than the login form: signing out
    // is usually "I'm done", not "let me log in as someone else".
    // `replace` rather than setting the hash, so Back doesn't walk into the
    // page they just left; `reload` is what actually clears the signed-in app
    // state from memory, since a hash-only change never reloads.
    const { pathname, search } = window.location;
    window.location.replace(`${pathname}${search}#/welcome`);
    window.location.reload();
  }
  function go(to: string) { setOpen(false); navigate(to); }

  // `tap-size`: 44px tall on a touch screen.
  const itemCls = "tap-size flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-slate-100 hover:text-brand-700 dark:hover:bg-slate-800";

  return (
    <div className="relative" ref={ref}>
      <button
        ref={triggerRef}
        // 34px for a mouse; `tap-size` makes it 44px on a touch screen.
        className="tap-size grid h-[34px] w-[34px] place-items-center rounded-chrome bg-brand-600 text-sm font-bold text-white"
        onClick={() => setOpen((o) => !o)}
        title={IS_DEMO ? "Menu" : who}
        aria-label={IS_DEMO ? "Menu" : "Account menu"}
        aria-expanded={open}
      >
        {IS_DEMO ? (
          // A person, not a letter: there's no name here to take one from.
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
               strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8" />
          </svg>
        ) : initial}
      </button>
      {open && (
        <div ref={menuRef} className="absolute right-0 top-11 z-30 w-[212px] border border-slate-200 bg-white py-1 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="truncate text-sm font-semibold">{IS_HOSTED_DEMO ? "Demo · nothing kept" : IS_DEMO ? "Stored on this device" : who}</span>
            {auth?.isAdmin && (
              <span className="rounded-chrome bg-brand-100 px-1.5 py-0.5 text-[12px] font-semibold text-brand-800 dark:bg-brand-900/40 dark:text-brand-200">admin</span>
            )}
          </div>

          {!IS_DEMO && !auth?.enabled && info && (
            <div className="border-t border-slate-100 py-1 dark:border-slate-800">
              <div className="px-3 py-1 text-[12px] font-semibold uppercase tracking-widest text-slate-400">Profiles</div>
              {info.profiles.map((p) => (
                <button key={p.name} className={itemCls} onClick={() => (p.name === info.active ? setOpen(false) : activate(p.name))}>
                  <span>👤</span>
                  <span className="flex-1 truncate">{p.name}</span>
                  {p.name === info.active && <span className="text-brand-600">✓</span>}
                </button>
              ))}
              <button className={itemCls} onClick={newProfile}><span>＋</span> New profile</button>
            </div>
          )}

          <div className="border-t border-slate-100 py-1 dark:border-slate-800">
            <button className={itemCls} onClick={() => go("/settings")}><span>⚙️</span> Settings</button>
            {auth?.isAdmin && <button className={itemCls} onClick={() => go("/admin")}><span>🛡️</span> Admin</button>}
            <a className={itemCls} href="#/welcome" onClick={() => setOpen(false)}><span>ℹ️</span> About Ikid</a>
            {lockOn && (
              <button className={itemCls} onClick={() => { setOpen(false); void lockEverywhere(); }}>
                <span aria-hidden="true">🔒</span> {LOCK_NOW}
              </button>
            )}
            {auth?.enabled && (
              <button className={`${itemCls} hover:!text-brand-700`} onClick={signOut}><span>🚪</span> Sign out</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Shell({ auth, lockOn }: { auth: AuthStatus | null; lockOn: boolean }) {
  const [importOpen, setImportOpen] = useState(false);
  const [importAccount, setImportAccount] = useState<number | null>(null);
  const [theme, setTheme] = useState<string>(storedTheme);
  const [refreshKey, setRefreshKey] = useState(0);
  const [search, setSearch] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(STORAGE.key("nav-groups")) ?? "") ?? {}; }
    catch { return {}; }
  });
  const isGroupOpen = (k: string) => openGroups[k] !== false; // default open
  function toggleGroup(k: string) {
    setOpenGroups((prev) => {
      const next = { ...prev, [k]: prev[k] === false ? true : false };
      localStorage.setItem(STORAGE.key("nav-groups"), JSON.stringify(next));
      return next;
    });
  }

  // Collapsing the whole rail to icons buys back ~160px, which matters on the
  // wide tables (Transactions, Reconcile) and on a 13" laptop generally.
  // Remembered, because a person who wants the room wants it every time.
  const [railCollapsed, setRailCollapsed] = useState(
    () => localStorage.getItem(STORAGE.key("nav-collapsed")) === "1",
  );
  function toggleRail() {
    setRailCollapsed((prev) => {
      localStorage.setItem(STORAGE.key("nav-collapsed"), prev ? "0" : "1");
      return !prev;
    });
  }
  const [menuOpen, setMenuOpen] = useState(false);
  // A success message left by whatever reloaded or reopened the page (a
  // restored backup, say). Taken once, on mount, so it shows once.
  const [flash, setFlash] = useState<string | null>(() => takeFlash());
  // Stable, so the toast's timer isn't restarted by every render of the shell.
  const dismissFlash = useCallback(() => setFlash(null), []);
  // Gone on moving to another screen: it was about the one it came with.
  const flashPath = useRef(location.pathname);
  useEffect(() => {
    if (location.pathname !== flashPath.current) setFlash(null);
    flashPath.current = location.pathname;
  }, [location.pathname]);
  const sectionLabel = ROUTE_LABELS[location.pathname] ?? "";

  // Belt and braces: NavItem closes the drawer on tap, but anything else that
  // navigates (a chart drilling into a category, the net-worth card) should
  // leave it closed too.
  useEffect(() => setMenuOpen(false), [location.pathname]);

  // Page-view telemetry (feature key only, no data).
  useEffect(() => {
    track(pageEvent(location.pathname));
  }, [location.pathname]);

  // Let any page open the import dialog (optionally preselecting an account).
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent).detail as { accountId?: number | null } | undefined;
      setImportAccount(detail?.accountId ?? null);
      setImportOpen(true);
    };
    window.addEventListener("ikid:open-import", onOpen);
    return () => window.removeEventListener("ikid:open-import", onOpen);
  }, []);

  useEffect(() => {
    applyTheme(theme);
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    api.get<SettingsDTO>("/api/settings").then((s) => setCurrency(s.currency)).catch(() => {});
  }, []);

  function toggleTheme() {
    setTheme((t) => (t === "dark" ? "light" : "dark"));
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    navigate(`/transactions?search=${encodeURIComponent(search)}`);
  }

  return (
    <div className="flex min-h-screen">
      <MobileNav
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onSearch={(q) => navigate(`/transactions?search=${encodeURIComponent(q)}`)}
      />

      {/* Rail */}
      <aside
        className={`no-print sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-200 bg-white py-6 transition-[width] duration-200 md:flex dark:border-slate-800 dark:bg-slate-900 ${
          railCollapsed ? "w-[56px] px-2" : "w-[184px] px-4"
        }`}
      >
        {/* The toggle lives with the brand, not at the foot of the rail: it's
            chrome for the panel itself, so it belongs at the panel's head where
            you look first. Icon only — a button labelled "Collapse" is one more
            word competing with the navigation it's meant to get out of the way
            of. */}
        <div className={`mb-6 flex ${railCollapsed ? "flex-col items-center gap-2" : "items-start gap-2"}`}>
          {/* The brand is the way home, as it is on nearly every site: a link
              to the dashboard, which is what "/" opens on. */}
          <Link
            to="/"
            aria-label="ikid — go to the dashboard"
            title="Dashboard"
            className="block min-w-0 flex-1 rounded-chrome"
          >
            {/* The wordmark is ~1.54:1, so 22px high is ~34px wide and still
                fits the 44px of content the collapsed rail leaves. */}
            <IkidLogo height={railCollapsed ? 22 : 30} />
            {!railCollapsed && (
              <div className="mt-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">local finance</div>
            )}
          </Link>
          <button
            onClick={toggleRail}
            className="shrink-0 rounded-chrome p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-300"
            title={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!railCollapsed}
          >
            {/* Drawn rather than typed: "«" renders at the mercy of the font and
                came out small and off-centre. An SVG is the same size on every
                platform and can be given a real 20px target. */}
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
                 strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2.5" />
              <line x1="9.5" y1="4" x2="9.5" y2="20" />
              {railCollapsed
                ? <polyline points="14,9.5 16.5,12 14,14.5" />
                : <polyline points="16.5,9.5 14,12 16.5,14.5" />}
            </svg>
          </button>
        </div>
        <nav className="flex flex-1 flex-col gap-4 overflow-y-auto">
          {NAV_GROUPS.map((g) => (
            <div key={g.key}>
              {/* Collapsed, the group headings are just noise — the icons are
                  the whole navigation — but a hairline keeps the grouping
                  legible rather than running everything together. */}
              {railCollapsed ? (
                <div className="mx-2 mb-1 border-t border-slate-100 first:border-0 dark:border-slate-800" />
              ) : (
                <button
                  className="flex w-full items-center justify-between px-1 pb-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                  onClick={() => toggleGroup(g.key)}
                >
                  {g.label}
                  <span className={`text-[11px] transition-transform ${isGroupOpen(g.key) ? "" : "-rotate-90"}`}>▾</span>
                </button>
              )}
              {(railCollapsed || isGroupOpen(g.key)) && (
                <div className="flex flex-col">
                  {g.items.map((n) => (
                    <NavItem key={n.to} item={n} iconOnly={railCollapsed} />
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>
        {!railCollapsed && (
          <div className="mt-4 border-t border-slate-100 pt-3 text-[12px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {FOOTER_LINE}
          </div>
        )}
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-10 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/85 px-4 backdrop-blur sm:px-5 dark:border-slate-800 dark:bg-slate-900/85">
          {/* The only way into the rest of the app below 768px. */}
          <button
            className="tap-size -ml-1 grid place-items-center rounded-chrome p-2 text-slate-600 hover:bg-slate-100 md:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            onClick={() => setMenuOpen(true)}
            aria-label="Open navigation"
            aria-expanded={menuOpen}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
                 strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
          {/* Hidden on the narrowest phones, where it was cut to "TRANSACTIO…"
              and squeezed ↑ Import onto two lines; the page has its own H1. */}
          <div className="hidden truncate text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500 min-[400px]:block dark:text-slate-400">{sectionLabel}</div>
          <form onSubmit={submitSearch} className="mx-auto hidden max-w-sm flex-1 sm:block">
            <input
              className="input w-full"
              placeholder="Search transactions…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>
          <div className="ml-auto flex items-center gap-2">
            <button className="btn-primary whitespace-nowrap" onClick={() => setImportOpen(true)}>↑ Import</button>
            {/* On a phone Settings is in the menu; with room, it's named here too. */}
            <NavLink
              to="/settings"
              className="btn-ghost tap-size hidden items-center gap-1.5 !px-2 md:inline-flex"
              title="Settings"
            >
              <span aria-hidden="true">⚙️</span> Settings
            </NavLink>
            <button className="btn-ghost tap-size !px-2" onClick={toggleTheme} title="Toggle dark mode">
              {document.documentElement.classList.contains("dark") ? "☀️" : "🌙"}
            </button>
            <AvatarMenu auth={auth} lockOn={lockOn} />
          </div>
        </header>

        {/* Sits above the routed page, so it's present on every screen — the
            one thing you must never miss is that these numbers aren't yours. */}
        <DemoBanner />

        <main className="mx-auto w-full max-w-[1200px] flex-1 px-5 py-6 md:px-8">
          <Routes>
            <Route path="/" element={<Dashboard key={refreshKey} />} />
            <Route path="/transactions" element={<Transactions key={refreshKey} />} />
            <Route path="/accounts" element={<Accounts key={refreshKey} />} />
            <Route path="/reconcile" element={<Reconcile key={refreshKey} />} />
            <Route path="/bills" element={<Bills key={refreshKey} />} />
            <Route path="/budgets" element={<Budgets />} />
            <Route path="/goals" element={<Goals />} />
            <Route path="/networth" element={<NetWorth />} />
            <Route path="/planner" element={<Planner />} />
            <Route path="/calculators" element={<Calculators />} />
            <Route path="/retirement" element={<Retirement />} />
            {auth?.isAdmin && <Route path="/admin" element={<Admin />} />}
            <Route path="/analytics" element={<Analytics key={refreshKey} />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/settings" element={<Settings onThemeChange={setTheme} />} />
          </Routes>
        </main>
      </div>

      {flash && <Toast message={flash} onDismiss={dismissFlash} ms={8000} />}

      {importOpen && (
        <ImportDialog
          initialAccountId={importAccount}
          onClose={() => { setImportOpen(false); setImportAccount(null); }}
          onImported={() => setRefreshKey((k) => k + 1)}
        />
      )}
    </div>
  );
}

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [checked, setChecked] = useState(false);
  // Browser build only: has this browser chosen how to start yet? Asked once,
  // before anything renders, so a first visit never flashes the dashboard.
  const [storage, setStorage] = useState<DemoStatusDTO["browserStorage"] | null>(null);
  const [storageChecked, setStorageChecked] = useState(!IS_DEMO);
  // A backup was just restored (lib/openRestored.ts): every screen is taken
  // down, then put back on "/" with the restored data — a reload's fresh
  // start, but the store keeps the key it was saved under.
  const [reopening, setReopening] = useState(false);
  // …and opened with a locked backup's recovery code: a new phrase first.
  const [phraseCode, setPhraseCode] = useState<string | null>(null);

  const checkAuth = () =>
    api
      .get<AuthStatus>("/api/auth/status")
      .then(setAuth)
      .catch(() => setAuth(null))
      .finally(() => setChecked(true));

  const checkStorage = () =>
    api
      .get<DemoStatusDTO>("/api/demo/status")
      .then((s) => setStorage(s.browserStorage ?? null))
      .catch(() => setStorage(null))
      .finally(() => setStorageChecked(true));

  useEffect(() => {
    if (IS_DEMO) {
      void checkStorage();
      // App lock. Locked: every screen goes at once, and with them all they
      // fetched — before the status even comes back. Turned on, off or
      // unlocked: ask again what to show.
      const onLocked = () => {
        setPhraseCode(null);
        setStorage((s) => (s ? { ...s, lock: "locked" } : { enabled: true, lastSavedAt: null, error: null, lastExportAt: null, lock: "locked" }));
        void checkStorage();
      };
      const onLockChanged = () => void checkStorage();
      const onRestored = (e: Event) => {
        setPhraseCode((e as CustomEvent<RestoredDetail>).detail?.recoveryCode ?? null);
        setReopening(true);
      };
      window.addEventListener(LOCKED_EVENT, onLocked);
      window.addEventListener(LOCK_CHANGED_EVENT, onLockChanged);
      window.addEventListener(RESTORED_EVENT, onRestored);
      return () => {
        window.removeEventListener(LOCKED_EVENT, onLocked);
        window.removeEventListener(LOCK_CHANGED_EVENT, onLockChanged);
        window.removeEventListener(RESTORED_EVENT, onRestored);
      };
    }
  }, []);

  // Runs once every screen is down (the gate is "wait"), so nothing still
  // mounted sees the address change: the app comes back on the dashboard.
  useEffect(() => {
    if (!reopening) return;
    window.location.hash = "#/";
    void checkStorage().finally(() => setReopening(false));
  }, [reopening]);

  useEffect(() => {
    checkAuth();
    // Session expired mid-use → bounce to the login screen.
    const onUnauthorized = () => checkAuth();
    window.addEventListener("ikid:unauthorized", onUnauthorized);
    return () => window.removeEventListener("ikid:unauthorized", onUnauthorized);
  }, []);

  const gate = appGate({
    isDemo: IS_DEMO, checked: checked && storageChecked && !reopening, storage, choosingPhrase: phraseCode != null,
  });
  const lockOn = IS_DEMO && storage?.lock === "unlocked";
  useAutoLock(gate === "app" && lockOn);

  if (gate === "wait") return null;
  // Locked: the lock screen, whatever the address. Never the welcome screen
  // (the data is there, just locked) and never the app's screens, which would
  // only be refused.
  if (gate === "lock") {
    return (
      <>
        <UpdateNotice />
        <LockScreen
          key="lock"
          notice={storage?.otherTab?.lostChange ? storage.otherTab.message : null}
          onOpened={() => void checkStorage()}
        />
      </>
    );
  }
  // A locked backup restored with its recovery code: Ikid is open with the
  // file's lock, and a new unlock phrase comes first, as after "Use my
  // recovery code" on the lock screen.
  if (gate === "newPhrase") {
    return (
      <>
        <UpdateNotice />
        <LockScreen
          key="newPhrase"
          notice={null}
          choosePhraseWith={phraseCode}
          onOpened={() => {
            setPhraseCode(null);
            void checkStorage();
          }}
        />
      </>
    );
  }
  // Read-only data is never a first visit (the store makes sure), so the
  // read-only notice is shown rather than the welcome screen.
  const firstRun = gate === "start";
  return (
    <>
      {/* Outside the routes, so a new version is offered on every screen. */}
      <UpdateNotice />
      <HashRouter>
        <Routes>
          {/* Public — no sign-in required */}
          <Route path="/welcome" element={<Landing />} />
          {/* Browser build: the first-visit choice. Only while there is one to
              make; the installed build never has this screen. */}
          <Route
            path="/start"
            element={
              firstRun ? (
                <Start
                  storageEnabled={storage?.enabled !== false}
                  onChosen={() => {
                    setStorage((s) => (s ? { ...s, firstRun: false } : s));
                    window.location.hash = "#/";
                  }}
                />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          {/* There is nothing to sign up to in the demo: no server, no accounts.
              Showing the form and failing on submit would waste someone's time
              and teach them the wrong thing about the product. */}
          <Route path="/signup" element={IS_DEMO ? <Landing /> : <SignupScreen />} />
          <Route
            path="*"
            element={
              firstRun ? (
                <Navigate to="/start" replace />
              ) : auth?.enabled && !auth.signedIn ? (
                <LoginScreen status={auth} onSignedIn={() => location.reload()} />
              ) : (
                <Shell auth={auth} lockOn={lockOn} />
              )
            }
          />
        </Routes>
      </HashRouter>
    </>
  );
}
