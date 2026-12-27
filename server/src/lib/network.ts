/**
 * Who may talk to this server: where it listens, which web pages may call it,
 * and which Host names it answers to.
 *
 * Ikid's default is one person on one computer, with no password. That only
 * stays private if nothing but that computer can reach the API:
 *
 *  - Listen on 127.0.0.1, not every network interface, so nobody on the same
 *    Wi-Fi can call it. A server meant for other devices (Docker, a home
 *    server) sets HOST=0.0.0.0 and requires sign-in.
 *  - Cross-origin requests are allowed only from an exact localhost origin, or
 *    from IKID_ORIGIN. A loose pattern would let `localhost.evil.example`
 *    read every transaction with the user's cookies.
 *  - While listening locally, answer only to local Host names. Otherwise a web
 *    page can point its own domain at 127.0.0.1 ("DNS rebinding") and become
 *    same-origin with the API.
 */
import type { RequestHandler } from "express";

export const DEFAULT_HOST = "127.0.0.1";

/** The address to listen on: HOST, or this computer only. */
export function listenHost(env: NodeJS.ProcessEnv = process.env): string {
  const h = env.HOST?.trim();
  return h ? h : DEFAULT_HOST;
}

/** A host name (no port) that can only mean this computer. */
export function isLoopbackName(name: string): boolean {
  const h = name.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
}

/** True when the server listens on a loopback address only. */
export function listensLocally(env: NodeJS.ProcessEnv = process.env): boolean {
  return isLoopbackName(listenHost(env));
}

/** The name part of a Host header: "localhost:3001" → "localhost", "[::1]:80" → "[::1]". */
export function hostName(header: string): string {
  const h = header.trim();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  const colon = h.lastIndexOf(":");
  return colon === -1 ? h : h.slice(0, colon);
}

/** Origins configured with IKID_ORIGIN (comma-separated), exactly as written. */
export function configuredOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.IKID_ORIGIN ?? "").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
}

/** An exact local origin: http(s)://localhost, 127.0.0.1 or [::1], any port. */
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

/** The `origin` option for the cors middleware. */
export function corsOrigin(env: NodeJS.ProcessEnv = process.env): string[] | RegExp {
  const origins = configuredOrigins(env);
  return origins.length ? origins : LOCAL_ORIGIN;
}

/**
 * While the server listens locally, refuse any request whose Host header names
 * somewhere else. A server listening on the network (HOST=0.0.0.0) is reached
 * by whatever name its owner gave it, so it skips this check and relies on
 * sign-in instead.
 */
export function hostGuard(env: NodeJS.ProcessEnv = process.env): RequestHandler {
  if (!listensLocally(env)) return (_req, _res, next) => next();
  const allowed = new Set(configuredOrigins(env).map((o) => {
    try { return new URL(o).hostname.toLowerCase(); } catch { return ""; }
  }).filter(Boolean));
  return (req, res, next) => {
    const name = hostName(req.headers.host ?? "");
    if (isLoopbackName(name) || allowed.has(name.toLowerCase())) return next();
    res.status(421).json({
      error: "This Ikid server only answers on this computer. Open it at http://localhost, or set HOST to share it on your network.",
    });
  };
}
