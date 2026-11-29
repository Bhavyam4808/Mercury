import { useEffect, useState } from "react";
import type { AuctionItem, OwnerWalletData } from "../lib/types";
import { api, ApiError } from "../lib/api";
import { Button } from "./ui/Button";
import { Currency } from "./ui/Currency";
import { useToast } from "./ui/Toast";

interface BidPanelProps {
  auction: AuctionItem;
  wallet: OwnerWalletData | null;
  onBidSuccess?: () => void;
}

export function BidPanel({ auction, wallet, onBidSuccess }: BidPanelProps) {
  const { pushToast } = useToast();
  const minNext =
    auction.currentBidder === null
      ? auction.startingBid
      : auction.currentBid + auction.minimumIncrement;

  const [amount, setAmount] = useState<string>(String(minNext));
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setAmount(String(minNext));
  }, [minNext]);

  const numericAmount = Number(amount) || 0;
  const isLive = auction.status === "LIVE";
  const available = wallet?.availableBalance ?? 0;

  const submitBid = async (bidValue: number) => {
    if (!isLive) return;
    if (bidValue < minNext) {
      pushToast(`Minimum valid bid is ${minNext} KP`, "error");
      return;
    }
    if (wallet && bidValue > available && auction.currentBidder?.id !== wallet.ownerId) {
      pushToast("Insufficient available KP balance", "error");
      return;
    }

    setSubmitting(true);
    try {
      const idempotencyKey =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;

      await api(`/api/auctions/${auction.id}/bid`, {
        method: "POST",
        body: JSON.stringify({ amount: bidValue, idempotencyKey }),
      });
      pushToast(`Bid placed: ${bidValue} KP`, "success");
      onBidSuccess?.();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to place bid", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
        <span>Minimum next bid</span>
        <Currency amount={minNext} size="sm" />
      </div>

      {wallet && (
        <div className="mt-2 flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>Your available KP</span>
          <Currency amount={available} size="sm" />
        </div>
      )}

      <div className="mt-4 flex gap-2">
        {[0, auction.minimumIncrement, auction.minimumIncrement * 3].map((step) => {
          const val = minNext + step;
          return (
            <Button
              key={step}
              variant="secondary"
              size="sm"
              className="flex-1 font-mono tabular-nums"
              disabled={!isLive || submitting}
              onClick={() => submitBid(val)}
            >
              +{step === 0 ? "Min" : step}
            </Button>
          );
        })}
      </div>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submitBid(numericAmount);
        }}
      >
        <input
          type="number"
          min={minNext}
          step={1}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          disabled={!isLive || submitting}
          aria-label="Bid amount in KP"
          className="h-10 flex-1 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 font-mono text-sm tabular-nums focus:border-[var(--color-near-black)] focus:outline-none"
        />
        <Button type="submit" size="lg" disabled={!isLive || submitting}>
          {submitting ? "Bidding..." : "Place bid"}
        </Button>
      </form>
    </div>
  );
}
