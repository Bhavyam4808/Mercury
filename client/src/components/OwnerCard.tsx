import type { OwnerSummary } from "../lib/types";
import { Currency } from "./ui/Currency";
import { Badge } from "./ui/Badge";

export function OwnerCard({ owner }: { owner: OwnerSummary }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs text-[var(--text-muted)]">Owner #{owner.ownerNumber}</span>
        <Badge tone={owner.isActive ? "default" : "muted"}>
          {owner.isActive ? "Active" : "Inactive"}
        </Badge>
      </div>
      <div className="mt-1 text-sm font-medium text-[var(--text-primary)]">{owner.name}</div>
      <div className="mt-3 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3 text-xs">
        <span className="text-[var(--text-muted)]">Available</span>
        <Currency amount={owner.availableBalance} size="sm" />
      </div>
      <div className="mt-1 flex items-center justify-between text-xs">
        <span className="text-[var(--text-muted)]">Acquired</span>
        <span className="font-mono tabular-nums">{owner.acquiredCount}</span>
      </div>
    </div>
  );
}
