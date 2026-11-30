import { Router } from "express";
import {
  requireAuth,
  requireTeamManager,
  requireTeamMembership,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import { validateQuery } from "../../middleware/validate.js";
import { paginationQuerySchema, parsePagination } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/response.js";
import {
  getTeamPlayersPaginated,
  getTeamStatisticsData,
  getTeamTransactionsForWorkspace,
  getTeamWorkspaceData,
} from "../../repositories/workspaceRepository.js";

const router = Router();
// Team ID is ALWAYS derived from req.teamMembership.teamId, never from request params/query/body
router.use(requireAuth, requireTeamManager, requireTeamMembership());

router.get("/workspace", async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = await getTeamWorkspaceData(req.teamMembership!.teamId);
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
});

router.get(
  "/players",
  validateQuery(paginationQuerySchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { page, limit, offset } = parsePagination(req.query);
      const result = await getTeamPlayersPaginated(req.teamMembership!.teamId, limit, offset);
      sendSuccess(res, { items: result.items, total: result.total, page, limit });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/transactions",
  validateQuery(paginationQuerySchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { page, limit, offset } = parsePagination(req.query);
      const result = await getTeamTransactionsForWorkspace(
        req.teamMembership!.teamId,
        limit,
        offset
      );
      sendSuccess(res, { items: result.items, total: result.total, page, limit });
    } catch (err) {
      next(err);
    }
  }
);

router.get("/statistics", async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = await getTeamStatisticsData(req.teamMembership!.teamId);
    sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
});

export default router;
