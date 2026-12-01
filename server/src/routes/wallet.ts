import { Router } from "express";
import { query } from "../config/db.js";
import {
  requireAuth,
  requireOwnerOrAdmin,
  resolveScopedOwnerId,
  type AuthenticatedRequest,
} from "../middleware/auth.js";

const router = Router();

router.get("/", requireAuth, requireOwnerOrAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const requestedOwnerId =
      typeof req.query.ownerId === "string" ? req.query.ownerId : undefined;
    const ownerId = resolveScopedOwnerId(req.user!, requestedOwnerId);

    const { rows } = await query<{
      owner_id: string;
      initial_balance: number;
      balance: number;
      reserved_balance: number;
      total_spent: number;
      acquired_count: number;
    }>("SELECT * FROM owner_wallets WHERE owner_id = $1", [ownerId]);

    const w = rows[0];
    if (!w) {
      res.json({
        wallet: {
          ownerId,
          initialBalance: 0,
          balance: 0,
          reservedBalance: 0,
          availableBalance: 0,
          totalSpent: 0,
          acquiredCount: 0,
        },
      });
      return;
    }

    res.json({
      wallet: {
        ownerId: w.owner_id,
        initialBalance: w.initial_balance,
        balance: w.balance,
        reservedBalance: w.reserved_balance,
        availableBalance: w.balance - w.reserved_balance,
        totalSpent: w.total_spent,
        acquiredCount: w.acquired_count,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get(
  "/transactions",
  requireAuth,
  requireOwnerOrAdmin,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const requestedOwnerId =
        typeof req.query.ownerId === "string" ? req.query.ownerId : undefined;
      const ownerId = resolveScopedOwnerId(req.user!, requestedOwnerId);

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const offset = (page - 1) * limit;

      const [itemsRes, countRes] = await Promise.all([
        query(
          `SELECT wt.*, p.display_name AS participant_name, p.participant_id AS participant_code
           FROM wallet_transactions wt
           LEFT JOIN participant_profiles p ON p.id = wt.participant_id
           WHERE wt.owner_id = $1
           ORDER BY wt.timestamp DESC
           LIMIT $2 OFFSET $3`,
          [ownerId, limit, offset]
        ),
        query<{ count: string }>(
          "SELECT COUNT(*)::text AS count FROM wallet_transactions WHERE owner_id = $1",
          [ownerId]
        ),
      ]);

      res.json({
        items: itemsRes.rows.map((r) => ({
          id: r.id,
          type: r.type,
          amount: r.amount,
          previousBalance: r.previous_balance,
          newBalance: r.new_balance,
          previousReserved: r.previous_reserved,
          newReserved: r.new_reserved,
          reason: r.reason,
          status: r.status,
          timestamp: r.timestamp,
          participant: r.participant_name
            ? { displayName: r.participant_name, participantId: r.participant_code }
            : null,
        })),
        total: Number(countRes.rows[0]?.count ?? 0),
        page,
        limit,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
