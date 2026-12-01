import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type {
  AuctionItem,
  BidItem,
  OwnerSummary,
  OwnerWalletData,
  PlatformStat,
} from "../lib/types";
import { AuctionTimer } from "../components/AuctionTimer";
import { AuctionStatusBadge } from "../components/AuctionStatus";
import { BidPanel } from "../components/BidPanel";
import { BidHistory } from "../components/BidHistory";
import { OwnerLeaderboard } from "../components/OwnerLeaderboard";
import { Currency } from "../components/ui/Currency";
import { ChartCard } from "../components/ui/ChartCard";
import { RatingGraph } from "../components/ui/RatingGraph";
import { Badge } from "../components/ui/Badge";
import { LoadingState } from "../components/ui/LoadingState";
import { ErrorState } from "../components/ui/ErrorState";
import { EmptyState } from "../components/ui/EmptyState";

interface ActivityEvent {
  type: string;
  message: string;
  timestamp: string;
}

export function AuctionGroundPage() {
  const { user, socket } = useAuth();
  const [auctions, setAuctions] = useState<AuctionItem[]>([]);
  const [liveAuction, setLiveAuction] = useState<AuctionItem | null>(null);
  const [liveStats, setLiveStats] = useState<PlatformStat[]>([]);
  const [bids, setBids] = useState<BidItem[]>([]);
  const [owners, setOwners] = useState<OwnerSummary[]>([]);
  const [wallet, setWallet] = useState<OwnerWalletData | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const loadAll = useCallback(async () => {
    setLoadError("");
    try {
      const [aRes, oRes] = await Promise.all([
        api<{ auctions: AuctionItem[]; liveAuction: AuctionItem | null; liveStats: PlatformStat[] }>(
          "/api/auctions"
        ),
        api<{ items: OwnerSummary[] }>("/api/owners"),
      ]);
      setAuctions(aRes.auctions);
      setLiveAuction(aRes.liveAuction);
      setLiveStats(aRes.liveStats);
      setOwners(oRes.items);

      if (aRes.liveAuction) {
        const bRes = await api<{ items: BidItem[] }>(`/api/auctions/${aRes.liveAuction.id}/bids`);
        setBids(bRes.items);
      } else {
        setBids([]);
      }

      if (user?.role === "OWNER") {
        const wRes = await api<{ wallet: OwnerWalletData }>("/api/wallet");
        setWallet(wRes.wallet);
      }
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Unable to load the auction ground.");
    } finally {
      setLoading(false);
    }
  }, [user?.role]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!socket) return;

    const onBid = (payload: {
      auctionId: string;
      currentBid: number;
      currentBidderId: string;
      currentBidderName: string;
      currentBidderNumber: number | null;
      endsAt: string | null;
      bid: BidItem;
    }) => {
      setLiveAuction((prev) =>
        prev && prev.id === payload.auctionId
          ? {
              ...prev,
              currentBid: payload.currentBid,
              endsAt: payload.endsAt,
              currentBidder: {
                id: payload.currentBidderId,
                name: payload.currentBidderName,
                ownerNumber: payload.currentBidderNumber,
              },
            }
          : prev
      );
      setBids((prev) => [payload.bid, ...prev.filter((b) => b.id !== payload.bid.id)].slice(0, 50));
    };

    const onState = () => {
      loadAll();
    };

    const onClosed = () => {
      loadAll();
    };

    const onLeaderboard = async () => {
      const oRes = await api<{ items: OwnerSummary[] }>("/api/owners");
      setOwners(oRes.items);
    };

    const onWallet = async (payload: { ownerId: string }) => {
      if (user?.id === payload.ownerId && user?.role === "OWNER") {
        const wRes = await api<{ wallet: OwnerWalletData }>("/api/wallet");
        setWallet(wRes.wallet);
      }
    };

    const onActivity = (ev: ActivityEvent) => {
      setActivity((prev) => [ev, ...prev].slice(0, 20));
    };

    socket.on("auction:bid", onBid);
    socket.on("auction:state", onState);
    socket.on("auction:closed", onClosed);
    socket.on("leaderboard:update", onLeaderboard);
    socket.on("wallet:update", onWallet);
    socket.on("activity:event", onActivity);
    socket.on("connect", loadAll);

    return () => {
      socket.off("auction:bid", onBid);
      socket.off("auction:state", onState);
      socket.off("auction:closed", onClosed);
      socket.off("leaderboard:update", onLeaderboard);
      socket.off("wallet:update", onWallet);
      socket.off("activity:event", onActivity);
      socket.off("connect", loadAll);
    };
  }, [socket, loadAll, user?.id, user?.role]);

  if (loading) return <LoadingState label="Entering live auction ground" />;
  if (loadError) {
    return (
      <ErrorState
        message={loadError}
        onRetry={() => {
          setLoading(true);
          void loadAll();
        }}
      />
    );
  }

  const cf = liveStats.find((s) => s.platform === "CODEFORCES");
  const lc = liveStats.find((s) => s.platform === "LEETCODE");
  const cc = liveStats.find((s) => s.platform === "CODECHEF");
  const totalSolved = liveStats.reduce((sum, s) => sum + (s.totalSolved ?? 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-medium tracking-tight">Live Auction Ground</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Real-time server-authoritative bidding arena
          </p>
        </div>
        {liveAuction && <AuctionStatusBadge status={liveAuction.status} />}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* LEFT SECTION: Participant Profile & Stats */}
        <div className="space-y-4 lg:col-span-4">
          {liveAuction ? (
            <>
              <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                <div className="flex items-center gap-3">
                  {liveAuction.participant.avatar ? (
                    <img
                      src={liveAuction.participant.avatar}
                      alt={liveAuction.participant.displayName}
                      className="h-12 w-12 rounded-full border border-[var(--border-hairline)] object-cover grayscale"
                    />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] font-mono text-sm font-medium">
                      {liveAuction.participant.displayName.slice(0, 2)}
                    </div>
                  )}
                  <div>
                    <Link
                      to={`/players/${liveAuction.participant.id}`}
                      className="text-base font-medium text-[var(--text-primary)] hover:underline"
                    >
                      {liveAuction.participant.displayName}
                    </Link>
                    <div className="font-mono text-xs text-[var(--text-muted)]">
                      {liveAuction.participant.participantId}
                    </div>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--border-hairline)] pt-4 text-xs">
                  <div>
                    <span className="text-[var(--text-muted)]">Codeforces</span>
                    <div className="font-mono text-sm font-medium tabular-nums">
                      {cf?.currentRating ?? "—"}
                    </div>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">LeetCode</span>
                    <div className="font-mono text-sm font-medium tabular-nums">
                      {lc?.currentRating ?? "—"}
                    </div>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">CodeChef</span>
                    <div className="font-mono text-sm font-medium tabular-nums">
                      {cc?.currentRating ?? "—"}
                    </div>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">Total solved</span>
                    <div className="font-mono text-sm font-medium tabular-nums">{totalSolved}</div>
                  </div>
                </div>
              </div>

              <ChartCard title="Rating progression" subtitle="Codeforces history">
                <RatingGraph data={cf?.ratingHistory ?? []} height={180} />
              </ChartCard>
            </>
          ) : (
            <EmptyState
              title="No active participant"
              description="Waiting for the administrator to start the next auction round."
            />
          )}
        </div>

        {/* CENTER SECTION: Timer, Current Bid, Bidding Controls, Bid History */}
        <div className="space-y-4 lg:col-span-5">
          {liveAuction ? (
            <>
              <div className="rounded-[var(--radius-lg)] border border-[var(--color-near-black)] bg-[var(--bg-surface)] p-6 text-center">
                <AuctionTimer
                  endsAt={liveAuction.endsAt}
                  status={liveAuction.status}
                  pausedRemainingMs={liveAuction.pausedRemainingMs}
                />

                <div className="mt-6 border-t border-[var(--border-hairline)] pt-5">
                  <div className="text-xs font-medium text-[var(--text-muted)]">
                    {liveAuction.currentBidder ? "Current highest bid" : "Starting bid"}
                  </div>
                  <div className="mt-1">
                    <Currency
                      amount={liveAuction.currentBid || liveAuction.startingBid}
                      size="xl"
                      className="text-4xl"
                    />
                  </div>
                  <div className="mt-2 text-xs text-[var(--text-secondary)]">
                    {liveAuction.currentBidder
                      ? `Highest bidder: #${liveAuction.currentBidder.ownerNumber ?? ""} ${liveAuction.currentBidder.name}`
                      : "No bids placed yet"}
                  </div>
                </div>
              </div>

              {user?.role === "OWNER" && (
                <BidPanel auction={liveAuction} wallet={wallet} onBidSuccess={loadAll} />
              )}

              <div>
                <h2 className="mb-2 text-xs font-medium text-[var(--text-muted)]">Bid history</h2>
                <BidHistory bids={bids} />
              </div>
            </>
          ) : (
            <EmptyState
              title="Auction floor is idle"
              description="The admin can start or advance the queue from the Admin panel."
            />
          )}
        </div>

        {/* RIGHT SECTION: Owner Leaderboard, Activity Stream, Queue */}
        <div className="space-y-4 lg:col-span-3">
          <OwnerLeaderboard owners={owners} />

          <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-medium text-[var(--text-muted)]">
              Live activity
            </div>
            <div className="max-h-48 divide-y divide-[var(--border-hairline)] overflow-y-auto">
              {activity.length === 0 ? (
                <div className="px-4 py-4 text-xs text-[var(--text-muted)]">
                  Listening for live events...
                </div>
              ) : (
                activity.map((ev, idx) => (
                  <div key={idx} className="px-4 py-2 text-xs">
                    <div className="text-[var(--text-primary)]">{ev.message}</div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)]">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-xs font-medium text-[var(--text-muted)]">
              Auction queue ({auctions.length})
            </div>
            <div className="max-h-60 divide-y divide-[var(--border-hairline)] overflow-y-auto">
              {auctions.map((a) => (
                <div key={a.id} className="flex items-center justify-between px-4 py-2 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="font-mono text-[var(--text-muted)] mr-1.5">
                      {a.participant.participantId}
                    </span>
                    <span className="text-[var(--text-primary)]">{a.participant.displayName}</span>
                  </div>
                  <Badge tone={a.status === "LIVE" ? "solid" : "default"}>{a.status}</Badge>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
