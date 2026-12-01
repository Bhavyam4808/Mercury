import { query, withTransaction, type DbClient } from "../config/db.js";
import { AppError } from "../middleware/error.js";

export type WalletTxType =
  | "INITIAL_ALLOCATION"
  | "BID_DEDUCTION"
  | "REFUND"
  | "ADMIN_ADJUSTMENT"
  | "AUCTION_SETTLEMENT";

interface WalletRow {
  id: string;
  owner_id: string;
  initial_balance: number;
  balance: number;
  reserved_balance: number;
  total_spent: number;
  acquired_count: number;
}

export async function createInitialWallet(
  ownerId: string,
  initialBalance: number,
  actorId: string,
  client?: DbClient
) {
  const exec = client ?? { query };
  const { rows } = await exec.query<WalletRow>(
    `INSERT INTO owner_wallets (owner_id, initial_balance, balance, reserved_balance, total_spent, acquired_count)
     VALUES ($1, $2, $2, 0, 0, 0)
     RETURNING *`,
    [ownerId, initialBalance]
  );
  const wallet = rows[0];

  await exec.query(
    `INSERT INTO wallet_transactions (
       owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved, actor_id, reason, status
     ) VALUES ($1, 'INITIAL_ALLOCATION', $2, 0, $2, 0, 0, $3, 'Initial Kaizen Points allocation', 'COMPLETED')`,
    [ownerId, initialBalance, actorId]
  );

  return wallet;
}

export async function adjustWalletBalance(
  ownerId: string,
  delta: number,
  reason: string,
  actorId: string,
  type: WalletTxType = "ADMIN_ADJUSTMENT",
  idempotencyKey?: string
) {
  return withTransaction(async (tx) => {
    const { rows } = await tx.query<WalletRow>(
      "SELECT * FROM owner_wallets WHERE owner_id = $1 FOR UPDATE",
      [ownerId]
    );
    const wallet = rows[0];
    if (!wallet) throw new AppError("Owner wallet not found", 404);

    if (idempotencyKey) {
      const existing = await tx.query<{ id: string }>(
        "SELECT id FROM wallet_transactions WHERE owner_id = $1 AND idempotency_key = $2",
        [ownerId, idempotencyKey]
      );
      if (existing.rows[0]) {
        return wallet;
      }
    }

    const nextBalance = wallet.balance + delta;
    if (nextBalance < wallet.reserved_balance) {
      throw new AppError("Cannot reduce balance below currently reserved KP", 400);
    }

    const updated = await tx.query<WalletRow>(
      "UPDATE owner_wallets SET balance = $1, updated_at = NOW() WHERE owner_id = $2 RETURNING *",
      [nextBalance, ownerId]
    );

    await tx.query(
      `INSERT INTO wallet_transactions (
         owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved, actor_id, reason, idempotency_key, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, 'COMPLETED')`,
      [
        ownerId,
        type,
        delta,
        wallet.balance,
        nextBalance,
        wallet.reserved_balance,
        actorId,
        reason,
        idempotencyKey ?? null,
      ]
    );

    return updated.rows[0];
  });
}

