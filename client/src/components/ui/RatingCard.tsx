import { ExternalLink } from "lucide-react";
import { getPlatformProfileUrl } from "../../lib/platforms";
import { Badge } from "./Badge";

interface RatingCardProps {
  platform: string;
  handle: string;
  rating: number | null;
  maxRating?: number | null;
  rank?: string;
  solved?: number | null;
  syncStatus: string;
  errorMessage?: string;
  isMockData?: boolean;
}

export function RatingCard({
  platform,
  handle,
  rating,
  maxRating,
  rank,
  solved,
  syncStatus,
  errorMessage,
  isMockData,
}: RatingCardProps) {
  const unavailable = syncStatus === "UNAVAILABLE" || syncStatus === "ERROR";
  const profileUrl = getPlatformProfileUrl(handle, platform);

  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-[var(--text-primary)]">{platform}</span>
        <div className="flex items-center gap-1.5">
          {isMockData && <Badge tone="muted">Sample data</Badge>}
          <Badge tone={unavailable ? "muted" : "default"}>{syncStatus}</Badge>
        </div>
      </div>

      <div className="mt-1 font-mono text-xs text-[var(--text-muted)]">
        {profileUrl ? (
          <a
            href={profileUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[var(--text-primary)] underline"
          >
            <span>@{handle}</span>
            <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
          </a>
        ) : handle ? (
          `@${handle}`
        ) : (
          "No handle linked"
        )}
      </div>

      {unavailable ? (
        <p className="mt-4 text-xs text-[var(--text-muted)]">
          {errorMessage || "Platform data unavailable."}
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--border-hairline)] pt-3">
          <div>
            <div className="text-xs text-[var(--text-muted)]">Rating</div>
            <div className="font-mono text-lg font-medium tabular-nums">
              {rating ?? "—"}
            </div>
          </div>
          <div>
            <div className="text-xs text-[var(--text-muted)]">Peak / Rank</div>
            <div className="font-mono text-sm font-medium tabular-nums">
              {maxRating ?? "—"} {rank ? `(${rank})` : ""}
            </div>
          </div>
          {solved !== null && solved !== undefined && (
            <div className="col-span-2">
              <div className="text-xs text-[var(--text-muted)]">Solved</div>
              <div className="font-mono text-sm font-medium tabular-nums">{solved}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
