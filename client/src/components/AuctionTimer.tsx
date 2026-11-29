import { useEffect, useState } from "react";
import type { AuctionStatus } from "../lib/types";

interface AuctionTimerProps {
  endsAt: string | null;
  status: AuctionStatus;
  pausedRemainingMs: number | null;
}

export function AuctionTimer({ endsAt, status, pausedRemainingMs }: AuctionTimerProps) {
  const [remainingMs, setRemainingMs] = useState<number>(0);

  useEffect(() => {
    if (status === "PAUSED") {
      setRemainingMs(pausedRemainingMs ?? 0);
      return;
    }
    if (status !== "LIVE" || !endsAt) {
      setRemainingMs(0);
      return;
    }

    const update = () => {
      const diff = Math.max(0, new Date(endsAt).getTime() - Date.now());
      setRemainingMs(diff);
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [endsAt, status, pausedRemainingMs]);

  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const formatted = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  const urgent = status === "LIVE" && totalSec <= 10 && totalSec > 0;

  return (
    <div className="flex flex-col items-center">
      <span className="text-xs font-medium text-[var(--text-muted)]">
        {status === "PAUSED" ? "Paused remaining" : "Time remaining"}
      </span>
      <span
        className={`mt-1 font-mono text-4xl font-semibold tracking-tight tabular-nums ${
          urgent ? "text-[var(--status-error)]" : "text-[var(--color-black)]"
        }`}
      >
        {formatted}
      </span>
    </div>
  );
}
