import { Router } from "express";
import { z } from "zod";
import { query } from "../config/db.js";
import { getEventSettings } from "../services/settingsService.js";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../middleware/auth.js";
import { validateBody, validateUuidParam } from "../middleware/validate.js";
import { AppError } from "../middleware/error.js";
import { bidRateLimiter } from "../middleware/rate-limit.js";
import { placeBid } from "../services/bidding.service.js";

const router = Router();

interface AuctionJoinRow {
  id: string;
  participant_id: string;
  status: string;
  starting_bid: number;
  current_bid: number;
  current_bidder_id: string | null;
  minimum_increment: number;
  duration_seconds: number;
  started_at: string | null;
  ends_at: string | null;
  paused_remaining_ms: number | null;
  winner_id: string | null;
  final_price: number | null;
  queue_order: number;
  p_code: string;
  p_name: string;
  p_avatar: string;
  p_cf: string;
  p_cc: string;
  p_lc: string;
  p_hr: string;
  p_gfg: string;
  p_gh: string;
  p_verified: boolean;
  p_status: string;
  cb_name: string | null;
  cb_number: number | null;
  w_name: string | null;
  w_number: number | null;
}

function mapAuction(a: AuctionJoinRow) {
  return {
    id: a.id,
    status: a.status,
    startingBid: a.starting_bid,
    currentBid: a.current_bid,
    minimumIncrement: a.minimum_increment,
    durationSeconds: a.duration_seconds,
    startedAt: a.started_at,
    endsAt: a.ends_at,
    pausedRemainingMs: a.paused_remaining_ms,
    finalPrice: a.final_price,
    queueOrder: a.queue_order,
    participant: {
      id: a.participant_id,
      participantId: a.p_code,
      displayName: a.p_name,
      avatar: a.p_avatar,
      codeforcesHandle: a.p_cf,
      codechefHandle: a.p_cc,
      leetcodeHandle: a.p_lc,
      hackerrankHandle: a.p_hr ?? "",
      gfgHandle: a.p_gfg ?? "",
      githubUsername: a.p_gh,
      profileVerified: a.p_verified,
      auctionStatus: a.p_status,
    },
    currentBidder: a.current_bidder_id
      ? { id: a.current_bidder_id, name: a.cb_name ?? "", ownerNumber: a.cb_number }
      : null,
    winner: a.winner_id ? { id: a.winner_id, name: a.w_name ?? "", ownerNumber: a.w_number } : null,
  };
}

const AUCTION_SELECT = `
  SELECT a.*,
         p.participant_id AS p_code, p.display_name AS p_name, p.avatar AS p_avatar,
         p.codeforces_handle AS p_cf, p.codechef_handle AS p_cc, p.leetcode_handle AS p_lc,
         p.hackerrank_handle AS p_hr, p.gfg_handle AS p_gfg,
         p.github_username AS p_gh, p.profile_verified AS p_verified, p.auction_status AS p_status,
         cb.name AS cb_name, cb.owner_number AS cb_number,
         w.name AS w_name, w.owner_number AS w_number
  FROM auctions a
  JOIN participant_profiles p ON p.id = a.participant_id
  LEFT JOIN users cb ON cb.id = a.current_bidder_id
  LEFT JOIN users w ON w.id = a.winner_id
`;

router.get("/", requireAuth, async (_req, res, next) => {
  try {
    const settings = await getEventSettings();
    const { rows } = await query<AuctionJoinRow>(
      `${AUCTION_SELECT} ORDER BY a.queue_order ASC, a.created_at ASC`
    );
    const auctions = rows.map(mapAuction);
    const liveAuction = auctions.find((a) => a.status === "LIVE" || a.status === "PAUSED") ?? null;

    let liveStats: unknown[] = [];
    if (liveAuction) {
      const { rows: statsRows } = await query(
        "SELECT * FROM platform_stats WHERE participant_id = $1",
        [liveAuction.participant.id]
      );
      liveStats = statsRows.map((s) => ({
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
      }));
    }

    res.json({
      auctions,
      liveAuction,
      liveStats,
      eventSettings: settings,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/activity/recent", requireAuth, async (_req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT b.id, b.auction_id, b.amount, b.timestamp, b.status,
              u.id AS owner_id, u.name AS owner_name, u.owner_number,
              p.id AS participant_id, p.display_name AS participant_name, p.participant_id AS participant_code
       FROM bids b
       JOIN users u ON u.id = b.owner_id
       JOIN participant_profiles p ON p.id = b.participant_id
       ORDER BY b.timestamp DESC
       LIMIT 30`
    );

    res.json({
      items: rows.map((r) => ({
        id: r.id,
        auctionId: r.auction_id,
        amount: r.amount,
        timestamp: r.timestamp,
        status: r.status,
        owner: { id: r.owner_id, name: r.owner_name, ownerNumber: r.owner_number },
        participant: {
          id: r.participant_id,
          displayName: r.participant_name,
          participantId: r.participant_code,
        },
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query<AuctionJoinRow>(`${AUCTION_SELECT} WHERE a.id = $1`, [req.params.id]);
    if (!rows[0]) throw new AppError("Auction not found", 404);

    const { rows: bidRows } = await query(
      `SELECT b.*, u.name AS owner_name, u.owner_number
       FROM bids b
       JOIN users u ON u.id = b.owner_id
       WHERE b.auction_id = $1
       ORDER BY b.timestamp DESC
       LIMIT 50`,
      [rows[0].id]
    );

    res.json({
      auction: mapAuction(rows[0]),
      bids: bidRows.map((b) => ({
        id: b.id,
        auctionId: b.auction_id,
        bidSequence: b.bid_sequence,
        amount: b.amount,
        timestamp: b.timestamp,
        status: b.status,
        owner: { id: b.owner_id, name: b.owner_name, ownerNumber: b.owner_number },
      })),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/:id/bids", requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT b.*, u.name AS owner_name, u.owner_number
       FROM bids b
       JOIN users u ON u.id = b.owner_id
       WHERE b.auction_id = $1
       ORDER BY b.timestamp DESC
       LIMIT 50`,
      [req.params.id]
    );

    res.json({
      items: rows.map((b) => ({
        id: b.id,
        auctionId: b.auction_id,
        bidSequence: b.bid_sequence,
        amount: b.amount,
        timestamp: b.timestamp,
        status: b.status,
        owner: { id: b.owner_id, name: b.owner_name, ownerNumber: b.owner_number },
      })),
    });
  } catch (err) {
    next(err);
  }
});

const bidSchema = z.object({
  amount: z.number().int().positive(),
  idempotencyKey: z.string().min(4).max(128),
});

router.post(
  "/:id/bid",
  requireAuth,
  requireRole("OWNER"),
  bidRateLimiter,
  validateUuidParam("id"),
  validateBody(bidSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { amount, idempotencyKey } = req.body as z.infer<typeof bidSchema>;
      const result = await placeBid({
        auctionId: String(req.params.id),
        actor: req.user!,
        teamMembership: req.teamMembership ?? null,
        amountKp: amount,
        idempotencyKey,
        allowLegacyOwnerRole: true,
      });
      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