export async function reserveBidEscrow(params: {
  tx: DbClient;
  ownerId: string;
  bidAmount: number;
  previousBidderId: string | null;
  previousBidAmount: number;
  participantId: string;
  auctionId: string;
  bidId: string;
}) {
  const { tx, ownerId, bidAmount, previousBidderId, previousBidAmount, participantId, auctionId, bidId } =
    params;

  const isSameBidder = previousBidderId !== null && previousBidderId === ownerId;
  const reserveDelta = isSameBidder ? bidAmount - previousBidAmount : bidAmount;

  const { rows } = await tx.query<WalletRow>(
    `UPDATE owner_wallets
     SET reserved_balance = reserved_balance + $1, updated_at = NOW()
     WHERE owner_id = $2 AND (balance - reserved_balance) >= $1
     RETURNING *`,
    [reserveDelta, ownerId]
  );

  const updatedWallet = rows[0];
  if (!updatedWallet) {
    throw new AppError("Insufficient available KP balance", 400);
  }

  const prevReserved = updatedWallet.reserved_balance - reserveDelta;
  await tx.query(
    `INSERT INTO wallet_transactions (
       owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved,
       participant_id, auction_id, bid_id, actor_id, reason, status
     ) VALUES ($1, 'BID_DEDUCTION', $2, $3, $3, $4, $5, $6, $7, $8, $1, $9, 'COMPLETED')`,
    [
      ownerId,
      reserveDelta,
      updatedWallet.balance,
      prevReserved,
      updatedWallet.reserved_balance,
      participantId,
      auctionId,
      bidId,
      `KP reserved for bid of ${bidAmount} KP`,
    ]
  );

  if (previousBidderId && !isSameBidder && previousBidAmount > 0) {
    const prevRes = await tx.query<WalletRow>(
      `UPDATE owner_wallets
       SET reserved_balance = reserved_balance - $1, updated_at = NOW()
       WHERE owner_id = $2 AND reserved_balance >= $1
       RETURNING *`,
      [previousBidAmount, previousBidderId]
    );

    const prevWallet = prevRes.rows[0];
    if (prevWallet) {
      await tx.query(
        `INSERT INTO wallet_transactions (
           owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved,
           participant_id, auction_id, bid_id, actor_id, reason, status
         ) VALUES ($1, 'REFUND', $2, $3, $3, $4, $5, $6, $7, $8, $9, 'Reservation released after being outbid', 'COMPLETED')`,
        [
          previousBidderId,
          previousBidAmount,
          prevWallet.balance,
          prevWallet.reserved_balance + previousBidAmount,
          prevWallet.reserved_balance,
          participantId,
          auctionId,
          bidId,
          ownerId,
        ]
      );
    }
  }
}

export async function settleWinningBid(params: {
  tx: DbClient;
  winnerId: string;
  finalPrice: number;
  participantId: string;
  auctionId: string;
  actorId: string;
}) {
  const { tx, winnerId, finalPrice, participantId, auctionId, actorId } = params;

  const { rows } = await tx.query<WalletRow>(
    `UPDATE owner_wallets
     SET balance = balance - $1,
         reserved_balance = reserved_balance - $1,
         total_spent = total_spent + $1,
         acquired_count = acquired_count + 1,
         updated_at = NOW()
     WHERE owner_id = $2 AND balance >= $1 AND reserved_balance >= $1
     RETURNING *`,
    [finalPrice, winnerId]
  );

  const wallet = rows[0];
  if (!wallet) {
    throw new AppError("Winner wallet settlement failed: insufficient reserved/total KP", 409);
  }

  await tx.query(
    `INSERT INTO wallet_transactions (
       owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved,
       participant_id, auction_id, actor_id, reason, status
     ) VALUES ($1, 'AUCTION_SETTLEMENT', $2, $3, $4, $5, $6, $7, $8, $9, $10, 'COMPLETED')`,
    [
      winnerId,
      -finalPrice,
      wallet.balance + finalPrice,
      wallet.balance,
      wallet.reserved_balance + finalPrice,
      wallet.reserved_balance,
      participantId,
      auctionId,
      actorId,
      `Auction settlement for acquired participant (${finalPrice} KP)`,
    ]
  );

  return wallet;
}

export interface WalletDiscrepancy {
  ownerId: string;
  ownerName: string;
  issues: string[];
  wallet: {
    balance: number;
    reservedBalance: number;
    totalSpent: number;
    acquiredCount: number;
  };
  expected: {
    ledgerBalance: number;
    ledgerReserved: number;
    liveAuctionsReserved: number;
    ledgerSpent: number;
    soldSpent: number;
    soldCount: number;
  };
}

export interface WalletReconciliationReport {
  consistent: boolean;
  checkedOwners: number;
  checkedAt: string;
  discrepancies: WalletDiscrepancy[];
}

