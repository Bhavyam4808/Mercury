import { query, withTransaction } from "../config/db.js";
import { AppError } from "../middleware/error.js";
import { getEventSettings, recordAudit } from "./settingsService.js";
import { reserveBidEscrow, settleWinningBid } from "./walletService.js";
import { emitAuctionEvent } from "../socket.js";

export interface AuctionRow {
  id: string;
  participant_id: string;
  status: "CREATED" | "SCHEDULED" | "LIVE" | "PAUSED" | "COMPLETED" | "CANCELLED";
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
}

export interface BidRow {
  id: string;
  auction_id: string;
  participant_id: string;
  owner_id: string;
  amount: number;
  timestamp: string;
  status: string;
  idempotency_key: string;
}

export async function placeBid(params: {
  auctionId: string;
  ownerId: string;
  amount: number;
  idempotencyKey: string;
}) {
  const { auctionId, ownerId, amount, idempotencyKey } = params;
  if (!idempotencyKey || idempotencyKey.trim().length < 4) {
    throw new AppError("Valid idempotencyKey is required", 400);
  }

  const settings = await getEventSettings();
  if (!settings.auctionEnabled) {
    throw new AppError("Auctions are currently disabled by admin", 403);
  }

  const existingRes = await query<BidRow>(
    "SELECT * FROM bids WHERE auction_id = $1 AND owner_id = $2 AND idempotency_key = $3",
    [auctionId, ownerId, idempotencyKey]
  );
  if (existingRes.rows[0]) {
    const auctionRes = await query<AuctionRow>("SELECT * FROM auctions WHERE id = $1", [auctionId]);
    return { auction: auctionRes.rows[0], bid: existingRes.rows[0], deduplicated: true };
  }

  const txResult = await withTransaction(async (tx) => {
    const auctionRes = await tx.query<AuctionRow>(
      "SELECT * FROM auctions WHERE id = $1 FOR UPDATE",
      [auctionId]
    );
    const auction = auctionRes.rows[0];
    if (!auction) throw new AppError("Auction not found", 404);
    if (auction.status !== "LIVE") {
      throw new AppError(`Auction is ${auction.status}, bidding is closed`, 400);
    }

    const now = new Date();
    if (!auction.ends_at || now >= new Date(auction.ends_at)) {
      throw new AppError("Auction deadline has expired", 400);
    }

    const partRes = await tx.query<{ auction_status: string }>(
      "SELECT auction_status FROM participant_profiles WHERE id = $1",
      [auction.participant_id]
    );
    const participant = partRes.rows[0];
    if (!participant || participant.auction_status === "SOLD" || participant.auction_status === "WITHDRAWN") {
      throw new AppError("Participant is not eligible for bidding", 400);
    }

    const minRequired =
      auction.current_bidder_id === null
        ? auction.starting_bid
        : auction.current_bid + auction.minimum_increment;

    if (amount < minRequired) {
      throw new AppError(`Bid must be at least ${minRequired} KP`, 400);
    }

    const previousBidderId = auction.current_bidder_id;
    const previousBidAmount = auction.current_bid;

    if (previousBidderId) {
      await tx.query(
        "UPDATE bids SET status = 'OUTBID' WHERE auction_id = $1 AND status = 'ACCEPTED'",
        [auction.id]
      );
    }

    const bidRes = await tx.query<BidRow>(
      `INSERT INTO bids (auction_id, participant_id, owner_id, amount, status, idempotency_key)
       VALUES ($1, $2, $3, $4, 'ACCEPTED', $5)
       RETURNING *`,
      [auction.id, auction.participant_id, ownerId, amount, idempotencyKey]
    );
    const bid = bidRes.rows[0];

    await reserveBidEscrow({
      tx,
      ownerId,
      bidAmount: amount,
      previousBidderId,
      previousBidAmount,
      participantId: auction.participant_id,
      auctionId: auction.id,
      bidId: bid.id,
    });

    let nextEndsAt = new Date(auction.ends_at);
    let extended = false;
    if (settings.antiSnipingSettings.enabled) {
      const remainingMs = nextEndsAt.getTime() - now.getTime();
      if (remainingMs <= settings.antiSnipingSettings.windowSeconds * 1000) {
        nextEndsAt = new Date(
          nextEndsAt.getTime() + settings.antiSnipingSettings.extensionSeconds * 1000
        );
        extended = true;
      }
    }

    const updatedAuctionRes = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET current_bid = $1, current_bidder_id = $2, ends_at = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [amount, ownerId, nextEndsAt.toISOString(), auction.id]
    );

    return {
      auction: updatedAuctionRes.rows[0],
      bid,
      previousBidderId,
      extended,
    };
  });

  const { rows: bidderRows } = await query<{ name: string; owner_number: number | null }>(
    "SELECT name, owner_number FROM users WHERE id = $1",
    [ownerId]
  );
  const bidder = bidderRows[0];

  emitAuctionEvent("auction:bid", {
    auctionId: txResult.auction.id,
    participantId: txResult.auction.participant_id,
    currentBid: txResult.auction.current_bid,
    currentBidderId: ownerId,
    currentBidderName: bidder?.name ?? "Owner",
    currentBidderNumber: bidder?.owner_number ?? null,
    endsAt: txResult.auction.ends_at,
    extended: txResult.extended,
    bid: {
      id: txResult.bid.id,
      amount: txResult.bid.amount,
      ownerId,
      ownerName: bidder?.name ?? "Owner",
      ownerNumber: bidder?.owner_number ?? null,
      timestamp: txResult.bid.timestamp,
    },
  });

  emitAuctionEvent("activity:event", {
    type: "BID_PLACED",
    message: `${bidder?.name ?? "Owner"} bid ${amount} KP`,
    auctionId: txResult.auction.id,
    timestamp: new Date().toISOString(),
  });

  if (txResult.previousBidderId && txResult.previousBidderId !== ownerId) {
    emitAuctionEvent("wallet:update", { ownerId: txResult.previousBidderId });
  }
  emitAuctionEvent("wallet:update", { ownerId });
  emitAuctionEvent("leaderboard:update", {});

  return { auction: txResult.auction, bid: txResult.bid, deduplicated: false };
}

