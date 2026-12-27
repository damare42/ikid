/**
 * Restoring the database from a .db file can't lose what's there.
 *
 * It used to write any uploaded bytes straight over the live database and
 * keep one "<db>.pre-restore" copy. A wrong file broke the app at once ("file
 * is not a database"), and a second attempt replaced that one copy with the
 * broken file, so the original was gone. These go through the real app over
 * HTTP, against throwaway SQLite files.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { slow } from "./timeouts.js";

const TMP = path.join(os.tmpdir(), `ik-dbrestore-${process.pid}-${Date.now()}`);
const FIXTURES = path.join(TMP, "fixtures");
fs.mkdirSync(FIXTURES, { recursive: true });
process.env.IKID_DATA_DIR = TMP;

/** A fresh database with Ikid's schema at `file`. */
function makeDb(file: string) {
  execSync(`npx prisma db push --skip-generate --schema prisma/schema.prisma`, {
    cwd: path.resolve(__dirname, "../.."),
    env: { ...process.env, IKID_DATABASE_URL: "file:" + file },
    stdio: "ignore",
  });
}

const LIVE = path.join(TMP, "ikid.db");
const BACKUPS = path.join(TMP, "backups");
makeDb(LIVE);

const { createApp } = await import("../app.js");
const { prisma } = await import("../lib/prisma.js");

/** A database holding one account with this name. */
async function dbWithAccount(file: string, name: string) {
  makeDb(file);
  const db = new PrismaClient({ datasources: { db: { url: `file:${file}` } } });
  await db.account.create({ data: { name, type: "checking" } });
  await db.$disconnect();
}

let server: Server;
let base = "";

beforeAll(async () => {
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, slow(60_000));

afterAll(async () => {
  server?.close();
  await prisma.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true });
});

beforeEach(async () => {
  fs.rmSync(BACKUPS, { recursive: true, force: true });
  await prisma.account.deleteMany();
  await prisma.account.create({ data: { name: "My real checking", type: "checking" } });
});

async function upload(bytes: Buffer, name = "ikid.db") {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)]), name);
  const r = await fetch(`${base}/api/settings/restore-upload`, { method: "POST", body: form });
  return { status: r.status, body: await r.json() };
}

const accountNames = async () => (await prisma.account.findMany()).map((a) => a.name);
const safetyCopies = () =>
  fs.existsSync(BACKUPS) ? fs.readdirSync(BACKUPS).filter((f) => f.includes("before-restore")) : [];

describe("restoring a .db file", () => {
  it("refuses a file that isn't a database, and changes nothing", async () => {
    const before = fs.readFileSync(LIVE);
    const r = await upload(Buffer.from("Date,Description,Amount\n2026-11-01,COFFEE,-4.50\n"), "statement.csv");
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/isn't an Ikid database.*nothing was changed/);
    expect(fs.readFileSync(LIVE).equals(before)).toBe(true);
    expect(safetyCopies()).toEqual([]);
    expect(await accountNames()).toEqual(["My real checking"]);
  });

  it("refuses a damaged database", async () => {
    const good = path.join(FIXTURES, "damaged-source.db");
    await dbWithAccount(good, "Restored");
    const bytes = fs.readFileSync(good);
    const damaged = Buffer.concat([bytes.subarray(0, 100), Buffer.alloc(bytes.length - 100, 0xab)]);
    const r = await upload(damaged);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/damaged|can't be read/);
    expect(await accountNames()).toEqual(["My real checking"]);
  });

  it("refuses some other program's SQLite database", async () => {
    const other = path.join(FIXTURES, "other.db");
    const db = new PrismaClient({ datasources: { db: { url: `file:${other}` } } });
    await db.$executeRawUnsafe("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
    await db.$disconnect();
    const r = await upload(fs.readFileSync(other));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/isn't an Ikid database/);
    expect(await accountNames()).toEqual(["My real checking"]);
  });

  it("restores a real backup, and the app reads it straight away", async () => {
    const good = path.join(FIXTURES, "good.db");
    await dbWithAccount(good, "From the backup");
    const r = await upload(fs.readFileSync(good));
    expect(r.status).toBe(200);
    expect(r.body.safetyCopy).toMatch(/^ikid-before-restore-.*\.db$/);
    expect(r.body.note).toContain(r.body.safetyCopy);
    expect(await accountNames()).toEqual(["From the backup"]);
  }, slow(60_000));

  it("keeps a separate safety copy for every attempt, so nothing is ever overwritten", async () => {
    const a = path.join(FIXTURES, "a.db");
    const b = path.join(FIXTURES, "b.db");
    await dbWithAccount(a, "Backup A");
    await dbWithAccount(b, "Backup B");

    // A wrong file first: refused, so no copy is needed and none is made.
    expect((await upload(Buffer.from("not a database"))).status).toBe(400);
    const first = await upload(fs.readFileSync(a));
    const second = await upload(fs.readFileSync(b));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.safetyCopy).not.toBe(second.body.safetyCopy);
    expect(safetyCopies()).toHaveLength(2);

    // The data from before the first restore is still there, untouched.
    const original = new PrismaClient({
      datasources: { db: { url: `file:${path.join(BACKUPS, first.body.safetyCopy)}` } },
    });
    expect((await original.account.findMany()).map((x) => x.name)).toEqual(["My real checking"]);
    await original.$disconnect();
  }, slow(60_000));

  it("lists the safety copy with the other backups, and it can be restored", async () => {
    const good = path.join(FIXTURES, "undo.db");
    await dbWithAccount(good, "Wrong backup");
    const { body } = await upload(fs.readFileSync(good));

    const list = await (await fetch(`${base}/api/settings/backups`)).json();
    expect(list.map((x: { file: string }) => x.file)).toContain(body.safetyCopy);

    const undo = await fetch(`${base}/api/settings/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: body.safetyCopy }),
    });
    expect(undo.status).toBe(200);
    expect(await accountNames()).toEqual(["My real checking"]);
  }, slow(60_000));

  it("restores only files from the backups folder", async () => {
    for (const file of ["../ikid.db", "nope.db", "profiles.json"]) {
      const r = await fetch(`${base}/api/settings/restore`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file }),
      });
      expect(r.status, file).toBe(404);
    }
    expect(await accountNames()).toEqual(["My real checking"]);
  });
});
