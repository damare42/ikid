import { Router } from "express";
import { z } from "zod";
import { asyncHandler, parse, ApiError } from "../lib/errors.js";
import { toTransactionDTO } from "../lib/dto.js";
import { transactionRepo, merchantRepo, tagRepo, ruleRepo } from "../repositories/index.js";
import { prisma } from "../lib/prisma.js";
import type { TransactionQuery } from "../../../shared/types.js";

export const transactionsRouter = Router();

const querySchema = z.object({
  search: z.string().optional(),
  categoryId: z.coerce.number().optional(),
  merchantId: z.coerce.number().optional(),
  accountId: z.coerce.number().optional(),
  // NOT z.coerce.boolean(): that is truthiness of a string, so "false" arrives
  // as `true` and the filter does the opposite of what the URL says. Query
  // params are always strings, so match on the literal.
  unassigned: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  cleared: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  minAmount: z.coerce.number().optional(),
  maxAmount: z.coerce.number().optional(),
  sortBy: z.enum(["date", "amount", "description"]).optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

transactionsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const q = parse(querySchema, req.query) as TransactionQuery;
    const result = await transactionRepo.list(q);
    res.json({ ...result, items: result.items.map(toTransactionDTO) });
  }),
);

/** Manually add a transaction (income, cash expense, adjustment…). */
const createSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().min(1),
  amount: z.number().refine((n) => n !== 0, "Amount cannot be zero"),
  categoryId: z.number().nullable().optional(),
  accountId: z.number().nullable().optional(),
  merchant: z.string().optional(),
  notes: z.string().nullable().optional(),
  isTransfer: z.boolean().optional(),
});

transactionsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = parse(createSchema, req.body);
    const { transactionHash } = await import("../services/dedupe.js");
    const { categorize, extractMerchant } = await import("../services/categorization.js");

    // Auto-categorize when no category was chosen.
    let categoryId = body.categoryId ?? null;
    if (categoryId == null) {
      const rules = await ruleRepo.all();
      categoryId = categorize(body.description, rules)?.categoryId ?? null;
    }
    const merchantName = body.merchant?.trim() || extractMerchant(body.description);
    const merchant = await merchantRepo.upsertByName(merchantName);

    let isTransfer = body.isTransfer ?? false;
    if (!body.isTransfer && categoryId != null) {
      const cat = await prisma.category.findUnique({ where: { id: categoryId } });
      if (cat?.type === "transfer") isTransfer = true;
    }

    let hash = transactionHash({
      date: body.date, amount: body.amount, description: body.description,
      merchant: merchantName, accountId: body.accountId ?? null,
    });
    // Manual entries shouldn't be blocked by dedupe — salt on collision.
    if ((await transactionRepo.findByHashes([hash])).length > 0) {
      hash = `${hash}:manual-${Date.now()}`;
    }

    const created = await prisma.transaction.create({
      data: {
        date: new Date(body.date),
        description: body.description,
        amount: body.amount,
        type: body.amount >= 0 ? "credit" : "debit",
        notes: body.notes ?? null,
        hash,
        isTransfer,
        categoryId,
        merchantId: merchant.id,
        accountId: body.accountId ?? null,
      },
      include: { category: true, merchant: true, account: true, tags: true },
    });
    res.json(toTransactionDTO(created));
  }),
);

/**
 * Bulk edits — either an explicit list of ids, or everything matching a filter
 * (e.g. all Unassigned, or every row of a search). Null clears the field.
 *
 * Two routes share this shape because the selection semantics are the same and
 * getting "select all 1,400 matching" right once is enough.
 */
const bulkTargetSchema = {
  ids: z.array(z.number()).optional(),
  filter: z
    .object({
      search: z.string().optional(),
      categoryId: z.number().optional(),
      merchantId: z.number().optional(),
      accountId: z.number().optional(),
      unassigned: z.boolean().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      minAmount: z.number().optional(),
      maxAmount: z.number().optional(),
    })
    .optional(),
};

const assignSchema = z.object({ accountId: z.number().nullable(), ...bulkTargetSchema });
const categorizeSchema = z.object({ categoryId: z.number().nullable(), ...bulkTargetSchema });

