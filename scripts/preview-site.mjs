#!/usr/bin/env node
/**
 * Serve the built site (landing page, demo/ and app/) the way GitHub Pages
 * does: everything under site.config.json's base path, on one origin. Vite's
 * own preview serves one build at a time, which can't show the demo and the
 * app side by side or prove they keep separate data.
 *
 *   npm run build:site && npm run preview:site          # http://localhost:4173<base>
 *   npm run preview:site -- --host                      # also on your Wi-Fi, for a phone
 *   npm run preview:site -- --port 5000
 *
 * Local only and read-only: it serves files from site/ and nothing else.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(root, "site");
const { base } = JSON.parse(fs.readFileSync(path.join(root, "site.config.json"), "utf8"));
const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]) || 4173;
const host = args.includes("--host") ? "0.0.0.0" : "127.0.0.1";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain",
  ".xml": "application/xml", ".woff2": "font/woff2", ".map": "application/json",
};

function send(res, file, status = 200) {
  res.writeHead(status, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
  fs.createReadStream(file).pipe(res);
}

http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  if (!url.startsWith(base)) {
    res.writeHead(302, { location: base });
    return res.end();
  }
  let file = path.join(site, url.slice(base.length));
  if (!file.startsWith(site)) { res.writeHead(400); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (!url.endsWith("/")) { res.writeHead(301, { location: url + "/" }); return res.end(); }
    file = path.join(file, "index.html");
  }
  if (fs.existsSync(file)) return send(res, file);
  send(res, path.join(site, "404.html"), 404);
}).listen(port, host, () => {
  console.log(`Serving site/ at http://localhost:${port}${base}  (demo: ${base}demo/, app: ${base}app/)`);
  if (host === "0.0.0.0") {
    for (const nets of Object.values(os.networkInterfaces())) {
      for (const n of nets ?? []) if (n.family === "IPv4" && !n.internal) console.log(`  on your network: http://${n.address}:${port}${base}`);
    }
  }
});
