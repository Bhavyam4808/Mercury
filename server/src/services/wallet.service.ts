import { withTransaction, type DbClient } from "../config/db.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import { writeAuditLog } from "../repositories/auditRepository.js";
import {
  findTxByIdempotencyTag,
  findWalletByOwnerId,
  formatIdempotentReason,
  insertWallet,
  insertWalletTransaction,
  listAllWalletsWithOwners,
  listAllWalletTransactionsForReconciliation,
  listWalletTransactionsPaginated,
  lockWalletsInOrder,
  type WalletRow,
  type WalletTransactionRow,
  type WalletTxType,
} from "../repositories/walletRepository.js";

export type { WalletTxType, WalletRow, WalletTransactionRow };

export function assertIntegerKp(value: number, fieldName = "amount", allowNegative = false): void {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new AppError(`${fieldName} must be an integer KP value`, 400, ERROR_CODES.VALIDATION_ERROR);
  }
  if (!allowNegative && value < 0) {
    throw new AppError(`${fieldName} cannot be negative`, 400, ERROR_CODES.VALIDATION_ERROR);
  }
}

export async function createInitialWallet(
  ownerId: string,
  initialBalance: number,
  actorId: string,
  client?: DbClient
): Promise<WalletRow> {
  assertIntegerKp(initialBalance, "initialBalance", false);

  const run = async (tx: DbClient) => {
    const existing = await findWalletByOwnerId(ownerId, tx);
    if (existing) {
      throw new AppError("Wallet already initialized for this team", 409, ERROR_CODES.CONFLICT);
    }

    const wallet = await insertWallet(tx, ownerId, initialBalance);
    await insertWalletTransaction(tx, {
      ownerId,
      type: "INITIAL_ALLOCATION",
      amount: initialBalance,
      previousBalance: 0,
      newBalance: initialBalance,
      previousReserved: 0,
      newReserved: 0,
      actorId,
      reason: "Initial Kaizen Points allocation",
    });
    return wallet;
  };

  if (client) {
    return run(client);
  }
  return withTransaction(run);
}

/**
 * Allocates initial KP to a team/owner before any auction has started.
 */
export async function allocateInitialKp(params: {
  teamId: string;
  amountKp: number;
  actorId: string;
  actorRole?: string;
  ipAddress?: string;
  userAgent?: string;
}): Promise<{ wallet: WalletRow }> {
  const { teamId, amountKp, actorId, actorRole, ipAddress, userAgent } = params;
  assertIntegerKp(amountKp, "amountKp", false);

  const wallet = await withTransaction(async (tx) => {
    const userRes = await tx.query<{ id: string; role: string; is_active: boolean }>(
      "SELECT id, role, is_active FROM users WHERE id = $1",
      [teamId]
    );
    const target = userRes.rows[0];
    if (!target || !target.is_active) {
      throw new AppError("Team / owner account not found", 404, ERROR_CODES.NOT_FOUND);
    }

    const startedRes = await tx.query<{ id: string }>(
      "SELECT id FROM auctions WHERE status IN ('LIVE', 'PAUSED', 'COMPLETED') LIMIT 1"
    );
    if (startedRes.rows.length > 0) {
      throw new AppError(
        "Initial KP allocation is only allowed before the auction starts",
        409,
        ERROR_CODES.INVALID_AUCTION_STATE
      );
    }

    return createInitialWallet(teamId, amountKp, actorId, tx);
  });

  await writeAuditLog({
    action: "KP_ALLOCATED",
    actorId,
    actorRole,
    entityType: "TeamWallet",
    entityId: teamId,
    newValue: { initialBalance: amountKp, balance: wallet.balance },
    ipAddress,
    userAgent,
  });

  return { wallet };
}

export async function adjustWalletBalance(
  ownerId: string,
  delta: number,
  reason: string,
  actorId: string,
  type: WalletTxType = "ADMIN_ADJUSTMENT",
  options?: {
    idempotencyKey?: string;
    actorRole?: string;
    ipAddress?: string;
    userAgent?: string;
  }
): Promise<WalletRow & { deduplicated?: boolean }> {
  assertIntegerKp(delta, "amount", true);
  if (delta === 0) {
    throw new AppError("Adjustment amount must be non-zero", 400, ERROR_CODES.VALIDATION_ERROR);
  }
  if (!reason || reason.trim().length < 2) {
    throw new AppError("Adjustment reason is required", 400, ERROR_CODES.VALIDATION_ERROR);
  }

  const result = await withTransaction(async (tx) => {
    const locked = await lockWalletsInOrder(tx, [ownerId]);
    const wallet = locked.get(ownerId);
    if (!wallet) {
      throw new AppError("Owner wallet not found", 404, ERROR_CODES.NOT_FOUND);
    }

    if (options?.idempotencyKey) {
      const existingTx = await findTxByIdempotencyTag(tx, ownerId, options.idempotencyKey);
      if (existingTx) {
        return { ...wallet, deduplicated: true };
      }
    }

    const nextBalance = wallet.balance + delta;
    if (nextBalance < 0) {
      throw new AppError("Wallet balance cannot become negative", 400, ERROR_CODES.INSUFFICIENT_KP);
    }
    if (nextBalance < wallet.reserved_balance) {
      throw new AppError(
        "Cannot reduce balance below currently reserved KP",
        400,
        ERROR_CODES.INSUFFICIENT_KP
      );
    }

    const updated = await tx.query<WalletRow>(
      "UPDATE owner_wallets SET balance = $1, updated_at = NOW() WHERE owner_id = $2 RETURNING *",
      [nextBalance, ownerId]
    );

    await insertWalletTransaction(tx, {
      ownerId,
      type,
      amount: delta,
      previousBalance: wallet.balance,
      newBalance: nextBalance,
      previousReserved: wallet.reserved_balance,
      newReserved: wallet.reserved_balance,
      actorId,
      reason: formatIdempotentReason(reason.trim(), options?.idempotencyKey),
    });

    return { ...updated.rows[0], deduplicated: false };
  });

  if (!result.deduplicated) {
    await writeAuditLog({
      action: "KP_ADJUSTED",
      actorId,
      actorRole: options?.actorRole,
      entityType: "TeamWallet",
      entityId: ownerId,
      details: { delta, reason: reason.trim(), idempotencyKey: options?.idempotencyKey },
      newValue: { balance: result.balance },
      ipAddress: options?.ipAddress,
      userAgent: options?.userAgent,
    });
  }

  return result;
}

