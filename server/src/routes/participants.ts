import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { query } from "../config/db.js";
import { getEventSettings } from "../services/settingsService.js";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { AppError } from "../middleware/error.js";
import { syncAllPlatformsForParticipant } from "../services/platformSync.js";
import { uploadAvatarBuffer } from "../services/cloudinary.js";
import { buildPlatformLinks, normalizePlatformHandle } from "../utils/platforms.js";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      cb(new AppError("Only image files are allowed", 400));
      return;
    }
    cb(null, true);
  },
});

interface ProfileRow {
  id: string;
  user_id: string;
  participant_id: string;
  display_name: string;
  avatar: string;
  bio: string;
  codeforces_handle: string;
  codechef_handle: string;
  leetcode_handle: string;
  hackerrank_handle: string;
  gfg_handle: string;
  github_username: string;
  profile_verified: boolean;
  auction_status: string;
  owner_id: string | null;
  owner_name?: string | null;
  owner_number?: number | null;
  acquired_price: number;
  updated_at: string;
}

function mapProfile(p: ProfileRow) {
  return {
    id: p.id,
    userId: p.user_id,
    participantId: p.participant_id,
    displayName: p.display_name,
    avatar: p.avatar,
    bio: p.bio,
    codeforcesHandle: p.codeforces_handle,
    codechefHandle: p.codechef_handle,
    leetcodeHandle: p.leetcode_handle,
    hackerrankHandle: p.hackerrank_handle ?? "",
    gfgHandle: p.gfg_handle ?? "",
    githubUsername: p.github_username,
    platformLinks: buildPlatformLinks({
      codeforcesHandle: p.codeforces_handle,
      codechefHandle: p.codechef_handle,
      leetcodeHandle: p.leetcode_handle,
      hackerrankHandle: p.hackerrank_handle,
      gfgHandle: p.gfg_handle,
      githubUsername: p.github_username,
    }),
    profileVerified: p.profile_verified,
    auctionStatus: p.auction_status,
    ownerId: p.owner_id
      ? { id: p.owner_id, name: p.owner_name ?? "", ownerNumber: p.owner_number ?? null }
      : null,
    acquiredPrice: p.acquired_price,
    updatedAt: p.updated_at,
  };
}

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const {
      search = "",
      status = "",
      minCfRating = "",
      minLcRating = "",
      minSolved = "",
      sort = "rating",
      page = "1",
      limit = "24",
    } = req.query as Record<string, string>;

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (status && ["AVAILABLE", "LIVE", "SOLD", "UNSOLD", "WITHDRAWN"].includes(status)) {
      params.push(status);
      conditions.push(`p.auction_status = $${params.length}`);
    }
    if (search.trim()) {
      params.push(`%${search.trim()}%`);
      const idx = params.length;
      conditions.push(
        `(p.display_name ILIKE $${idx} OR p.participant_id ILIKE $${idx} OR p.codeforces_handle ILIKE $${idx} OR p.leetcode_handle ILIKE $${idx} OR p.codechef_handle ILIKE $${idx} OR p.hackerrank_handle ILIKE $${idx} OR p.gfg_handle ILIKE $${idx} OR p.github_username ILIKE $${idx})`
      );
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const { rows: profiles } = await query<ProfileRow>(
      `SELECT p.*, u.name AS owner_name, u.owner_number
       FROM participant_profiles p
       LEFT JOIN users u ON u.id = p.owner_id
       ${where}`,
      params
    );

    const { rows: allStats } = await query<{
      participant_id: string;
      platform: string;
      current_rating: number | null;
      highest_rating: number | null;
      total_solved: number | null;
      extra_stats: { publicRepos?: number };
    }>("SELECT participant_id, platform, current_rating, highest_rating, total_solved, extra_stats FROM platform_stats");

    const { rows: liveAuctions } = await query<{
      id: string;
      participant_id: string;
      status: string;
      current_bid: number;
      starting_bid: number;
    }>("SELECT id, participant_id, status, current_bid, starting_bid FROM auctions WHERE status IN ('LIVE', 'PAUSED')");

    const statsMap = new Map<string, typeof allStats>();
    for (const s of allStats) {
      const arr = statsMap.get(s.participant_id) ?? [];
      arr.push(s);
      statsMap.set(s.participant_id, arr);
    }
    const auctionMap = new Map(liveAuctions.map((a) => [a.participant_id, a]));

    let enriched = profiles.map((p) => {
      const stats = statsMap.get(p.id) ?? [];
      const cf = stats.find((s) => s.platform === "CODEFORCES");
      const lc = stats.find((s) => s.platform === "LEETCODE");
      const cc = stats.find((s) => s.platform === "CODECHEF");
      const gh = stats.find((s) => s.platform === "GITHUB");
      const totalSolved = (cf?.total_solved ?? 0) + (lc?.total_solved ?? 0) + (cc?.total_solved ?? 0);
      const maxRating = Math.max(cf?.highest_rating ?? 0, lc?.highest_rating ?? 0, cc?.highest_rating ?? 0);
      const active = auctionMap.get(p.id) ?? null;

      return {
        ...mapProfile(p),
        statsSummary: {
          codeforcesRating: cf?.current_rating ?? null,
          codeforcesMaxRating: cf?.highest_rating ?? null,
          leetcodeRating: lc?.current_rating ?? null,
          codechefRating: cc?.current_rating ?? null,
          githubRepos: gh?.extra_stats?.publicRepos ?? null,
          totalSolved,
          maxRating,
        },
        activeAuction: active
          ? {
              id: active.id,
              status: active.status,
              currentBid: active.current_bid,
              startingBid: active.starting_bid,
            }
          : null,
      };
    });

    if (minCfRating && !Number.isNaN(Number(minCfRating))) {
      enriched = enriched.filter((p) => (p.statsSummary.codeforcesRating ?? 0) >= Number(minCfRating));
    }
    if (minLcRating && !Number.isNaN(Number(minLcRating))) {
      enriched = enriched.filter((p) => (p.statsSummary.leetcodeRating ?? 0) >= Number(minLcRating));
    }
    if (minSolved && !Number.isNaN(Number(minSolved))) {
      enriched = enriched.filter((p) => p.statsSummary.totalSolved >= Number(minSolved));
    }

    enriched.sort((a, b) => {
      switch (sort) {
        case "solved":
          return b.statsSummary.totalSolved - a.statsSummary.totalSolved;
        case "highest":
          return b.statsSummary.maxRating - a.statsSummary.maxRating;
        case "bid":
          return (b.activeAuction?.currentBid ?? 0) - (a.activeAuction?.currentBid ?? 0);
        case "recent":
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        case "rating":
        default:
          return (b.statsSummary.codeforcesRating ?? 0) - (a.statsSummary.codeforcesRating ?? 0);
      }
    });

    const pageNum = Math.max(1, Number(page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(limit) || 24));
    const total = enriched.length;
    const items = enriched.slice((pageNum - 1) * pageSize, pageNum * pageSize);

    res.json({ items, total, page: pageNum, limit: pageSize });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { rows } = await query<ProfileRow>(
      `SELECT p.*, u.name AS owner_name, u.owner_number
       FROM participant_profiles p
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    const row = rows[0];
    if (!row) throw new AppError("Participant not found", 404);

    const settings = await getEventSettings();
    const { rows: stats } = await query(
      "SELECT * FROM platform_stats WHERE participant_id = $1",
      [row.id]
    );
    const { rows: auctionRows } = await query(
      `SELECT a.*, cb.name AS current_bidder_name, cb.owner_number AS current_bidder_number,
              w.name AS winner_name, w.owner_number AS winner_number
       FROM auctions a
       LEFT JOIN users cb ON cb.id = a.current_bidder_id
       LEFT JOIN users w ON w.id = a.winner_id
       WHERE a.participant_id = $1
       ORDER BY a.created_at DESC LIMIT 1`,
      [row.id]
    );

    const profile = mapProfile(row);
    if (req.user?.role === "PARTICIPANT") {
      if (!settings.revealOwnerToParticipant) profile.ownerId = null;
      if (!settings.revealAuctionStatusToParticipant) profile.auctionStatus = "HIDDEN";
    }

    res.json({
      profile,
      stats: stats.map((s) => ({
        id: s.id,
        platform: s.platform,
        handle: s.handle,
        currentRating: s.current_rating,
        highestRating: s.highest_rating,
        rank: s.rank,
        totalSolved: s.total_solved,
        contestCount: s.contest_count,
        ratingHistory: s.rating_history,
        difficultyStats: s.difficulty_stats,
        extraStats: s.extra_stats,
        isMockData: s.is_mock_data,
        lastSyncedAt: s.last_synced_at,
        syncStatus: s.sync_status,
        errorMessage: s.error_message,
      })),
      auction: auctionRows[0] ?? null,
    });
  } catch (err) {
    next(err);
  }
});

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(100).optional(),
  bio: z.string().trim().max(500).optional(),
  codeforcesHandle: z.string().trim().max(200).optional(),
  codechefHandle: z.string().trim().max(200).optional(),
  leetcodeHandle: z.string().trim().max(200).optional(),
  hackerrankHandle: z.string().trim().max(200).optional(),
  gfgHandle: z.string().trim().max(200).optional(),
  githubUsername: z.string().trim().max(200).optional(),
});

router.put(
  "/:id",
  requireAuth,
  validateBody(updateProfileSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { rows } = await query<ProfileRow>(
        "SELECT * FROM participant_profiles WHERE id = $1",
        [req.params.id]
      );
      const profile = rows[0];
      if (!profile) throw new AppError("Participant not found", 404);

      const isSelf = profile.user_id === req.user!.id;
      if (req.user!.role !== "ADMIN" && !isSelf) {
        throw new AppError("Forbidden: cannot edit another participant profile", 403);
      }

      const body = req.body as z.infer<typeof updateProfileSchema>;
      const verified = req.user!.role === "ADMIN" ? profile.profile_verified : false;

      const updated = await query<ProfileRow>(
        `UPDATE participant_profiles
         SET display_name = COALESCE($1, display_name),
             bio = COALESCE($2, bio),
             codeforces_handle = COALESCE($3, codeforces_handle),
             codechef_handle = COALESCE($4, codechef_handle),
             leetcode_handle = COALESCE($5, leetcode_handle),
             hackerrank_handle = COALESCE($6, hackerrank_handle),
             gfg_handle = COALESCE($7, gfg_handle),
             github_username = COALESCE($8, github_username),
             profile_verified = $9,
             updated_at = NOW()
         WHERE id = $10
         RETURNING *`,
        [
          body.displayName ?? null,
          body.bio ?? null,
          body.codeforcesHandle !== undefined ? normalizePlatformHandle(body.codeforcesHandle, "codeforces") : null,
          body.codechefHandle !== undefined ? normalizePlatformHandle(body.codechefHandle, "codechef") : null,
          body.leetcodeHandle !== undefined ? normalizePlatformHandle(body.leetcodeHandle, "leetcode") : null,
          body.hackerrankHandle !== undefined ? normalizePlatformHandle(body.hackerrankHandle, "hackerrank") : null,
          body.gfgHandle !== undefined ? normalizePlatformHandle(body.gfgHandle, "geeksforgeeks") : null,
          body.githubUsername !== undefined ? normalizePlatformHandle(body.githubUsername, "github") : null,
          verified,
          profile.id,
        ]
      );

      res.json({ profile: mapProfile(updated.rows[0]) });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/:id/avatar",
  requireAuth,
  upload.single("avatar"),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { rows } = await query<ProfileRow>(
        "SELECT * FROM participant_profiles WHERE id = $1",
        [req.params.id]
      );
      const profile = rows[0];
      if (!profile) throw new AppError("Participant not found", 404);

      const isSelf = profile.user_id === req.user!.id;
      if (req.user!.role !== "ADMIN" && !isSelf) {
        throw new AppError("Forbidden", 403);
      }
      if (!req.file) throw new AppError("No avatar image provided", 400);

      const uploaded = await uploadAvatarBuffer(req.file.buffer, profile.participant_id);
      const updated = await query<ProfileRow>(
        "UPDATE participant_profiles SET avatar = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
        [uploaded.url, profile.id]
      );

      res.json({ avatar: uploaded.url, profile: mapProfile(updated.rows[0]) });
    } catch (err) {
      next(err);
    }
  }
);

router.post("/:id/sync", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { rows } = await query<ProfileRow>(
      "SELECT * FROM participant_profiles WHERE id = $1",
      [req.params.id]
    );
    const profile = rows[0];
    if (!profile) throw new AppError("Participant not found", 404);

    const isSelf = profile.user_id === req.user!.id;
    if (req.user!.role !== "ADMIN" && !isSelf) {
      throw new AppError("Forbidden: only admin or participant can trigger sync", 403);
    }

    const stats = await syncAllPlatformsForParticipant(profile.id);
    res.json({ stats });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", requireAuth, requireRole("ADMIN"), async (req, res, next) => {
  try {
    const { rows } = await query<ProfileRow>(
      "UPDATE participant_profiles SET auction_status = 'WITHDRAWN', updated_at = NOW() WHERE id = $1 RETURNING *",
      [req.params.id]
    );
    if (!rows[0]) throw new AppError("Participant not found", 404);
    await query("UPDATE users SET is_active = FALSE WHERE id = $1", [rows[0].user_id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
