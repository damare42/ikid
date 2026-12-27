/**
 * Who can reach the local server. Ikid has no password by default, so it is
 * private only while nothing but this computer can talk to it: these go
 * through the real app over HTTP, the way a browser or another device would.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import {
  corsOrigin, hostName, isLoopbackName, listenHost, listensLocally,
} from "../lib/network.js";

type Reply = { status: number; headers: http.IncomingHttpHeaders; body: string };

/** Start the app on a free local port, send one request with these headers. */
async function call(headers: Record<string, string>, path = "/api/health"): Promise<Reply> {
  const server = createApp().listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise<Reply>((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, path, headers: { host: `localhost:${port}`, ...headers } },
        (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        },
      );
      req.on("error", reject);
      req.end();
    });
  } finally {
    server.close();
  }
}

afterEach(() => vi.unstubAllEnvs());

describe("where the server listens", () => {
  it("listens on this computer only unless HOST says otherwise", () => {
    expect(listenHost({})).toBe("127.0.0.1");
    expect(listenHost({ HOST: "  " })).toBe("127.0.0.1");
    expect(listenHost({ HOST: "0.0.0.0" })).toBe("0.0.0.0");
    expect(listensLocally({})).toBe(true);
    expect(listensLocally({ HOST: "::1" })).toBe(true);
    expect(listensLocally({ HOST: "0.0.0.0" })).toBe(false);
    expect(listensLocally({ HOST: "192.168.1.20" })).toBe(false);
  });

  it("knows which names mean this computer", () => {
    for (const h of ["localhost", "LOCALHOST", "app.localhost", "127.0.0.1", "127.8.9.10", "::1", "[::1]"]) {
      expect(isLoopbackName(h), h).toBe(true);
    }
    for (const h of ["localhost.attacker.example", "evil.com", "192.168.1.20", "0.0.0.0", "", "127.0.0.1.nip.io"]) {
      expect(isLoopbackName(h), h).toBe(false);
    }
  });

  it("reads the name out of a Host header", () => {
    expect(hostName("localhost:3001")).toBe("localhost");
    expect(hostName("[::1]:3001")).toBe("[::1]");
    expect(hostName("money.example.com")).toBe("money.example.com");
  });

  it("allows only exact local origins, or the configured ones", () => {
    const local = corsOrigin({}) as RegExp;
    for (const o of ["http://localhost:5173", "http://127.0.0.1:3001", "https://localhost", "http://[::1]:8080"]) {
      expect(local.test(o), o).toBe(true);
    }
    for (const o of ["https://localhost.attacker.example", "http://evil-localhost.com", "http://localhost:3001.evil.com", "http://localhost@evil.com"]) {
      expect(local.test(o), o).toBe(false);
    }
    expect(corsOrigin({ IKID_ORIGIN: "https://money.example.com/, https://b.example" }))
      .toEqual(["https://money.example.com", "https://b.example"]);
  });
});

describe("a web page on another site", () => {
  it("can't read the API from an origin that merely contains 'localhost'", async () => {
    const r = await call({ origin: "https://localhost.attacker.example" });
    expect(r.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("the app's own dev server still can", async () => {
    const r = await call({ origin: "http://localhost:5173" });
    expect(r.status).toBe(200);
    expect(r.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(r.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("can't reach it by pointing its own domain at this computer (DNS rebinding)", async () => {
    const r = await call({ host: "attacker.example:3001" }, "/api/transactions");
    expect(r.status).toBe(421);
    expect(JSON.parse(r.body).error).toMatch(/only answers on this computer/);
  });

  it("answers to every local name", async () => {
    for (const host of ["localhost:3001", "127.0.0.1:3001", "[::1]:3001"]) {
      expect((await call({ host })).status, host).toBe(200);
    }
  });

  it("answers to the configured site name", async () => {
    vi.stubEnv("IKID_ORIGIN", "https://money.example.com");
    expect((await call({ host: "money.example.com" })).status).toBe(200);
    expect((await call({ host: "other.example.com" })).status).toBe(421);
  });

  it("a server shared on the network answers to any name, and relies on sign-in", async () => {
    vi.stubEnv("HOST", "0.0.0.0");
    expect((await call({ host: "192.168.1.20:3001" })).status).toBe(200);
  });
});
