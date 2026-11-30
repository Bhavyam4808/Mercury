import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import {
  authenticateUserByToken,
  clearAuthCookie,
  requireAuth,
  setAuthCookie,
  signAuthToken,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import { authRateLimiter } from "../../middleware/rate-limit.js";
import { validateBody } from "../../middleware/validate.js";
import { AppError, ERROR_CODES } from "../../utils/errors.js";
import { sendSuccess } from "../../utils/response.js";
import { findUserByEmail, getActiveTeamMembership } from "../../repositories/authRepository.js";
import { extractRequestAuditMeta, writeAuditLog } from "../../repositories/auditRepository.js";

const router = Router();

const sessionSchema = z.union([
  z.object({
    email: z.string().trim().email().toLowerCase(),
    password: z.string().min(1),
  }),
  z.object({
    access_token: z.string().min(10),
  }),
]);

router.post("/session", authRateLimiter, validateBody(sessionSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof sessionSchema>;
    const meta = extractRequestAuditMeta(req);

    if ("access_token" in body) {
      const { user, teamMembership } = await authenticateUserByToken(body.access_token, "bearer");
      const sessionToken = signAuthToken({ id: user.id, role: user.role });
      setAuthCookie(res, sessionToken);
      await writeAuditLog({
        action: "USER_SESSION_CREATED",
        actorId: user.id,
        actorRole: user.role,
        entityType: "User",
        entityId: user.id,
        details: { method: "token" },
        ...meta,
      });
      sendSuccess(res, {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          ownerNumber: user.owner_number,
        },
        teamMembership,
      });
      return;
    }

    const user = await findUserByEmail(body.email);
    if (!user || !user.is_active) {
      throw new AppError("Invalid email or password", 401, ERROR_CODES.UNAUTHORIZED);
    }

    const ok = await bcrypt.compare(body.password, user.password_hash);
    if (!ok) {
      throw new AppError("Invalid email or password", 401, ERROR_CODES.UNAUTHORIZED);
    }

    const token = signAuthToken({ id: user.id, role: user.role });
    setAuthCookie(res, token);
    const teamMembership = await getActiveTeamMembership(user);

    await writeAuditLog({
      action: "USER_SESSION_CREATED",
      actorId: user.id,
      actorRole: user.role,
      entityType: "User",
      entityId: user.id,
      details: { method: "password" },
      ...meta,
    });

    sendSuccess(res, {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        ownerNumber: user.owner_number,
      },
      teamMembership,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/me", requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  sendSuccess(res, {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      ownerNumber: user.owner_number,
    },
    teamMembership: req.teamMembership ?? null,
  });
});

router.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  sendSuccess(res, { loggedOut: true });
});

export default router;
