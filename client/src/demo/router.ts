/**
 * A tiny HTTP router that never touches the network.
 *
 * `api.ts` hands every request here when the demo build flag is set. Handlers
 * are registered against "METHOD /api/path" and may use `:params`, so the
 * routing table reads like the Express one it stands in for.
 */
import {
  catchUpWithOtherTabs, LockedError, lockState, OtherTabConflictError, ReadOnlyError, ready, readOnlyState, ReplacementNotSavedError, runChange,
} from "./store.js";

export interface DemoRequest {
  method: string;
  /** Path with the query string removed. */
  path: string;
  query: URLSearchParams;
  params: Record<string, string>;
  body: unknown;
  /** Let through while the saved data is damaged (see `whileUnreadable`): the handler must not write the usual way. */
  overDamaged?: boolean;
}

export type DemoHandler = (req: DemoRequest) => unknown | Promise<unknown>;

/** Thrown by a handler to produce a non-200 the client will surface normally. */
export class DemoHttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Route {
  method: string;
  segments: string[];
  handler: DemoHandler;
  /** False for a non-GET that never changes data (see `handle`). */
  saves: boolean;
  /** Answers while App lock is locked: it reads nothing of the person's data. */
  whileLocked: boolean;
  /**
   * Runs while read-only because the saved data is damaged (`unreadable`,
   * never `newer`), when this says so: restoring a backup over it. The
   * handler does its own write, keeping the damaged record aside first.
   */
  whileUnreadable?: (query: URLSearchParams) => boolean;
}

const routes: Route[] = [];

export function route(
  spec: string,
  handler: DemoHandler,
  opts: { saves?: boolean; whileLocked?: boolean; whileUnreadable?: (query: URLSearchParams) => boolean } = {},
): void {
  const [method, path] = spec.split(" ");
  routes.push({
    method, segments: path.split("/").filter(Boolean), handler,
    saves: opts.saves ?? method !== "GET", whileLocked: opts.whileLocked ?? false, whileUnreadable: opts.whileUnreadable,
  });
}

function match(
  method: string, path: string,
): Pick<Route, "handler" | "saves" | "whileLocked" | "whileUnreadable"> & { params: Record<string, string> } | null {
  const parts = path.split("/").filter(Boolean);
  for (const r of routes) {
    if (r.method !== method || r.segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < r.segments.length; i++) {
      const seg = r.segments[i];
      if (seg.startsWith(":")) params[seg.slice(1)] = decodeURIComponent(parts[i]);
      else if (seg !== parts[i]) { ok = false; break; }
    }
    if (ok) return { handler: r.handler, params, saves: r.saves, whileLocked: r.whileLocked, whileUnreadable: r.whileUnreadable };
  }
  return null;
}

/**
 * Handle one request. Mirrors what `fetch` would have returned, including the
 * small artificial delay — without it every screen paints synchronously, the
 * loading states never appear, and the demo misrepresents how the real app
 * behaves on a first paint.
 */
export async function handle(method: string, url: string, body: unknown): Promise<unknown> {
  await ready();
  const qIndex = url.indexOf("?");
  const path = qIndex >= 0 ? url.slice(0, qIndex) : url;
  const query = new URLSearchParams(qIndex >= 0 ? url.slice(qIndex + 1) : "");

  const found = match(method, path);
  if (!found) throw new DemoHttpError(404, `Not available in the demo: ${method} ${path}`);

  // Locked by App lock: nothing is loaded, so nothing can be shown or
  // changed — only the status the lock screen needs. 423, so the UI can tell
  // "locked" from any other refusal.
  if (lockState() === "locked" && !found.whileLocked) throw new DemoHttpError(423, new LockedError().message);

  // Saved data this page can't use is kept by refusing every change — reset,
  // start-own, load-demo and restore included — before a handler runs. The
  // one exception: a replace restore over damaged data, which keeps the
  // damaged record aside before writing (`whileUnreadable`).
  const locked = readOnlyState();
  const overDamaged = locked?.reason === "unreadable" && !!found.whileUnreadable?.(query);
  if (locked && found.saves && !overDamaged) throw new DemoHttpError(409, locked.message);

  await new Promise((r) => setTimeout(r, 60));
  const req: DemoRequest = { method, path, query, params: found.params, body };
  try {
    // A change first checks whether another tab has saved since this one
    // loaded, and loads that if so, so it never lands on stale data. Then it
    // is saved (soon, debounced) — on a failed request too: a handler can
    // mutate and then throw, and the store should be persisted as it
    // actually is, not as it was.
    if (overDamaged) return await found.handler({ ...req, overDamaged: true });
    if (found.saves) return await runChange(() => found.handler(req));
    await catchUpWithOtherTabs();
    return await found.handler(req);
  } catch (e) {
    // Locked while this request waited (another tab locked afresh).
    if (e instanceof LockedError) throw new DemoHttpError(423, e.message);
    if (e instanceof ReadOnlyError || e instanceof OtherTabConflictError) throw new DemoHttpError(409, e.message);
    if (e instanceof ReplacementNotSavedError) throw new DemoHttpError(507, e.message);
    throw e;
  }
}

// ---------- helpers shared by the handler modules ----------

export const num = (q: URLSearchParams, k: string): number | undefined => {
  const v = q.get(k);
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

export const str = (q: URLSearchParams, k: string): string | undefined => q.get(k) || undefined;

export const bool = (q: URLSearchParams, k: string): boolean | undefined => {
  const v = q.get(k);
  if (v == null || v === "") return undefined;
  return v === "true";
};
