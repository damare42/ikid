import type { NextFunction, Request, Response } from "express";
import { z, ZodError, type ZodTypeAny } from "zod";
import multer from "multer";
import { logger } from "./logger.js";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Wrap async route handlers so rejections reach the error middleware. */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

/** Validate and parse a payload with zod, converting failures to 400s. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  try {
    return schema.parse(data);
  } catch (e) {
    if (e instanceof ZodError) {
      // zod v4 renamed `.errors` to `.issues`. The old name is gone rather
      // than deprecated, so it read as undefined and every validation failure
      // threw a TypeError instead of the 400 it was meant to produce.
      const detail = e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new ApiError(400, `Validation failed — ${detail}`);
    }
    throw e;
  }
}

/**
 * The schema for a partial update (PATCH) built from a create schema: every
 * field optional, and no field's default applied.
 *
 * Use this, never `schema.partial()`, when the create schema has defaults.
 * Since zod 4, an optional field with a default fills the default in when the
 * key is missing, so `goalSchema.partial()` turned `{ name: "Trip" }` into
 * `{ name: "Trip", currentSaved: 0, monthlyContribution: 0, icon: "🎯" }`, and
 * renaming a goal wiped what had been saved towards it. A field left out of a
 * PATCH means "leave it alone", so the defaults have to go.
 */
export function patchSchema<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>) {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape as unknown as Record<string, z.ZodType>)) {
    const inner = field instanceof z.ZodDefault ? (field.unwrap() as z.ZodType) : field;
    shape[key] = inner.optional();
  }
  return z.object(shape) as unknown as z.ZodObject<{
    [K in keyof Shape]: z.ZodOptional<Shape[K] extends z.ZodDefault<infer T extends z.ZodType> ? T : Shape[K]>;
  }>;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  // A rejected upload is the user's file, not a server fault. These used to
  // fall through to the generic 500, so dropping a statement over the size
  // limit on the import dialog said "Internal server error".
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    res.status(tooBig ? 413 : 400).json({
      error: tooBig
        ? "That file is too large to upload."
        : err.code === "LIMIT_UNEXPECTED_FILE"
          ? `Unexpected upload field "${err.field ?? ""}" (expected: file).`
          : `Upload rejected: ${err.message}.`,
    });
    return;
  }
  const message = (err as Error)?.message ?? "";
  const code = (err as { code?: string })?.code;
  // Schema drift after an upgrade: missing table/column (P2021/P2022) or a
  // stale generated client (prisma.<newModel> is undefined → TypeError).
  if (
    code === "P2021" ||
    code === "P2022" ||
    (err instanceof TypeError && /reading '(findMany|findUnique|create|update|delete|aggregate|count)/.test(message))
  ) {
    logger.error("Database schema out of date", { message, code });
    res.status(503).json({
      error: "Database schema is out of date — stop and restart the app (npm run dev) to apply the update.",
    });
    return;
  }
  // Database client never generated (fresh clone, interrupted install, or a
  // node_modules wipe). Without this the user just sees "Internal server
  // error" and has no idea the fix is a one-liner.
  if (/did not initialize yet|@prisma\/client.*initialize/i.test(message)) {
    logger.error("Prisma client not generated", { message });
    res.status(503).json({
      error:
        "The database client hasn't been generated yet. Stop the server and run `npm run db:setup` (or just `npm run dev`, which does it for you).",
    });
    return;
  }

  // Engine binary missing or built for the wrong platform — common after
  // copying node_modules between machines or architectures.
  if (/query engine|engines do not seem to be compatible|file too short/i.test(message)) {
    logger.error("Prisma engine unusable", { message });
    res.status(503).json({
      error:
        "The database engine isn't usable on this machine. Reinstall dependencies: `rm -rf node_modules && npm install`, then `npm run db:setup`.",
    });
    return;
  }

  // Data directory missing or unwritable (bad IKID_DATA_DIR, unmounted volume).
  if (code === "ENOENT" || code === "EACCES" || /unable to open the database file/i.test(message)) {
    logger.error("Database file unreachable", { message, code });
    res.status(503).json({
      error:
        "Can't reach the database file. Check the data folder exists and is writable (IKID_DATA_DIR), then restart.",
    });
    return;
  }

  logger.error("Unhandled error", { message });
  res.status(500).json({ error: "Internal server error" });
}
