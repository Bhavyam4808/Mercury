import { Router } from "express";
import { z } from "zod";
import {
  requireAdmin,
  requireAuth,
  requireOwner,
  requireSelfOrAdmin,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import { validateBody, validateQuery, validateUuidParam } from "../../middleware/validate.js";
import { paginationQuerySchema, parsePagination } from "../../utils/pagination.js";
import { AppError, ERROR_CODES } from "../../utils/errors.js";
import { sendSuccess } from "../../utils/response.js";
import { findUserById, updateUserRole } from "../../repositories/authRepository.js";
import { extractRequestAuditMeta, writeAuditLog } from "../../repositories/auditRepository.js";
import {
  listUsersPaginated,
  updateUserProfileByAdmin,
} from "../../services/admin-data.service.js";

const router = Router();
router.use(requireAuth);

const listUsersQuerySchema = paginationQuerySchema.extend({
  role: z.enum(["OWNER", "ADMIN", "TEAM_MANAGEMENT", "PARTICIPANT"]).optional(),
  isActive: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  search: z.string().max(100).optional(),
});

const patchUserSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  isActive: z.boolean().optional(),
});

const updateRoleSchema = z.object({
  role: z.enum(["OWNER", "ADMIN", "TEAM_MANAGEMENT", "PARTICIPANT"]),
});

router.get("/", requireAdmin, validateQuery(listUsersQuerySchema), async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const q = req.query as unknown as z.infer<typeof listUsersQuerySchema>;
    const result = await listUsersPaginated({
      limit,
      offset,
      role: q.role,
      isActive: q.isActive,
      search: q.search,
    });
    sendSuccess(res, { items: result.items, total: result.total, page, limit });
  } catch (err) {
    next(err);
  }
});

router.get(
  "/:userId",
  validateUuidParam("userId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const userId = String(req.params.userId);
      if (req.user!.role !== "OWNER") {
        requireSelfOrAdmin(userId, req.user!);
      }
      const user = await findUserById(userId);
      if (!user) throw new AppError("User not found", 404, ERROR_CODES.NOT_FOUND);
      sendSuccess(res, { user });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  "/:userId",
  requireAdmin,
  validateUuidParam("userId"),
  validateBody(patchUserSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof patchUserSchema>;
      const meta = extractRequestAuditMeta(req);
      const user = await updateUserProfileByAdmin(
        String(req.params.userId),
        body,
        req.user!.id,
        { actorRole: req.user!.role, ...meta }
      );
      sendSuccess(res, { user });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  "/:userId/role",
  requireOwner,
  validateUuidParam("userId"),
  validateBody(updateRoleSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const userId = String(req.params.userId);
      const { role } = req.body as z.infer<typeof updateRoleSchema>;

      const existing = await findUserById(userId);
      if (!existing) {
        throw new AppError("User not found", 404, ERROR_CODES.NOT_FOUND);
      }

      const updated = await updateUserRole(userId, role);
      const meta = extractRequestAuditMeta(req);
      await writeAuditLog({
        action: "USER_ROLE_CHANGED",
        actorId: req.user!.id,
        actorRole: req.user!.role,
        entityType: "User",
        entityId: userId,
        previousValue: { role: existing.role },
        newValue: { role },
        ...meta,
      });

      sendSuccess(res, { user: updated });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
