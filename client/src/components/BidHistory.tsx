import type { BidItem } from "../lib/types";
import { Currency } from "./ui/Currency";
import { EmptyState } from "./ui/EmptyState";

export function BidHistory({ bids }: { bids: BidItem[] }) {
  if (bids.length === 0) {
    return <EmptyState title="No bids yet" description="Bids placed on this participant will appear here." />;
  }

  return (
    <div className="divide-y divide-[var(--border-hairline)] rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      {bids.map((b) => (
        <div key={b.id} className="flex items-center justify-between px-4 py-3 text-sm">
          <div>
            <div className="font-medium text-[var(--text-primary)]">
              {b.owner.ownerNumber ? `#${b.owner.ownerNumber} ` : ""}
              {b.owner.name}
            </div>
            <div className="font-mono text-xs text-[var(--text-muted)]">
              {new Date(b.timestamp).toLocaleTimeString()}
            </div>
          </div>
          <Currency amount={b.amount} size="sm" />
        </div>
      ))}
    </div>
  );
}
