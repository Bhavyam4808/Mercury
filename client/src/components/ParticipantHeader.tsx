import { CheckCircle2, ExternalLink } from "lucide-react";
import type { ParticipantItem } from "../lib/types";
import { CODING_PLATFORMS, getPlatformProfileUrl } from "../lib/platforms";
import { Badge } from "./ui/Badge";

export function ParticipantHeader({ participant }: { participant: ParticipantItem }) {
  const links = CODING_PLATFORMS.map((p) => {
    const handle = participant[p.key];
    const url = participant.platformLinks?.[p.platform] ?? getPlatformProfileUrl(handle, p.platform);
    return url ? { label: p.shortLabel, url, handle } : null;
  }).filter((item): item is { label: string; url: string; handle: string | undefined } => Boolean(item));

  return (
    <div className="flex flex-col justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:flex-row sm:items-center">
      <div className="flex items-center gap-4">
        {participant.avatar ? (
          <img
            src={participant.avatar}
            alt={participant.displayName}
            className="h-14 w-14 rounded-full border border-[var(--border-hairline)] object-cover grayscale"
          />
        ) : (
          <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] font-mono text-base font-medium">
            {participant.displayName.slice(0, 2)}
          </div>
        )}
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
              {participant.displayName}
            </h1>
            {participant.profileVerified && (
              <Badge tone="default">
                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Verified</span>
              </Badge>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
            <span className="font-mono">{participant.participantId}</span>
            {participant.ownerId && (
              <span>
                Owner: <strong className="font-medium text-[var(--text-primary)]">{participant.ownerId.name}</strong>
              </span>
            )}
          </div>
          {participant.bio && (
            <p className="mt-2 max-w-2xl text-sm text-[var(--text-secondary)]">{participant.bio}</p>
          )}
          {links.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {links.map((item) => (
                <a
                  key={item.label}
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--color-near-black)]"
                >
                  <span>{item.label}</span>
                  <ExternalLink className="h-3 w-3 text-[var(--text-muted)]" strokeWidth={1.5} />
                </a>
              ))}
            </div>
          )}
        </div>
      </div>

      <Badge tone={participant.auctionStatus === "LIVE" ? "solid" : "default"}>
        {participant.auctionStatus}
      </Badge>
    </div>
  );
}
