import { Router } from "express";
import { z } from "zod";
import { asyncHandler, parse, patchSchema } from "../lib/errors.js";
import {
  addSnapshot, assetHistory, createAsset, deleteAsset, history, summary, updateAsset,
} from "../services/netWorthService.js";

export const netWorthRouter = Router();

netWorthRouter.get("/summary", asyncHandler(async (_req, res) => res.json(await summary())));

netWorthRouter.get("/history", asyncHandler(async (req, res) => {
  res.json(await history(Number(req.query.months) || 24));
}));

const KINDS = ["cash", "investment", "property", "vehicle", "other", "mortgage", "loan", "credit"] as const;

const assetSchema = z.object({
  name: z.string().min(1).max(80),
  kind: z.enum(KINDS),
  value: z.number().min(0),
  icon: z.string().max(8).optional(),
  units: z.number().positive().nullable().optional(),
  unitPrice: z.number().min(0).nullable().optional(),
  accountType: z.enum(["401k", "rollover-ira", "roth", "hsa", "rsu", "brokerage"]).nullable().optional(),
  ratePct: z.number().min(0).max(50).nullable().optional(),
  monthlyPayment: z.number().min(0).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

netWorthRouter.post("/assets", asyncHandler(async (req, res) => {
  res.json(await createAsset(parse(assetSchema, req.body)));
}));

netWorthRouter.patch("/assets/:id", asyncHandler(async (req, res) => {
  const body = parse(patchSchema(assetSchema.omit({ value: true })), req.body);
  res.json(await updateAsset(Number(req.params.id), body));
}));

netWorthRouter.post("/assets/:id/snapshot", asyncHandler(async (req, res) => {
  const body = parse(
    z.object({ value: z.number().min(0), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
    req.body,
  );
  res.json(await addSnapshot(Number(req.params.id), body.value, body.date));
}));

netWorthRouter.get("/assets/:id/history", asyncHandler(async (req, res) => {
  res.json(await assetHistory(Number(req.params.id)));
}));

netWorthRouter.delete("/assets/:id", asyncHandler(async (req, res) => {
  await deleteAsset(Number(req.params.id));
  res.json({ ok: true });
}));

// --- quarterly investment tracking ---------------------------------------
//
// Balances alone cannot say how an account is doing: a rise of 8,400 might be
// 2,400 of growth on top of 6,000 you contributed. These routes record the
// three numbers that make the difference visible.

/** Every investment account with its quarters, for the Investments view. */
netWorthRouter.get("/investments", asyncHandler(async (_req, res) => {
  const { allAccountQuarters } = await import("../services/investmentService.js");
  res.json(await allAccountQuarters());
}));

netWorthRouter.get("/assets/:id/quarters", asyncHandler(async (req, res) => {
  const { accountQuarters } = await import("../services/investmentService.js");
  res.json(await accountQuarters(Number(req.params.id)));
}));

netWorthRouter.post("/assets/:id/quarters", asyncHandler(async (req, res) => {
  const body = parse(
    z.object({
      quarter: z.string().regex(/^\d{4}-Q[1-4]$/),
      // Optional because it is derived from the previous quarter's close
      // whenever one exists — see recordQuarter.
      beginning: z.number().nullable().optional(),
      contributed: z.number(),
      closing: z.number().min(0),
      // RSU accounts only; reported beside the balance, never inside it.
      unvested: z.number().min(0).nullable().optional(),
      notes: z.string().max(500).nullable().optional(),
    }),
    req.body,
  );
  const { recordQuarter } = await import("../services/investmentService.js");
  res.json(await recordQuarter(Number(req.params.id), body));
}));

/** Balances rolled into the retirement planner's buckets. */
netWorthRouter.get("/investments/retirement-prefill", asyncHandler(async (_req, res) => {
  const { retirementPrefill } = await import("../services/investmentService.js");
  res.json(await retirementPrefill());
}));