/**
 * Reserves bid escrow atomically inside the caller's transaction.
 * Lock order: caller MUST lock `auctions` row first; this function locks `owner_wallets`
 * in deterministic ascending `owner_id` order to prevent deadlocks.
 */
export async function reserveBidEscrow(params: {
  tx: DbClient;
  ownerId: string;
  bidAmount: number;
  previousBidderId: string | null;
  previousBidAmount: number;
  participantId: string;
  auctionId: string;
  bidId: string;
  maxParticipantsPerOwner?: number;
}) {
  const {
    tx,
    ownerId,
    bidAmount,
    previousBidderId,
    previousBidAmount,
    participantId,
    auctionId,
    bidId,
    maxParticipantsPerOwner,
  } = params;

  assertIntegerKp(bidAmount, "bidAmount", false);

  const isSameBidder = previousBidderId !== null && previousBidderId === ownerId;
  const reserveDelta = isSameBidder ? bidAmount - previousBidAmount : bidAmount;

  const lockIds = previousBidderId && !isSameBidder ? [ownerId, previousBidderId] : [ownerId];
  const lockedWallets = await lockWalletsInOrder(tx, lockIds);

  const bidderWallet = lockedWallets.get(ownerId);
  if (!bidderWallet) {
    throw new AppError("Owner wallet not found", 404, ERROR_CODES.NOT_FOUND);
  }
  if (
    typeof maxParticipantsPerOwner === "number" &&
    bidderWallet.acquired_count >= maxParticipantsPerOwner
  ) {
    throw new AppError(
      `Team roster limit reached (max ${maxParticipantsPerOwner} participants)`,
      400,
      ERROR_CODES.PLAYER_NOT_ELIGIBLE
    );
  }
  if (bidderWallet.balance - bidderWallet.reserved_balance < reserveDelta) {
    throw new AppError("Insufficient available KP balance", 400, ERROR_CODES.INSUFFICIENT_KP);
  }

  const { rows } = await tx.query<WalletRow>(
    `UPDATE owner_wallets
     SET reserved_balance = reserved_balance + $1, updated_at = NOW()
     WHERE owner_id = $2 AND (balance - reserved_balance) >= $1
     RETURNING *`,
    [reserveDelta, ownerId]
  );

  const updatedWallet = rows[0];
  if (!updatedWallet) {
    throw new AppError("Insufficient available KP balance", 400, ERROR_CODES.INSUFFICIENT_KP);
  }

  const prevReserved = updatedWallet.reserved_balance - reserveDelta;
  await insertWalletTransaction(tx, {
    ownerId,
    type: "BID_DEDUCTION",
    amount: reserveDelta,
    previousBalance: updatedWallet.balance,
    newBalance: updatedWallet.balance,
    previousReserved: prevReserved,
    newReserved: updatedWallet.reserved_balance,
    participantId,
    auctionId,
    bidId,
    actorId: ownerId,
    reason: `KP reserved for bid of ${bidAmount} KP`,
  });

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
      await insertWalletTransaction(tx, {
        ownerId: previousBidderId,
        type: "REFUND",
        amount: previousBidAmount,
        previousBalance: prevWallet.balance,
        newBalance: prevWallet.balance,
        previousReserved: prevWallet.reserved_balance + previousBidAmount,
        newReserved: prevWallet.reserved_balance,
        participantId,
        auctionId,
        bidId,
        actorId: ownerId,
        reason: "Reservation released after being outbid",
      });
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
  assertIntegerKp(finalPrice, "finalPrice", false);

  await lockWalletsInOrder(tx, [winnerId]);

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
    throw new AppError(
      "Winner wallet settlement failed: insufficient reserved or total KP",
      409,
      ERROR_CODES.INSUFFICIENT_KP
    );
  }

  await insertWalletTransaction(tx, {
    ownerId: winnerId,
    type: "AUCTION_SETTLEMENT",
    amount: -finalPrice,
    previousBalance: wallet.balance + finalPrice,
    newBalance: wallet.balance,
    previousReserved: wallet.reserved_balance + finalPrice,
    newReserved: wallet.reserved_balance,
    participantId,
    auctionId,
    actorId,
    reason: `Auction settlement for acquired participant (${finalPrice} KP)`,
  });

  return wallet;
}

