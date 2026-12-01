import { query, type DbClient } from "../config/db.js";

export type WalletTxType =
  | "INITIAL_ALLOCATION"
  | "BID_DEDUCTION"
  | "REFUND"
  | "ADMIN_ADJUSTMENT"
  | "AUCTION_SETTLEMENT";

export interface WalletRow {
  id: string;
  owner_id: string;
  initial_balance: number;
  balance: number;
  reserved_balance: number;
  total_spent: number;
  acquired_count: number;
  updated_at: string;
}

export interface WalletTransactionRow {
  id: string;
  owner_id: string;
  type: WalletTxType;
  amount: number;
  previous_balance: number;
  new_balance: number;
  previous_reserved: number;
  new_reserved: number;
  participant_id: string | null;
  auction_id: string | null;
  bid_id: string | null;
  actor_id: string;
  reason: string;
  status: string;
  timestamp: string;
  participant_name?: string | null;
  participant_code?: string | null;
}

export function formatIdempotentReason(reason: string, idempotencyKey?: string): string {
  if (!idempotencyKey) return reason;
  return `${reason} [idempotency:${idempotencyKey}]`;
}

export async function findWalletByOwnerId(
  ownerId: string,
  client?: DbClient
): Promise<WalletRow | null> {
  const exec = client ?? { query };
  const { rows } = await exec.query<WalletRow>(
    "SELECT * FROM owner_wallets WHERE owner_id = $1",
    [ownerId]
  );
  return rows[0] ?? null;
}

/**
 * Locks wallet rows in deterministic ascending UUID order (`FOR UPDATE`)
 * to prevent deadlocks when multiple wallets participate in one transaction.
 * Lock order convention: always lock `auctions` row first, then `owner_wallets` sorted by `owner_id` ASC.
 */
export async function lockWalletsInOrder(
  tx: DbClient,
  ownerIds: string[]
): Promise<Map<string, WalletRow>> {
  const uniqueSorted = Array.from(new Set(ownerIds)).sort();
  const locked = new Map<string, WalletRow>();
  for (const id of uniqueSorted) {
    const { rows } = await tx.query<WalletRow>(
      "SELECT * FROM owner_wallets WHERE owner_id = $1 FOR UPDATE",
      [id]
    );
    if (rows[0]) {
      locked.set(id, rows[0]);
    }
  }
  return locked;
}

export async function findTxByIdempotencyTag(
  tx: DbClient,
  ownerId: string,
  idempotencyKey: string
): Promise<WalletTransactionRow | null> {
  const { rows } = await tx.query<WalletTransactionRow>(
    `SELECT * FROM wallet_transactions
     WHERE owner_id = $1 AND reason LIKE $2
     ORDER BY timestamp DESC
     LIMIT 1`,
    [ownerId, `%[idempotency:${idempotencyKey}]`]
  );
  return rows[0] ?? null;
}

export async function insertWallet(
  tx: DbClient,
  ownerId: string,
  initialBalance: number
): Promise<WalletRow> {
  const { rows } = await tx.query<WalletRow>(
    `INSERT INTO owner_wallets (owner_id, initial_balance, balance, reserved_balance, total_spent, acquired_count)
     VALUES ($1, $2, $2, 0, 0, 0)
     RETURNING *`,
    [ownerId, initialBalance]
  );
  return rows[0];
}

export async function insertWalletTransaction(
  tx: DbClient,
  params: {
    ownerId: string;
    type: WalletTxType;
    amount: number;
    previousBalance: number;
    newBalance: number;
    previousReserved: number;
    newReserved: number;
    participantId?: string | null;
    auctionId?: string | null;
    bidId?: string | null;
    actorId: string;
    reason: string;
  }
): Promise<WalletTransactionRow> {
  const { rows } = await tx.query<WalletTransactionRow>(
    `INSERT INTO wallet_transactions (
       owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved,
       participant_id, auction_id, bid_id, actor_id, reason, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'COMPLETED')
     RETURNING *`,
    [
      params.ownerId,
      params.type,
      params.amount,
      params.previousBalance,
      params.newBalance,
      params.previousReserved,
      params.newReserved,
      params.participantId ?? null,
      params.auctionId ?? null,
      params.bidId ?? null,
      params.actorId,
      params.reason,
    ]
  );
  return rows[0];
}

export async function listWalletTransactionsPaginated(
  ownerId: string,
  limit: number,
  offset: number
): Promise<{ items: WalletTransactionRow[]; total: number }> {
  const [itemsRes, countRes] = await Promise.all([
    query<WalletTransactionRow>(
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

  return {
    items: itemsRes.rows,
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

export async function listAllWalletsWithOwners(): Promise<
  Array<WalletRow & { owner_name: string; owner_email: string }>
> {
  const { rows } = await query<WalletRow & { owner_name: string; owner_email: string }>(
    `SELECT w.*, u.name AS owner_name, u.email AS owner_email
     FROM owner_wallets w
     JOIN users u ON u.id = w.owner_id
     ORDER BY u.owner_number ASC NULLS LAST, w.owner_id ASC`
  );
  return rows;
}

export async function listAllWalletTransactionsForReconciliation(): Promise<WalletTransactionRow[]> {
  const { rows } = await query<WalletTransactionRow>(
    "SELECT * FROM wallet_transactions ORDER BY timestamp ASC"
  );
  return rows;
}