/**
 * Which rows a bulk edit touches.
 *
 * An explicit id list wins when it is non-empty. An empty list is not "no
 * filter, fall through to everything" — it is a selection of nothing, and
 * falling through would rewrite the user's entire ledger from a stray click.
 */
function bulkWhere(body: { ids?: number[]; filter?: Parameters<typeof transactionRepo.buildWhere>[0] }) {
  if (body.ids) {
    if (body.ids.length === 0) throw new ApiError(400, "No transactions selected.");
    return { id: { in: body.ids } };
  }
  if (body.filter) return transactionRepo.buildWhere(body.filter);
  throw new ApiError(400, "Provide transaction ids or a filter.");
}

transactionsRouter.post(
  "/assign-account",
  asyncHandler(async (req, res) => {
    const body = parse(assignSchema, req.body);
    if (body.accountId != null) {
      const account = await prisma.account.findUnique({ where: { id: body.accountId } });
      if (!account) throw new ApiError(404, "Account not found");
    }
    const result = await prisma.transaction.updateMany({
      where: bulkWhere(body),
      data: { accountId: body.accountId },
    });
    res.json({ updated: result.count });
  }),
);

/**
 * Bulk-categorize. categoryId null clears the category.
 *
 * Two deliberate differences from editing one transaction:
 *
 * **No rule learning.** A single edit remembers merchant → category and applies
 * it to future imports, which is right when you have looked at the one row in
 * front of you. Doing it from a bulk selection writes a rule for every distinct
 * merchant in that selection, so one careless drag teaches the importer a dozen
 * wrong associations that then apply silently, forever, to data that doesn't
 * exist yet. The blast radius is far larger than the action looks, and the
 * damage is close to invisible. Edit one row when you want the rule.
 *
 * **isTransfer still follows the category type.** This one *is* copied, because
 * not copying it is a correctness bug rather than a policy choice: transfer-type
 * categories (Transfers, Savings) are excluded from income and spending, and a
 * transaction sitting in Transfers while still counted as spending is
 * double-counted in every total on the dashboard.
 *
 * Note the asymmetry, which matches what a single edit does: moving rows *into*
 * a transfer category sets the flag, but moving them into an ordinary category
 * does not clear it. The flag is also set by hand and by transfer detection, so
 * clearing it here would silently undo those — and a bulk recategorize is not
 * evidence that a transaction stopped being a transfer.
 */
transactionsRouter.post(
  "/assign-category",
  asyncHandler(async (req, res) => {
    const body = parse(categorizeSchema, req.body);
    let category = null;
    if (body.categoryId != null) {
      category = await prisma.category.findUnique({ where: { id: body.categoryId } });
      if (!category) throw new ApiError(404, "Category not found");
    }
    const where = bulkWhere(body);
    const result = await prisma.transaction.updateMany({
      where,
      data: { categoryId: body.categoryId },
    });

    // Set the transfer flag where the new category is a transfer type and the
    // row isn't flagged yet. Never the reverse — see the note above.
    let flagged = 0;
    if (category?.type === "transfer") {
      const sync = await prisma.transaction.updateMany({
        where: { AND: [where, { isTransfer: false }] },
        data: { isTransfer: true },
      });
      flagged = sync.count;
    }
    res.json({ updated: result.count, flagged });
  }),
);

const updateSchema = z.object({
  categoryId: z.number().nullable().optional(),
  accountId: z.number().nullable().optional(),
  merchant: z.string().optional(),
  notes: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  isTransfer: z.boolean().optional(),
  /**
   * Rule learning. Defaults to true: whenever a category is set, a learned
   * rule (merchant -> category) is saved and applied to other uncategorized
   * transactions from the same merchant. Pass false to opt out.
   */
  learn: z.boolean().optional(),
});

transactionsRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const body = parse(updateSchema, req.body);
    const existing = await transactionRepo.findById(id);
    if (!existing) throw new ApiError(404, "Transaction not found");

    const data: any = {};
    if (body.categoryId !== undefined)
      data.category = body.categoryId ? { connect: { id: body.categoryId } } : { disconnect: true };
    if (body.accountId !== undefined)
      data.account = body.accountId ? { connect: { id: body.accountId } } : { disconnect: true };
    if (body.notes !== undefined) data.notes = body.notes;
    if (body.isTransfer !== undefined) data.isTransfer = body.isTransfer;
    // Assigning a transfer-type category (Transfers, Savings) implies transfer,
    // so it's excluded from income/spending unless explicitly overridden.
    if (body.categoryId && body.isTransfer === undefined) {
      const cat = await prisma.category.findUnique({ where: { id: body.categoryId } });
      if (cat?.type === "transfer") data.isTransfer = true;
    }
    if (body.merchant !== undefined && body.merchant.trim()) {
      const m = await merchantRepo.upsertByName(body.merchant.trim());
      data.merchant = { connect: { id: m.id } };
    }
    if (body.tags !== undefined) {
      const tagRecords = await Promise.all(body.tags.map((t) => tagRepo.upsertByName(t.trim())));
      data.tags = { set: tagRecords.map((t) => ({ id: t.id })) };
    }

    const updated = await transactionRepo.update(id, data);

    // Category learning (on by default): remember merchant -> category for
    // future imports, and retroactively fix other uncategorized transactions
    // from the same merchant.
    const shouldLearn = body.learn !== false;
    let relabeled = 0;
    if (shouldLearn && body.categoryId && updated.merchant) {
      await ruleRepo.create({
        keyword: updated.merchant.name.toUpperCase(),
        categoryId: body.categoryId,
        priority: 5,
        source: "learned",
      });
      const unknown = await prisma.category.findUnique({ where: { name: "Unknown" } });
      const result = await prisma.transaction.updateMany({
        where: {
          merchantId: updated.merchant.id,
          id: { not: updated.id },
          OR: [{ categoryId: null }, ...(unknown ? [{ categoryId: unknown.id }] : [])],
        },
        data: { categoryId: body.categoryId },
      });
      relabeled = result.count;
    }
    res.json({ ...toTransactionDTO(updated), relabeled });
  }),
);

transactionsRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    await transactionRepo.delete(Number(req.params.id));
    res.json({ ok: true });
  }),
);

/** Re-scan existing transactions and flag transfers (card payments, savings
 *  moves) using the current keyword list + transfer-type categories. */
transactionsRouter.post(
  "/detect-transfers",
  asyncHandler(async (_req, res) => {
    const { isTransferDescription } = await import("../services/categorization.js");
    const { TRANSFER_KEYWORDS } = await import("../services/defaults.js");
    const txns = await prisma.transaction.findMany({
      where: { isTransfer: false },
      select: { id: true, description: true, category: { select: { type: true } } },
    });
    const ids = txns
      .filter(
        (t) =>
          isTransferDescription(t.description, TRANSFER_KEYWORDS) ||
          t.category?.type === "transfer",
      )
      .map((t) => t.id);
    if (ids.length > 0) {
      await prisma.transaction.updateMany({ where: { id: { in: ids } }, data: { isTransfer: true } });
    }
    res.json({ scanned: txns.length, flagged: ids.length });
  }),
);

/** Re-apply all rules to existing transactions (optionally only Unknown ones). */
transactionsRouter.post(
  "/recategorize",
  asyncHandler(async (req, res) => {
    const onlyUnknown = req.body?.onlyUnknown !== false;
    const { categorize } = await import("../services/categorization.js");
    const rules = await ruleRepo.all();
    const unknown = await prisma.category.findUnique({ where: { name: "Unknown" } });
    const where = onlyUnknown && unknown ? { categoryId: unknown.id } : {};
    const txns = await prisma.transaction.findMany({ where, select: { id: true, description: true } });
    let updated = 0;
    for (const t of txns) {
      const match = categorize(t.description, rules);
      if (match) {
        await prisma.transaction.update({ where: { id: t.id }, data: { categoryId: match.categoryId } });
        updated++;
      }
    }
    res.json({ scanned: txns.length, updated });
  }),
);
