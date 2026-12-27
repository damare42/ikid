import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { ApiError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { DB_DIR, getActiveDbPath, currentProfile, closeProfileClient } from "../lib/prisma.js";

const BACKUP_DIR = path.join(DB_DIR, "backups");

/** Path of the active profile's database file. */
export function dbPath(): string {
  return getActiveDbPath();
}

export function createBackup(): { file: string; size: number } {
  const src = dbPath();
  if (!fs.existsSync(src)) throw new ApiError(404, "Database file not found");
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(BACKUP_DIR, `${currentProfile()}-${stamp}.db`);
  fs.copyFileSync(src, file);
  logger.info("Backup created", { file });
  return { file: path.basename(file), size: fs.statSync(file).size };
}

export function listBackups(): { file: string; size: number; createdAt: string }[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith(".db"))
    .map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { file: f, size: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Every SQLite database file starts with these 16 bytes. */
const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "latin1");

/** Tables any Ikid database has, whatever its version. */
const REQUIRED_TABLES = ["Account", "Category", "Transaction"];

const NOT_A_DATABASE =
  "That file isn't an Ikid database (.db), so nothing was changed. " +
  "To restore a backup file (.json), use \"Restore from a backup file\" instead.";

/**
 * Throws a 400 unless `file` is an intact Ikid database: a SQLite file that
 * passes SQLite's own integrity check and has Ikid's tables. Reads only.
 */
export async function checkDatabaseFile(file: string): Promise<void> {
  const head = Buffer.alloc(SQLITE_HEADER.length);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, head, 0, head.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (!head.equals(SQLITE_HEADER)) throw new ApiError(400, NOT_A_DATABASE);

  const db = new PrismaClient({ datasources: { db: { url: `file:${file}` } } });
  let problem: string | null = null;
  try {
    const check = await db.$queryRawUnsafe<{ integrity_check: string }[]>("PRAGMA integrity_check");
    if (check[0]?.integrity_check !== "ok") {
      problem = "That database file is damaged, so nothing was changed. Try an older backup.";
    } else {
      const rows = await db.$queryRawUnsafe<{ name: string }[]>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      );
      const tables = new Set(rows.map((r) => r.name));
      if (!REQUIRED_TABLES.every((t) => tables.has(t))) problem = NOT_A_DATABASE;
    }
  } catch {
    problem = "That database file can't be read, so nothing was changed. Try an older backup.";
  } finally {
    await db.$disconnect().catch(() => {});
  }
  if (problem) throw new ApiError(400, problem);
}

/**
 * `file` resolved, if it lies inside `dir`; otherwise a 404. Everything a
 * restore reads or writes goes through this, so no name that arrives with a
 * request (a backup name, a profile) can point it anywhere else.
 */
function inside(dir: string, file: string): string {
  const root = path.resolve(dir);
  const resolved = path.resolve(root, file);
  if (!resolved.startsWith(root + path.sep)) throw new ApiError(404, "Backup not found");
  return resolved;
}

/** A new, never-reused path in the backups folder for a copy made right now. */
function freshBackupPath(label: string): string {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
  const base = `${currentProfile()}-${label}-${stamp}`;
  let file = inside(BACKUP_DIR, `${base}.db`);
  for (let n = 2; fs.existsSync(file); n++) file = inside(BACKUP_DIR, `${base}-${n}.db`);
  return file;
}

/**
 * Replace the active profile's database with the one at `src`, safely:
 *
 *  1. `src` must pass checkDatabaseFile, or nothing changes.
 *  2. The current database is copied into the backups folder under a new name
 *     ("<profile>-before-restore-<time>.db"). Every attempt makes its own, so
 *     a second try can't overwrite the copy the first one made, and it is
 *     listed with the other backups, where it can be restored like any other.
 *  3. The profile's database client is closed, so it can't write stale pages
 *     into the restored file, and the next request opens the new one.
 *
 * Returns the name of the safety copy.
 */
export async function restoreDatabaseFrom(src: string): Promise<{ safetyCopy: string | null }> {
  await checkDatabaseFile(src);
  const target = inside(DB_DIR, dbPath());
  let safetyCopy: string | null = null;
  if (fs.existsSync(target)) {
    const copy = freshBackupPath("before-restore");
    fs.copyFileSync(target, copy, fs.constants.COPYFILE_EXCL);
    safetyCopy = path.basename(copy);
  }
  await closeProfileClient(currentProfile());
  fs.copyFileSync(src, target);
  logger.warn("Database restored", { safetyCopy });
  return { safetyCopy };
}

/** Restore one of the files in the backups folder. */
export async function restoreBackup(file: string): Promise<{ safetyCopy: string | null }> {
  // Found by name in the folder's own listing: the request only picks one.
  const name = fs.existsSync(BACKUP_DIR)
    ? fs.readdirSync(BACKUP_DIR).find((f) => f === file && f.endsWith(".db"))
    : undefined;
  if (!name) throw new ApiError(404, `Backup ${path.basename(file)} not found`);
  return restoreDatabaseFrom(inside(BACKUP_DIR, name));
}

/** Restore from uploaded bytes: written to a temporary file, checked there first. */
export async function restoreUploadedDatabase(bytes: Buffer): Promise<{ safetyCopy: string | null }> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const tmp = inside(BACKUP_DIR, `.upload-${process.pid}-${Date.now()}.tmp`);
  fs.writeFileSync(tmp, bytes);
  try {
    return await restoreDatabaseFrom(tmp);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** What to tell the person after a restore. */
export function restoredNote(safetyCopy: string | null): string {
  return "Restored. Restart Ikid to load the restored data." +
    (safetyCopy ? ` Your data from before is kept as the backup ${safetyCopy}.` : "");
}
