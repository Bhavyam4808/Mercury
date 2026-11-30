import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { query, withTransaction } from "../config/db.js";
import { getEventSettings, recordAudit } from "../services/settingsService.js";
import {
  clearAuthCookie,
  requireAuth,
  setAuthCookie,
  signAuthToken,
  type AuthenticatedRequest,
  type UserRole,
} from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { AppError } from "../middleware/error.js";
import { authRateLimiter } from "../middleware/rate-limit.js";

const router = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
  codeforcesHandle: z.string().trim().max(60).optional().default(""),
  codechefHandle: z.string().trim().max(60).optional().default(""),
  leetcodeHandle: z.string().trim().max(60).optional().default(""),
  githubUsername: z.string().trim().max(60).optional().default(""),
});

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

router.post("/register", authRateLimiter, validateBody(registerSchema), async (req, res, next) => {
  try {
    const settings = await getEventSettings();
    if (settings.eventStatus !== "REGISTRATION" && settings.eventStatus !== "PROFILE_VERIFICATION") {
      throw new AppError("Participant registration is closed for the current event phase", 403);
    }

    const { name, email, password, codeforcesHandle, codechefHandle, leetcodeHandle, githubUsername } =
      req.body as z.infer<typeof registerSchema>;

    const existing = await query("SELECT id FROM users WHERE email = $1", [email]);
    if (existing.rows.length > 0) throw new AppError("Email is already registered", 409);

    const passwordHash = await bcrypt.hash(password, 10);

    const created = await withTransaction(async (tx) => {
      const userRes = await tx.query<{ id: string; name: string; email: string; role: UserRole }>(
        `INSERT INTO users (name, email, password_hash, role, is_active)
         VALUES ($1, $2, $3, 'PARTICIPANT', TRUE)
         RETURNING id, name, email, role`,
        [name, email, passwordHash]
      );
      const user = userRes.rows[0];

      const countRes = await tx.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM participant_profiles"
      );
      const count = Number(countRes.rows[0]?.count ?? 0);
      const participantId = `KZ-${String(count + 1).padStart(3, "0")}`;

      const profRes = await tx.query(
        `INSERT INTO participant_profiles (
           user_id, participant_id, display_name, codeforces_handle, codechef_handle, leetcode_handle, github_username
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [user.id, participantId, name, codeforcesHandle, codechefHandle, leetcodeHandle, githubUsername]
      );

      return { user, profile: profRes.rows[0], participantId };
    });

    await recordAudit("PARTICIPANT_REGISTERED", created.user.id, "ParticipantProfile", String(created.profile.id), {
      participantId: created.participantId,
    });

    const token = signAuthToken(created.user);
    setAuthCookie(res, token);

    res.status(201).json({
      user: created.user,
      profile: created.profile,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/login", authRateLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const { rows } = await query<{
      id: string;
      name: string;
      email: string;
      password_hash: string;
      role: UserRole;
      owner_number: number | null;
      is_active: boolean;
    }>("SELECT id, name, email, password_hash, role, owner_number, is_active FROM users WHERE email = $1", [
      email,
    ]);

    const user = rows[0];
    if (!user || !user.is_active) {
      throw new AppError("Invalid email or password", 401);
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      throw new AppError("Invalid email or password", 401);
    }

    const token = signAuthToken({ id: user.id, role: user.role });
    setAuthCookie(res, token);

    await recordAudit("USER_LOGIN", user.id, "User", user.id, { role: user.role });

    res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        ownerNumber: user.owner_number,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get("/me", requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  let profile = null;
  if (user.role === "PARTICIPANT") {
    const { rows } = await query(
      "SELECT * FROM participant_profiles WHERE user_id = $1",
      [user.id]
    );
    profile = rows[0] ?? null;
  }
  res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      ownerNumber: user.owner_number,
    },
    profile,
  });
});

export default router;
