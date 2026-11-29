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
  type: WalletTxType = "ADMIN_ADJUSTMENT"
) {
  return withTransaction(async (tx) => {
    const { rows } = await tx.query<WalletRow>(
      "SELECT * FROM owner_wallets WHERE owner_id = $1 FOR UPDATE",
      [ownerId]
    );
    const wallet = rows[0];
    if (!wallet) throw new AppError("Owner wallet not found", 404);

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
         owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved, actor_id, reason, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, 'COMPLETED')`,
      [ownerId, type, delta, wallet.balance, nextBalance, wallet.reserved_balance, actorId, reason]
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
