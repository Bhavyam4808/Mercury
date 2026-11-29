import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import type { ParticipantItem } from "../lib/types";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Currency } from "./ui/Currency";

interface ParticipantCardProps {
  participant: ParticipantItem;
  canBid?: boolean;
}

export function ParticipantCard({ participant, canBid = false }: ParticipantCardProps) {
  const cf = participant.statsSummary?.codeforcesRating;
  const lc = participant.statsSummary?.leetcodeRating;
  const cc = participant.statsSummary?.codechefRating;
  const solved = participant.statsSummary?.totalSolved ?? 0;

  return (
    <div className="flex flex-col justify-between rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            {participant.avatar ? (
              <img
                src={participant.avatar}
                alt={participant.displayName}
                className="h-10 w-10 rounded-full border border-[var(--border-hairline)] object-cover grayscale"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] font-mono text-xs font-medium">
                {participant.displayName.slice(0, 2)}
              </div>
            )}
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-[var(--text-primary)]">
                  {participant.displayName}
                </span>
                {participant.profileVerified && (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--text-primary)]" strokeWidth={1.5} />
                )}
              </div>
              <div className="font-mono text-xs text-[var(--text-muted)]">
                {participant.participantId}
              </div>
            </div>
          </div>
          <Badge tone={participant.auctionStatus === "LIVE" ? "solid" : "default"}>
            {participant.auctionStatus}
          </Badge>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--border-hairline)] pt-3 text-xs">
          <div>
            <span className="text-[var(--text-muted)]">Codeforces</span>
            <div className="mt-0.5 font-mono font-medium tabular-nums">{cf ?? "—"}</div>
          </div>
          <div>
            <span className="text-[var(--text-muted)]">LeetCode</span>
            <div className="mt-0.5 font-mono font-medium tabular-nums">{lc ?? "—"}</div>
          </div>
          <div>
            <span className="text-[var(--text-muted)]">CodeChef</span>
            <div className="mt-0.5 font-mono font-medium tabular-nums">{cc ?? "—"}</div>
          </div>
          <div>
            <span className="text-[var(--text-muted)]">Solved</span>
            <div className="mt-0.5 font-mono font-medium tabular-nums">{solved}</div>
          </div>
        </div>

        {participant.activeAuction && (
          <div className="mt-3 flex items-center justify-between rounded-[var(--radius-sm)] bg-[var(--bg-surface-secondary)] px-3 py-2 text-xs">
            <span className="text-[var(--text-muted)]">Current bid</span>
            <Currency
              amount={participant.activeAuction.currentBid || participant.activeAuction.startingBid}
              size="sm"
            />
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center gap-2 border-t border-[var(--border-hairline)] pt-3">
        <Link to={`/players/${participant.id}`} className="flex-1">
          <Button variant="secondary" size="sm" className="w-full">
            View profile
          </Button>
        </Link>
        {canBid && participant.auctionStatus === "LIVE" && (
          <Link to="/auction">
            <Button variant="primary" size="sm">
              Bid
            </Button>
          </Link>
        )}
      </div>
    </div>
  );
}
