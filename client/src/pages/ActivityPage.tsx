import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { BidItem } from "../lib/types";
import { DataTable } from "../components/ui/DataTable";
import { Currency } from "../components/ui/Currency";
import { Badge } from "../components/ui/Badge";
import { LoadingState } from "../components/ui/LoadingState";

export function ActivityPage() {
  const [items, setItems] = useState<BidItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ items: BidItem[] }>("/api/auctions/activity/recent")
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <LoadingState label="Loading auction activity" />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-medium tracking-tight">Activity</h1>
        <p className="text-xs text-[var(--text-muted)]">Recent validated bids across the arena</p>
      </div>

      <DataTable
        rows={items}
        rowKey={(r) => r.id}
        emptyTitle="No auction activity yet"
        columns={[
          {
            key: "time",
            header: "Time",
            render: (r) => (
              <span className="font-mono text-xs text-[var(--text-muted)]">
                {new Date(r.timestamp).toLocaleString()}
              </span>
            ),
          },
          {
            key: "owner",
            header: "Owner",
            render: (r) => (
              <span className="font-medium">
                #{r.owner.ownerNumber ?? ""} {r.owner.name}
              </span>
            ),
          },
          {
            key: "player",
            header: "Participant",
            render: (r) =>
              r.participant ? `${r.participant.participantId} · ${r.participant.displayName}` : "—",
          },
          {
            key: "status",
            header: "Status",
            render: (r) => <Badge>{r.status}</Badge>,
          },
          {
            key: "amount",
            header: "Bid",
            align: "right",
            render: (r) => <Currency amount={r.amount} size="sm" />,
          },
        ]}
      />
    </div>
  );
}
