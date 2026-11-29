import type { OwnerWalletData } from "../lib/types";
import { Currency } from "./ui/Currency";

export function WalletCard({ wallet }: { wallet: OwnerWalletData }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--text-muted)]">Available KP balance</span>
        <span className="font-mono text-xs text-[var(--text-muted)]">
          {wallet.acquiredCount} acquired
        </span>
      </div>
      <div className="mt-2">
        <Currency amount={wallet.availableBalance} size="xl" />
      </div>

      <div className="mt-4 grid grid-cols-3 gap-3 border-t border-[var(--border-hairline)] pt-4">
        <div>
          <div className="text-xs text-[var(--text-muted)]">Reserved</div>
          <div className="mt-0.5">
            <Currency amount={wallet.reservedBalance} size="sm" />
          </div>
        </div>
        <div>
          <div className="text-xs text-[var(--text-muted)]">Spent</div>
          <div className="mt-0.5">
            <Currency amount={wallet.totalSpent} size="sm" />
          </div>
        </div>
        <div>
          <div className="text-xs text-[var(--text-muted)]">Initial</div>
          <div className="mt-0.5">
            <Currency amount={wallet.initialBalance} size="sm" />
          </div>
        </div>
      </div>
    </div>
  );
}
