import { Router } from "express";
import { query } from "../config/db.js";
import { getEventSettings } from "../services/settingsService.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../middleware/error.js";

const router = Router();

router.get("/", requireAuth, async (_req, res, next) => {
  try {
    const settings = await getEventSettings();
    const { rows } = await query<{
      id: string;
      name: string;
      email: string;
      owner_number: number;
      is_active: boolean;
      initial_balance: number | null;
      balance: number | null;
      reserved_balance: number | null;
      total_spent: number | null;
      acquired_count: number | null;
    }>(
      `SELECT u.id, u.name, u.email, u.owner_number, u.is_active,
              w.initial_balance, w.balance, w.reserved_balance, w.total_spent, w.acquired_count
       FROM users u
       LEFT JOIN owner_wallets w ON w.owner_id = u.id
       WHERE u.role = 'OWNER'
       ORDER BY u.owner_number ASC`
    );

    const items = rows.map((r) => {
      const balance = r.balance ?? 0;
      const reservedBalance = r.reserved_balance ?? 0;
      return {
        id: r.id,
        name: r.name,
        email: r.email,
        ownerNumber: r.owner_number ?? 0,
        isActive: r.is_active,
        initialBalance: r.initial_balance ?? 0,
        balance,
        reservedBalance,
        availableBalance: balance - reservedBalance,
        totalSpent: r.total_spent ?? 0,
        acquiredCount: r.acquired_count ?? 0,
      };
    });

    items.sort((a, b) => {
      switch (settings.leaderboardSortBy) {
        case "ACQUIRED_COUNT":
          return b.acquiredCount - a.acquiredCount || b.availableBalance - a.availableBalance;
        case "TOTAL_SPENT":
          return b.totalSpent - a.totalSpent;
        case "REMAINING_KP":
        default:
          return b.availableBalance - a.availableBalance;
      }
    });

    res.json({ items, sortBy: settings.leaderboardSortBy });
  } catch (err) {
    next(err);
  }
});

router.get("/:id/team", requireAuth, async (req, res, next) => {
  try {
    const ownerRes = await query<{ id: string; name: string; email: string; owner_number: number }>(
      "SELECT id, name, email, owner_number FROM users WHERE id = $1 AND role = 'OWNER'",
      [req.params.id]
    );
    const owner = ownerRes.rows[0];
    if (!owner) throw new AppError("Owner not found", 404);

    const walletRes = await query("SELECT * FROM owner_wallets WHERE owner_id = $1", [owner.id]);
    const wallet = walletRes.rows[0] ?? null;

    const { rows: members } = await query<{
      id: string;
      participant_id: string;
      display_name: string;
      avatar: string;
      acquired_price: number;
      codeforces_handle: string;
      leetcode_handle: string;
    }>(
      "SELECT id, participant_id, display_name, avatar, acquired_price, codeforces_handle, leetcode_handle FROM participant_profiles WHERE owner_id = $1 AND auction_status = 'SOLD'",
      [owner.id]
    );

    const { rows: stats } = await query<{
      participant_id: string;
      platform: string;
      current_rating: number | null;
      total_solved: number | null;
    }>(
      "SELECT participant_id, platform, current_rating, total_solved FROM platform_stats"
    );

    const statsMap = new Map<string, typeof stats>();
    for (const s of stats) {
      const arr = statsMap.get(s.participant_id) ?? [];
      arr.push(s);
      statsMap.set(s.participant_id, arr);
    }

    let cfSum = 0;
    let cfCount = 0;
    let totalSolvedAcrossTeam = 0;

    const roster = members.map((m) => {
      const pStats = statsMap.get(m.id) ?? [];
      const cf = pStats.find((s) => s.platform === "CODEFORCES");
      const lc = pStats.find((s) => s.platform === "LEETCODE");
      const cc = pStats.find((s) => s.platform === "CODECHEF");
      if (cf?.current_rating) {
        cfSum += cf.current_rating;
        cfCount += 1;
      }
      const solved = (cf?.total_solved ?? 0) + (lc?.total_solved ?? 0) + (cc?.total_solved ?? 0);
      totalSolvedAcrossTeam += solved;

      return {
        id: m.id,
        participantId: m.participant_id,
        displayName: m.display_name,
        avatar: m.avatar,
        acquiredPrice: m.acquired_price,
        codeforcesHandle: m.codeforces_handle,
        leetcodeHandle: m.leetcode_handle,
        statsSummary: {
          codeforcesRating: cf?.current_rating ?? null,
          leetcodeRating: lc?.current_rating ?? null,
          codechefRating: cc?.current_rating ?? null,
          totalSolved: solved,
        },
      };
    });

    res.json({
      owner: {
        id: owner.id,
        name: owner.name,
        email: owner.email,
        ownerNumber: owner.owner_number,
      },
      wallet: wallet
        ? {
            initialBalance: wallet.initial_balance,
            balance: wallet.balance,
            reservedBalance: wallet.reserved_balance,
            availableBalance: Number(wallet.balance) - Number(wallet.reserved_balance),
            totalSpent: wallet.total_spent,
            acquiredCount: wallet.acquired_count,
          }
        : null,
      roster,
      analytics: {
        memberCount: roster.length,
        totalAcquisitionCost: Number(wallet?.total_spent ?? 0),
        averageCodeforcesRating: cfCount > 0 ? Math.round(cfSum / cfCount) : null,
        totalSolvedAcrossPlatforms: totalSolvedAcrossTeam,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
