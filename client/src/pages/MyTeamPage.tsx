import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { StatCard } from "../components/ui/StatCard";
import { Currency } from "../components/ui/Currency";
import { DataTable } from "../components/ui/DataTable";
import { LoadingState } from "../components/ui/LoadingState";
import { ErrorState } from "../components/ui/ErrorState";

interface TeamMember {
  id: string;
  participantId: string;
  displayName: string;
  acquiredPrice: number;
  statsSummary: {
    codeforcesRating: number | null;
    leetcodeRating: number | null;
    totalSolved: number;
  };
}

interface TeamResponse {
  roster: TeamMember[];
  analytics: {
    memberCount: number;
    totalAcquisitionCost: number;
    averageCodeforcesRating: number | null;
    totalSolvedAcrossPlatforms: number;
  };
}

export function MyTeamPage() {
  const { user } = useAuth();
  const [data, setData] = useState<TeamResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadTeam = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      setData(await api<TeamResponse>(`/api/owners/${user.id}/team`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to load your team.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  if (loading) return <LoadingState label="Loading team roster" />;
  if (error || !data) {
    return <ErrorState message={error || "Team data is unavailable."} onRetry={() => void loadTeam()} />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-medium tracking-tight">My Team</h1>
        <p className="text-xs text-[var(--text-muted)]">Acquired participants and team metrics</p>
      </div>

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Acquired players" value={data.analytics.memberCount} />
            <StatCard
              label="Total acquisition cost"
              value={<Currency amount={data.analytics.totalAcquisitionCost} size="lg" />}
            />
            <StatCard
              label="Avg Codeforces rating"
              value={data.analytics.averageCodeforcesRating ?? "—"}
            />
            <StatCard
              label="Total solved (reported)"
              value={data.analytics.totalSolvedAcrossPlatforms}
            />
          </div>

          <DataTable
            rows={data.roster}
            rowKey={(r) => r.id}
            emptyTitle="No players acquired yet"
            emptyDescription="Bid in the live auction ground to build your roster."
            columns={[
              {
                key: "id",
                header: "ID",
                render: (r) => <span className="font-mono text-xs">{r.participantId}</span>,
              },
              {
                key: "name",
                header: "Participant",
                render: (r) => (
                  <Link to={`/players/${r.id}`} className="font-medium hover:underline">
                    {r.displayName}
                  </Link>
                ),
              },
              {
                key: "cf",
                header: "CF Rating",
                align: "right",
                render: (r) => r.statsSummary.codeforcesRating ?? "—",
              },
              {
                key: "lc",
                header: "LC Rating",
                align: "right",
                render: (r) => r.statsSummary.leetcodeRating ?? "—",
              },
              {
                key: "solved",
                header: "Solved",
                align: "right",
                render: (r) => r.statsSummary.totalSolved,
              },
              {
                key: "price",
                header: "Acquired price",
                align: "right",
                render: (r) => <Currency amount={r.acquiredPrice} size="sm" />,
              },
            ]}
          />
        </>
      )}
    </div>
  );
}
