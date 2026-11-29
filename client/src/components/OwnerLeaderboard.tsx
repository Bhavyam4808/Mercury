import type { OwnerSummary } from "../lib/types";
import { Currency } from "./ui/Currency";

export function OwnerLeaderboard({ owners }: { owners: OwnerSummary[] }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-medium text-[var(--text-muted)]">
        Owner leaderboard
      </div>
      <div className="divide-y divide-[var(--border-hairline)]">
        {owners.map((owner) => (
          <div key={owner.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
            <div className="min-w-0">
              <div className="truncate font-medium text-[var(--text-primary)]">
                <span className="mr-1.5 font-mono text-[var(--text-muted)]">
                  #{owner.ownerNumber}
                </span>
                {owner.name}
              </div>
              <div className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                {owner.acquiredCount} players · Spent {owner.totalSpent.toLocaleString()} KP
              </div>
            </div>
            <Currency amount={owner.availableBalance} size="sm" />
          </div>
        ))}
      </div>
    </div>
  );
}
