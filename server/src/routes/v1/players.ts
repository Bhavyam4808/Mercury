import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { query } from "../../config/db.js";
import { requireAdmin, requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { validateBody, validateQuery, validateUuidParam } from "../../middleware/validate.js";
import { paginationQuerySchema, parsePagination } from "../../utils/pagination.js";
import { AppError, ERROR_CODES } from "../../utils/errors.js";
import { sendSuccess } from "../../utils/response.js";
import { extractRequestAuditMeta } from "../../repositories/auditRepository.js";
import { getStoredParticipantWithStats } from "../../repositories/auctionRepository.js";
import { uploadAvatarBuffer } from "../../services/cloudinary.js";
import {
  createPlayerProfile,
  deletePlayerSafely,
  listPlayersPaginated,
  updatePlayerByAdmin,
} from "../../services/admin-data.service.js";
import { platformService, type PlatformName } from "../../services/platform-sync.service.js";

const router = Router();
router.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      cb(new AppError("Only image files are allowed", 400, ERROR_CODES.VALIDATION_ERROR));
      return;
    }
    cb(null, true);
  },
});

const createPlayerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128).optional(),
  bio: z.string().trim().max(500).optional(),
  codeforcesHandle: z.string().trim().max(60).optional(),
  codechefHandle: z.string().trim().max(60).optional(),
  leetcodeHandle: z.string().trim().max(60).optional(),
  githubUsername: z.string().trim().max(60).optional(),
  profileVerified: z.boolean().optional(),
});

const listPlayersQuerySchema = paginationQuerySchema.extend({
  search: z.string().max(100).optional(),
  status: z.enum(["AVAILABLE", "LIVE", "SOLD", "UNSOLD", "WITHDRAWN"]).optional(),
  eligible: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  platform: z.enum(["CODEFORCES", "CODECHEF", "LEETCODE", "GITHUB"]).optional(),
  minRating: z.coerce.number().int().min(0).optional(),
});

const patchPlayerSchema = z.object({
  displayName: z.string().trim().min(2).max(100).optional(),
  bio: z.string().trim().max(500).optional(),
  codeforcesHandle: z.string().trim().max(60).optional(),
  codechefHandle: z.string().trim().max(60).optional(),
  leetcodeHandle: z.string().trim().max(60).optional(),
  githubUsername: z.string().trim().max(60).optional(),
  profileVerified: z.boolean().optional(),
  auctionStatus: z.enum(["AVAILABLE", "WITHDRAWN", "UNSOLD"]).optional(),
});

