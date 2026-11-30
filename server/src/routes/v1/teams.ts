import { Router } from "express";
import { requireAuth, requireTeamMembership } from "../../middleware/auth.js";
import { validateQuery, validateUuidParam } from "../../middleware/validate.js";
import { paginationQuerySchema, parsePagination } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/response.js";
import { getTeamTransactionsPaginated, getTeamWalletSummary } from "../../services/wallet.service.js";

const router = Router();
router.use(requireAuth);

router.get(
  "/:teamId/wallet",
  validateUuidParam("teamId"),
  requireTeamMembership({ paramName: "teamId", allowPrivileged: true }),
  async (req, res, next) => {
    try {
      const wallet = await getTeamWalletSummary(String(req.params.teamId));
      sendSuccess(res, { wallet });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:teamId/transactions",
  validateUuidParam("teamId"),
  requireTeamMembership({ paramName: "teamId", allowPrivileged: true }),
  validateQuery(paginationQuerySchema),
  async (req, res, next) => {
    try {
      const { page, limit, offset } = parsePagination(req.query);
      const result = await getTeamTransactionsPaginated(String(req.params.teamId), limit, offset);
      sendSuccess(res, {
        items: result.items,
        total: result.total,
        page,
        limit,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
