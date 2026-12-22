/**
 * Updates are applied when the person says so, never under them.
 *
 * In the browser builds the service worker serves the version of Ikid it was
 * built with (public/sw.js). A deploy brings a new worker, which installs
 * beside the running one and waits. This notices that and offers it: "A new
 * version of Ikid is ready. [Update now] [Later]".
 *
 *  - **Update now** saves anything still waiting to be saved, then tells the
 *    new worker to take over, and reloads once when it has.
 *  - **Later** hides the offer. The new version starts the next time Ikid is
 *    opened with no other Ikid tab open — what a browser does anyway.
 *  - Nothing reloads on its own. If another tab applied the update, this one
 *    says so and offers a reload, because the old version's files are gone
 *    from the cache and some screens could fail to open.
 *
 * Written against the few service-worker members it needs, so the tests can
 * drive it with plain objects.
 */

export type UpdateState =
  /** Nothing to offer. */
  | "none"
  /** A new version is installed and waiting. */
  | "ready"
  /** The person chose Later. */
  | "later"
  /** Saving, then handing over to the new version. */
  | "applying"
  /** Another tab applied an update; this one is running the old version. */
  | "elsewhere";

interface WorkerLike {
  state: string;
  postMessage(message: unknown): void;
  addEventListener(type: "statechange", listener: () => void): void;
}

export interface UpdateDeps {
  container: {
    controller: unknown;
    addEventListener(type: "controllerchange", listener: () => void): void;
  };
  registration: {
    waiting: WorkerLike | null;
    installing: WorkerLike | null;
    addEventListener(type: "updatefound", listener: () => void): void;
  };
  /** Write any save still pending. Rejects if it couldn't. */
  saveFirst: () => Promise<void>;
  reload: () => void;
}

export interface ShellUpdate {
  state(): UpdateState;
  subscribe(listener: () => void): () => void;
  /** Update now. */
  apply(): Promise<void>;
  /** Later. */
  later(): void;
  /** Reload into the version another tab applied. */
  reloadNow(): Promise<void>;
}

/** The message the worker acts on (public/sw.js). */
export const APPLY_UPDATE_MESSAGE = { type: "ikid:apply-update" } as const;

export function watchShellUpdates(deps: UpdateDeps): ShellUpdate {
  const { container, registration } = deps;
  const listeners = new Set<() => void>();
  let state: UpdateState = "none";
  let waiting: WorkerLike | null = null;
  // A page with no controller is a first visit: the worker that takes it over
  // is the first one, not an update.
  let hadController = container.controller != null;
  let reloading = false;

  const set = (next: UpdateState) => {
    if (next === state) return;
    state = next;
    for (const l of listeners) l();
  };

  const reloadOnce = () => {
    if (reloading) return;
    reloading = true;
    deps.reload();
  };

  const offer = (worker: WorkerLike) => {
    if (!hadController || state === "applying" || state === "elsewhere") return;
    waiting = worker;
    worker.addEventListener("statechange", () => {
      // Replaced by a newer one, or failed: nothing to offer from this one.
      if (worker.state === "redundant" && waiting === worker) {
        waiting = null;
        if (state === "ready" || state === "later") set("none");
      }
    });
    set("ready");
  };

  const track = (worker: WorkerLike | null) => {
    if (!worker) return;
    if (worker.state === "installed") {
      offer(worker);
      return;
    }
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed") offer(worker);
    });
  };

  if (registration.waiting) offer(registration.waiting);
  registration.addEventListener("updatefound", () => track(registration.installing));

  container.addEventListener("controllerchange", () => {
    if (state === "applying") reloadOnce();
    else if (hadController) set("elsewhere");
    hadController = true;
  });

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async apply() {
      if (state !== "ready" || !waiting) return;
      const worker = waiting;
      set("applying");
      try {
        await deps.saveFirst();
      } catch {
        // Not saved, so not safe to reload. Offer it again; the store shows
        // its own message about the save.
        set("ready");
        return;
      }
      worker.postMessage(APPLY_UPDATE_MESSAGE);
    },
    later() {
      if (state === "ready") set("later");
    },
    async reloadNow() {
      if (state !== "elsewhere") return;
      try {
        await deps.saveFirst();
      } catch {
        return;
      }
      reloadOnce();
    },
  };
}

// ---------------------------------------------------------------------------
// The page's one instance, for the notice to read.
// ---------------------------------------------------------------------------

let current: ShellUpdate | null = null;
const pageListeners = new Set<() => void>();

/** Start watching this page's registration. Called once, after it registers. */
export function startWatchingShellUpdates(deps: UpdateDeps): ShellUpdate {
  current = watchShellUpdates(deps);
  current.subscribe(() => pageListeners.forEach((l) => l()));
  pageListeners.forEach((l) => l());
  return current;
}

export const shellUpdate = {
  get: (): ShellUpdate | null => current,
  state: (): UpdateState => current?.state() ?? "none",
  subscribe(listener: () => void): () => void {
    pageListeners.add(listener);
    return () => pageListeners.delete(listener);
  },
};
