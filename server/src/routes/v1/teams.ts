import { Router } from "express";
import { z } from "zod";
import {
  requireAdmin,
  requireAuth,
  requireTeamMembership,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import { validateBody, validateQuery, validateUuidParam } from "../../middleware/validate.js";
import { paginationQuerySchema, parsePagination } from "../../utils/pagination.js";
import { sendSuccess } from "../../utils/response.js";
import { getTeamTransactionsPaginated, getTeamWalletSummary } from "../../services/wallet.service.js";
import { extractRequestAuditMeta } from "../../repositories/auditRepository.js";
import {
  addTeamMember,
  createTeamAccount,
  getTeamDetailsById,
  listTeamMembers,
  listTeamsForActor,
  removeTeamMember,
  updateTeamAccount,
} from "../../services/admin-data.service.js";

const router = Router();
router.use(requireAuth);

const createTeamSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128).optional(),
  ownerNumber: z.number().int().min(1).max(10).optional(),
  initialBalance: z.number().int().min(0).optional(),
});

const patchTeamSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  isActive: z.boolean().optional(),
});

const addMemberSchema = z.object({
  userId: z.string().uuid(),
  membershipRole: z.enum(["MANAGER", "CAPTAIN", "ANALYST"]).default("MANAGER"),
});

router.post(
  "/",
  requireAdmin,
  validateBody(createTeamSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof createTeamSchema>;
      const meta = extractRequestAuditMeta(req);
      const created = await createTeamAccount(body, req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, created, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/",
  validateQuery(paginationQuerySchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { page, limit, offset } = parsePagination(req.query);
      const result = await listTeamsForActor({
        actorRole: req.user!.role,
        actorTeamId: req.teamMembership?.teamId ?? null,
        limit,
        offset,
      });
      sendSuccess(res, { items: result.items, total: result.total, page, limit });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:teamId",
  validateUuidParam("teamId"),
  requireTeamMembership({ paramName: "teamId", allowPrivileged: true }),
  async (req, res, next) => {
    try {
      const team = await getTeamDetailsById(String(req.params.teamId));
      sendSuccess(res, { team });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  "/:teamId",
  requireAdmin,
  validateUuidParam("teamId"),
  validateBody(patchTeamSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof patchTeamSchema>;
      const meta = extractRequestAuditMeta(req);
      const team = await updateTeamAccount(String(req.params.teamId), body, req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { team });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:teamId/members",
  validateUuidParam("teamId"),
  requireTeamMembership({ paramName: "teamId", allowPrivileged: true }),
  async (req, res, next) => {
    try {
      const members = await listTeamMembers(String(req.params.teamId));
      sendSuccess(res, { items: members });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:teamId/members",
  requireAdmin,
  validateUuidParam("teamId"),
  validateBody(addMemberSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof addMemberSchema>;
      const meta = extractRequestAuditMeta(req);
      const member = await addTeamMember(String(req.params.teamId), body, req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { member }, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  "/:teamId/members/:userId",
  requireAdmin,
  validateUuidParam("teamId"),
  validateUuidParam("userId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const meta = extractRequestAuditMeta(req);
      await removeTeamMember(
        String(req.params.teamId),
        String(req.params.userId),
        req.user!.id,
        { actorRole: req.user!.role, ...meta }
      );
      sendSuccess(res, { removed: true });
    } catch (err) {
      next(err);
    }
  }
);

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
