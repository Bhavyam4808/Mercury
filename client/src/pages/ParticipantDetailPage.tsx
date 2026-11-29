import { useEffect, useState, useCallback } from "react";
import { useParams } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { AuctionItem, OwnerWalletData, ParticipantItem, PlatformStat } from "../lib/types";
import { ParticipantHeader } from "../components/ParticipantHeader";
import { RatingCard } from "../components/ui/RatingCard";
import { ChartCard } from "../components/ui/ChartCard";
import { RatingGraph } from "../components/ui/RatingGraph";
import { StatCard } from "../components/ui/StatCard";
import { BidPanel } from "../components/BidPanel";
import { AuctionTimer } from "../components/AuctionTimer";
import { Currency } from "../components/ui/Currency";
import { Button } from "../components/ui/Button";
import { LoadingState } from "../components/ui/LoadingState";
import { ErrorState } from "../components/ui/ErrorState";
import { useToast } from "../components/ui/Toast";

export function ParticipantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [participant, setParticipant] = useState<ParticipantItem | null>(null);
  const [stats, setStats] = useState<PlatformStat[]>([]);
  const [auction, setAuction] = useState<AuctionItem | null>(null);
  const [wallet, setWallet] = useState<OwnerWalletData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError("");
    try {
      const res = await api<{
        profile: ParticipantItem;
        stats: PlatformStat[];
        auction: AuctionItem | null;
      }>(`/api/participants/${id}`);
      setParticipant(res.profile);
      setStats(res.stats);
      setAuction(res.auction);

      if (user?.role === "OWNER") {
        const w = await api<{ wallet: OwnerWalletData }>("/api/wallet");
        setWallet(w.wallet);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load profile");
    } finally {
      setLoading(false);
    }
  }, [id, user?.role]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSync = async () => {
    if (!id) return;
    setSyncing(true);
    try {
      await api(`/api/participants/${id}/sync`, { method: "POST" });
      pushToast("Platform sync completed", "success");
      await load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Sync failed", "error");
    } finally {
      setSyncing(false);
    }
  };

  if (loading) return <LoadingState label="Loading participant profile" />;
  if (error || !participant) return <ErrorState message={error || "Not found"} onRetry={load} />;

  const cf = stats.find((s) => s.platform === "CODEFORCES");
  const lc = stats.find((s) => s.platform === "LEETCODE");
  const gh = stats.find((s) => s.platform === "GITHUB");
  const totalSolved = stats.reduce((sum, s) => sum + (s.totalSolved ?? 0), 0);

  return (
    <div className="space-y-6">
      <ParticipantHeader participant={participant} />

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-[var(--text-primary)]">Competitive intelligence</h2>
        {user?.role === "ADMIN" && (
          <Button variant="secondary" size="sm" onClick={handleSync} disabled={syncing}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{syncing ? "Syncing..." : "Sync platforms"}</span>
          </Button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <RatingCard
            key={s.id}
            platform={s.platform}
            handle={s.handle}
            rating={s.currentRating}
            maxRating={s.highestRating}
            rank={s.rank}
            solved={s.totalSolved}
            syncStatus={s.syncStatus}
            errorMessage={s.errorMessage}
            isMockData={s.isMockData}
          />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard
          title="Codeforces rating progression"
          subtitle="Historical contest rating"
          className="lg:col-span-2"
        >
          <RatingGraph data={cf?.ratingHistory ?? []} />
        </ChartCard>

        <div className="space-y-4">
          <StatCard
            label="Cross-platform solved (un-deduplicated sum)"
            value={totalSolved}
            sublabel="Sum of reported platform totals"
          />
          {lc?.difficultyStats && (
            <StatCard
              label="LeetCode difficulty split"
              value={`${lc.difficultyStats.easy ?? 0}E / ${lc.difficultyStats.medium ?? 0}M / ${lc.difficultyStats.hard ?? 0}H`}
            />
          )}
          {gh?.extraStats && (
            <StatCard
              label="GitHub activity"
              value={`${gh.extraStats.publicRepos ?? 0} repos · ${gh.extraStats.totalStars ?? 0} stars`}
              sublabel={(gh.extraStats.languages ?? []).join(", ")}
            />
          )}
        </div>
      </div>

      {auction && auction.status === "LIVE" && user?.role === "OWNER" && (
        <div className="grid gap-4 rounded-[var(--radius-lg)] border border-[var(--color-near-black)] bg-[var(--bg-surface)] p-5 lg:grid-cols-2">
          <div className="flex flex-col justify-between">
            <div>
              <div className="text-xs text-[var(--text-muted)]">Live auction</div>
              <div className="mt-1">
                <Currency amount={auction.currentBid || auction.startingBid} size="xl" />
              </div>
            </div>
            <AuctionTimer
              endsAt={auction.endsAt}
              status={auction.status}
              pausedRemainingMs={auction.pausedRemainingMs}
            />
          </div>
          <BidPanel auction={auction} wallet={wallet} onBidSuccess={load} />
        </div>
      )}
    </div>
  );
}