/** Reconcile every owner wallet against immutable wallet_transactions, live auctions, and sold profiles. */
export async function reconcileWallets(): Promise<WalletReconciliationReport> {
  const { rows } = await query<{
    owner_id: string;
    owner_name: string;
    balance: number;
    reserved_balance: number;
    total_spent: number;
    acquired_count: number;
    ledger_balance: number;
    ledger_reserved: number;
    ledger_spent: number;
    live_reserved: number;
    sold_count: number;
    sold_spent: number;
  }>(
    `SELECT
       w.owner_id,
       u.name AS owner_name,
       w.balance,
       w.reserved_balance,
       w.total_spent,
       w.acquired_count,
       COALESCE(tx.ledger_balance, 0)::int AS ledger_balance,
       COALESCE(tx.ledger_reserved, 0)::int AS ledger_reserved,
       COALESCE(tx.ledger_spent, 0)::int AS ledger_spent,
       COALESCE(la.live_reserved, 0)::int AS live_reserved,
       COALESCE(pp.sold_count, 0)::int AS sold_count,
       COALESCE(pp.sold_spent, 0)::int AS sold_spent
     FROM owner_wallets w
     JOIN users u ON u.id = w.owner_id
     LEFT JOIN (
       SELECT
         owner_id,
         SUM(CASE WHEN status = 'COMPLETED' AND type IN ('INITIAL_ALLOCATION', 'ADMIN_ADJUSTMENT', 'AUCTION_SETTLEMENT') THEN amount ELSE 0 END) AS ledger_balance,
         SUM(CASE WHEN status = 'COMPLETED' AND type = 'BID_DEDUCTION' THEN amount WHEN status = 'COMPLETED' AND type = 'REFUND' THEN -amount WHEN status = 'COMPLETED' AND type = 'AUCTION_SETTLEMENT' THEN amount ELSE 0 END) AS ledger_reserved,
         SUM(CASE WHEN status = 'COMPLETED' AND type = 'AUCTION_SETTLEMENT' THEN -amount ELSE 0 END) AS ledger_spent
       FROM wallet_transactions
       GROUP BY owner_id
     ) tx ON tx.owner_id = w.owner_id
     LEFT JOIN (
       SELECT current_bidder_id AS owner_id, SUM(current_bid) AS live_reserved
       FROM auctions
       WHERE status IN ('LIVE', 'PAUSED') AND current_bidder_id IS NOT NULL
       GROUP BY current_bidder_id
     ) la ON la.owner_id = w.owner_id
     LEFT JOIN (
       SELECT owner_id, COUNT(*) AS sold_count, COALESCE(SUM(acquired_price), 0) AS sold_spent
       FROM participant_profiles
       WHERE auction_status = 'SOLD' AND owner_id IS NOT NULL
       GROUP BY owner_id
     ) pp ON pp.owner_id = w.owner_id
     ORDER BY u.owner_number ASC NULLS LAST, u.name ASC`
  );

  const discrepancies: WalletDiscrepancy[] = [];
  for (const r of rows) {
    const issues: string[] = [];
    if (r.balance < 0 || r.reserved_balance < 0 || r.reserved_balance > r.balance) {
      issues.push("Wallet balance invariants violated");
    }
    if (r.balance !== r.ledger_balance) {
      issues.push(`balance (${r.balance}) != ledger_balance (${r.ledger_balance})`);
    }
    if (r.reserved_balance !== r.ledger_reserved) {
      issues.push(`reserved_balance (${r.reserved_balance}) != ledger_reserved (${r.ledger_reserved})`);
    }
    if (r.reserved_balance !== r.live_reserved) {
      issues.push(`reserved_balance (${r.reserved_balance}) != live_auctions_reserved (${r.live_reserved})`);
    }
    if (r.total_spent !== r.ledger_spent) {
      issues.push(`total_spent (${r.total_spent}) != ledger_spent (${r.ledger_spent})`);
    }
    if (r.total_spent !== r.sold_spent) {
      issues.push(`total_spent (${r.total_spent}) != sold_profiles_spent (${r.sold_spent})`);
    }
    if (r.acquired_count !== r.sold_count) {
      issues.push(`acquired_count (${r.acquired_count}) != sold_profiles_count (${r.sold_count})`);
    }
    if (issues.length > 0) {
      discrepancies.push({
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        issues,
        wallet: {
          balance: r.balance,
          reservedBalance: r.reserved_balance,
          totalSpent: r.total_spent,
          acquiredCount: r.acquired_count,
        },
        expected: {
          ledgerBalance: r.ledger_balance,
          ledgerReserved: r.ledger_reserved,
          liveAuctionsReserved: r.live_reserved,
          ledgerSpent: r.ledger_spent,
          soldSpent: r.sold_spent,
          soldCount: r.sold_count,
        },
      });
    }
  }

  return {
    consistent: discrepancies.length === 0,
    checkedOwners: rows.length,
    checkedAt: new Date().toISOString(),
    discrepancies,
  };
}
