import { Router } from "express";
import { z } from "zod";
import {
  requireAuth,
  requireOwner,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import { validateBody, validateUuidParam } from "../../middleware/validate.js";
import { AppError, ERROR_CODES } from "../../utils/errors.js";
import { sendSuccess } from "../../utils/response.js";
import { findUserById, updateUserRole } from "../../repositories/authRepository.js";
import { extractRequestAuditMeta, writeAuditLog } from "../../repositories/auditRepository.js";

const router = Router();
router.use(requireAuth);

const updateRoleSchema = z.object({
  role: z.enum(["OWNER", "ADMIN", "TEAM_MANAGEMENT", "PARTICIPANT"]),
});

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