router.post(
  "/",
  requireAdmin,
  validateBody(createPlayerSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof createPlayerSchema>;
      const meta = extractRequestAuditMeta(req);
      const player = await createPlayerProfile(body, req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { player }, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.get("/", validateQuery(listPlayersQuerySchema), async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const q = req.query as unknown as z.infer<typeof listPlayersQuerySchema>;
    const result = await listPlayersPaginated({
      limit,
      offset,
      search: q.search,
      status: q.status,
      eligible: q.eligible,
      platform: q.platform,
      minRating: q.minRating,
    });
    sendSuccess(res, { items: result.items, total: result.total, page, limit });
  } catch (err) {
    next(err);
  }
});

router.get("/:playerId", validateUuidParam("playerId"), async (req, res, next) => {
  try {
    const player = await getStoredParticipantWithStats(String(req.params.playerId));
    if (!player) throw new AppError("Player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);
    sendSuccess(res, { player });
  } catch (err) {
    next(err);
  }
});

router.patch(
  "/:playerId",
  requireAdmin,
  validateUuidParam("playerId"),
  validateBody(patchPlayerSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof patchPlayerSchema>;
      const meta = extractRequestAuditMeta(req);
      const player = await updatePlayerByAdmin(String(req.params.playerId), body, req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, { player });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  "/:playerId",
  requireAdmin,
  validateUuidParam("playerId"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const meta = extractRequestAuditMeta(req);
      const result = await deletePlayerSafely(String(req.params.playerId), req.user!.id, {
        actorRole: req.user!.role,
        ...meta,
      });
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:playerId/avatar",
  requireAdmin,
  validateUuidParam("playerId"),
  upload.single("avatar"),
  async (req, res, next) => {
    try {
      const { rows } = await query<{ id: string; participant_id: string }>(
        "SELECT id, participant_id FROM participant_profiles WHERE id = $1",
        [req.params.playerId]
      );
      const profile = rows[0];
      if (!profile) throw new AppError("Player not found", 404, ERROR_CODES.PLAYER_NOT_FOUND);
      if (!req.file) throw new AppError("No avatar image provided", 400, ERROR_CODES.VALIDATION_ERROR);

      const uploaded = await uploadAvatarBuffer(req.file.buffer, profile.participant_id);
      const updated = await query(
        "UPDATE participant_profiles SET avatar = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
        [uploaded.url, profile.id]
      );
      sendSuccess(res, { avatar: uploaded.url, player: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

const platformProfileSchema = z.object({
  platform: z.enum(["CODEFORCES", "CODECHEF", "HACKERRANK", "LEETCODE", "GITHUB"]),
  handle: z.string().trim().min(1).max(60),
  profileUrl: z.string().trim().url().optional(),
});

const manualStatSchema = z.object({
  currentRating: z.number().int().min(0).nullable().optional(),
  highestRating: z.number().int().min(0).nullable().optional(),
  rank: z.string().trim().max(80).optional(),
  totalSolved: z.number().int().min(0).nullable().optional(),
  contestCount: z.number().int().min(0).nullable().optional(),
  verified: z.boolean().optional(),
});

const syncBodySchema = z.object({
  platforms: z
    .array(z.enum(["CODEFORCES", "CODECHEF", "HACKERRANK", "LEETCODE", "GITHUB"]))
    .optional(),
});

router.post(
  "/:playerId/platform-profiles",
  requireAdmin,
  validateUuidParam("playerId"),
  validateBody(platformProfileSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof platformProfileSchema>;
      const profile = await platformService.addOrUpdatePlatformProfile({
        playerId: String(req.params.playerId),
        platform: body.platform,
        handle: body.handle,
        profileUrl: body.profileUrl,
        actorId: req.user!.id,
      });
      sendSuccess(res, { platformProfile: profile }, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:playerId/platform-profiles",
  validateUuidParam("playerId"),
  async (req, res, next) => {
    try {
      const items = await platformService.getPlayerPlatformProfiles(String(req.params.playerId));
      sendSuccess(res, { items });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  "/:playerId/platform-profiles/:platform",
  requireAdmin,
  validateUuidParam("playerId"),
  validateBody(manualStatSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const platform = String(req.params.platform).toUpperCase() as PlatformName;
      if (!["CODEFORCES", "CODECHEF", "HACKERRANK", "LEETCODE", "GITHUB"].includes(platform)) {
        throw new AppError("Unsupported platform", 400, ERROR_CODES.VALIDATION_ERROR);
      }
      const body = req.body as z.infer<typeof manualStatSchema>;
      const stat = await platformService.manualUpdatePlatformStats({
        playerId: String(req.params.playerId),
        platform,
        ...body,
        actorId: req.user!.id,
      });
      sendSuccess(res, { platformProfile: stat });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:playerId/sync",
  requireAdmin,
  validateUuidParam("playerId"),
  validateBody(syncBodySchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof syncBodySchema>;
      const stats = await platformService.syncAllPlatformsForParticipant(
        String(req.params.playerId),
        body.platforms
      );
      sendSuccess(res, { stats });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:playerId/sync-status",
  validateUuidParam("playerId"),
  async (req, res, next) => {
    try {
      const items = await platformService.getPlayerSyncStatus(String(req.params.playerId));
      sendSuccess(res, { items });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