export async function getTeamWalletSummary(teamId: string) {
  const w = await findWalletByOwnerId(teamId);
  if (!w) {
    return {
      teamId,
      initialKp: 0,
      balanceKp: 0,
      reservedKp: 0,
      availableKp: 0,
      spentKp: 0,
      acquiredCount: 0,
    };
  }
  return {
    teamId: w.owner_id,
    initialKp: w.initial_balance,
    balanceKp: w.balance,
    reservedKp: w.reserved_balance,
    availableKp: w.balance - w.reserved_balance,
    spentKp: w.total_spent,
    acquiredCount: w.acquired_count,
  };
}

export async function getTeamTransactionsPaginated(teamId: string, limit: number, offset: number) {
  const { items, total } = await listWalletTransactionsPaginated(teamId, limit, offset);
  return {
    items: items.map((r) => ({
      id: r.id,
      type: r.type,
      amountKp: r.amount,
      balanceBeforeKp: r.previous_balance,
      balanceAfterKp: r.new_balance,
      reservedBeforeKp: r.previous_reserved,
      reservedAfterKp: r.new_reserved,
      reason: r.reason,
      status: r.status,
      createdAt: r.timestamp,
      participant: r.participant_name
        ? { displayName: r.participant_name, participantId: r.participant_code }
        : null,
    })),
    total,
  };
}

export interface WalletReconciliationReport {
  ok: boolean;
  checkedAt: string;
  totalTeams: number;
  mismatchCount: number;
  teams: Array<{
    teamId: string;
    teamName: string;
    initialAllocationKp: number;
    purchasesKp: number;
    refundsKp: number;
    adjustmentsKp: number;
    expectedBalanceKp: number;
    actualBalanceKp: number;
    actualSpentKp: number;
    actualReservedKp: number;
    discrepancyKp: number;
    consistent: boolean;
    issues: string[];
  }>;
}

/**
 * Read-only reconciliation comparing initial allocations, purchases, refunds,
 * manual adjustments, and current wallet balances across all teams.
 */
export async function reconcileWallets(): Promise<WalletReconciliationReport> {
  const [wallets, txs] = await Promise.all([
    listAllWalletsWithOwners(),
    listAllWalletTransactionsForReconciliation(),
  ]);

  const txByOwner = new Map<string, WalletTransactionRow[]>();
  for (const tx of txs) {
    const arr = txByOwner.get(tx.owner_id) ?? [];
    arr.push(tx);
    txByOwner.set(tx.owner_id, arr);
  }

  const teams = wallets.map((w) => {
    const ownerTxs = txByOwner.get(w.owner_id) ?? [];
    let initialAllocationKp = 0;
    let purchasesKp = 0;
    let refundsKp = 0;
    let adjustmentsKp = 0;

    for (const t of ownerTxs) {
      switch (t.type) {
        case "INITIAL_ALLOCATION":
          initialAllocationKp += t.amount;
          break;
        case "AUCTION_SETTLEMENT":
          purchasesKp += Math.abs(t.amount);
          break;
        case "REFUND":
          refundsKp += t.amount;
          break;
        case "ADMIN_ADJUSTMENT":
          adjustmentsKp += t.amount;
          break;
        case "BID_DEDUCTION":
          // Escrow reservation changes reserved_balance, not balance
          break;
      }
    }

    const expectedBalanceKp = initialAllocationKp + adjustmentsKp - purchasesKp;
    const discrepancyKp = w.balance - expectedBalanceKp;
    const issues: string[] = [];

    if (discrepancyKp !== 0) {
      issues.push(`Balance mismatch: expected ${expectedBalanceKp} KP, actual ${w.balance} KP`);
    }
    if (w.total_spent !== purchasesKp) {
      issues.push(`Spent mismatch: expected ${purchasesKp} KP, actual ${w.total_spent} KP`);
    }
    if (w.balance < 0 || w.reserved_balance < 0 || w.reserved_balance > w.balance) {
      issues.push("Wallet invariant violated (negative or over-reserved KP)");
    }

    return {
      teamId: w.owner_id,
      teamName: w.owner_name,
      initialAllocationKp,
      purchasesKp,
      refundsKp,
      adjustmentsKp,
      expectedBalanceKp,
      actualBalanceKp: w.balance,
      actualSpentKp: w.total_spent,
      actualReservedKp: w.reserved_balance,
      discrepancyKp,
      consistent: issues.length === 0,
      issues,
    };
  });

  const mismatchCount = teams.filter((t) => !t.consistent).length;
  return {
    ok: mismatchCount === 0,
    checkedAt: new Date().toISOString(),
    totalTeams: teams.length,
    mismatchCount,
    teams,
  };
}
