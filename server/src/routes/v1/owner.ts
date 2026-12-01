import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireOwner } from "../../middleware/auth.js";
import { validateQuery } from "../../middleware/validate.js";
import { paginationQuerySchema, parsePagination } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/response.js";
import {
  getOwnerDashboardData,
  listOwnerAuctionActivityPaginated,
  listOwnerTransactionsPaginated,
} from "../../repositories/workspaceRepository.js";

const router = Router();
router.use(requireAuth, requireOwner);

const ownerTxQuerySchema = paginationQuerySchema.extend({
  teamId: z.string().uuid().optional(),
  type: z
    .enum([
      "INITIAL_ALLOCATION",
      "BID_DEDUCTION",
      "REFUND",
      "ADMIN_ADJUSTMENT",
      "AUCTION_SETTLEMENT",
    ])
    .optional(),
});

router.get("/dashboard", async (_req, res, next) => {
  try {
    const data = await getOwnerDashboardData();
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
});

router.get(
  "/auction-activity",
  validateQuery(paginationQuerySchema),
  async (req, res, next) => {
    try {
      const { page, limit, offset } = parsePagination(req.query);
      const result = await listOwnerAuctionActivityPaginated(limit, offset);
      sendSuccess(res, { items: result.items, total: result.total, page, limit });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/transactions",
  validateQuery(ownerTxQuerySchema),
  async (req, res, next) => {
    try {
      const { page, limit, offset } = parsePagination(req.query);
      const { teamId, type } = req.query as unknown as z.infer<typeof ownerTxQuerySchema>;
      const result = await listOwnerTransactionsPaginated({
        limit,
        offset,
        teamId,
        type,
      });
      sendSuccess(res, { items: result.items, total: result.total, page, limit });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