export async function closeAuction(auctionId: string, actorId: string | null) {
  const txResult = await withTransaction(async (tx) => {
    const auctionRes = await tx.query<AuctionRow>(
      "SELECT * FROM auctions WHERE id = $1 FOR UPDATE",
      [auctionId]
    );
    const auction = auctionRes.rows[0];
    if (!auction) throw new AppError("Auction not found", 404);
    if (auction.status === "COMPLETED" || auction.status === "CANCELLED") {
      return { auction, soldToName: null as string | null };
    }

    let soldToName: string | null = null;
    if (auction.current_bidder_id && auction.current_bid > 0) {
      const winnerRes = await tx.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [
        auction.current_bidder_id,
      ]);
      soldToName = winnerRes.rows[0]?.name ?? "Owner";

      await settleWinningBid({
        tx,
        winnerId: auction.current_bidder_id,
        finalPrice: auction.current_bid,
        participantId: auction.participant_id,
        auctionId: auction.id,
        actorId: actorId ?? auction.current_bidder_id,
      });

      await tx.query(
        "UPDATE bids SET status = 'WON' WHERE auction_id = $1 AND owner_id = $2 AND status = 'ACCEPTED'",
        [auction.id, auction.current_bidder_id]
      );

      await tx.query(
        `UPDATE participant_profiles
         SET auction_status = 'SOLD', owner_id = $1, acquired_price = $2, updated_at = NOW()
         WHERE id = $3`,
        [auction.current_bidder_id, auction.current_bid, auction.participant_id]
      );

      const updated = await tx.query<AuctionRow>(
        `UPDATE auctions
         SET status = 'COMPLETED', winner_id = $1, final_price = $2, paused_remaining_ms = NULL, updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [auction.current_bidder_id, auction.current_bid, auction.id]
      );
      return { auction: updated.rows[0], soldToName };
    }

    await tx.query(
      "UPDATE participant_profiles SET auction_status = 'UNSOLD', updated_at = NOW() WHERE id = $1",
      [auction.participant_id]
    );
    const updated = await tx.query<AuctionRow>(
      `UPDATE auctions
       SET status = 'COMPLETED', paused_remaining_ms = NULL, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [auction.id]
    );
    return { auction: updated.rows[0], soldToName: null };
  });

  const finalAuction = txResult.auction;
  await recordAudit("AUCTION_CLOSED", actorId, "Auction", finalAuction.id, {
    winnerId: finalAuction.winner_id,
    finalPrice: finalAuction.final_price,
  });

  emitAuctionEvent("auction:closed", {
    auctionId: finalAuction.id,
    participantId: finalAuction.participant_id,
    status: finalAuction.status,
    winnerId: finalAuction.winner_id,
    winnerName: txResult.soldToName,
    finalPrice: finalAuction.final_price,
  });
  emitAuctionEvent("activity:event", {
    type: finalAuction.winner_id ? "PARTICIPANT_ACQUIRED" : "AUCTION_ENDED",
    message: finalAuction.winner_id
      ? `Acquired by ${txResult.soldToName} for ${finalAuction.final_price} KP`
      : "Auction ended with no bids (UNSOLD)",
    auctionId: finalAuction.id,
    timestamp: new Date().toISOString(),
  });
  if (finalAuction.winner_id) {
    emitAuctionEvent("wallet:update", { ownerId: finalAuction.winner_id });
  }
  emitAuctionEvent("leaderboard:update", {});

  return finalAuction;
}

export function startAuctionDeadlineTicker(): NodeJS.Timeout {
  return setInterval(async () => {
    try {
      const { rows } = await query<{ id: string }>(
        "SELECT id FROM auctions WHERE status = 'LIVE' AND ends_at <= NOW()"
      );
      for (const a of rows) {
        await closeAuction(a.id, null);
      }
    } catch (err) {
      console.error("Auction ticker error:", err);
    }
  }, 1000);
}
