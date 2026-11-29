import { useEffect, useState, useCallback, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import type { AuctionItem, EventPhase, OwnerSummary, ParticipantItem } from "../lib/types";
import { Tabs } from "../components/ui/Tabs";
import { StatCard } from "../components/ui/StatCard";
import { Currency } from "../components/ui/Currency";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { DataTable } from "../components/ui/DataTable";
import { ConfirmationDialog } from "../components/ui/ConfirmationDialog";
import { LoadingState } from "../components/ui/LoadingState";
import { useToast } from "../components/ui/Toast";

interface AdminOverview {
  totalParticipants: number;
  soldParticipants: number;
  availableParticipants: number;
  totalOwners: number;
  activeAuctions: number;
  totalAllocatedKP: number;
  totalReservedKP: number;
  totalSpentKP: number;
  eventSettings: {
    eventName: string;
    eventStatus: EventPhase;
    auctionEnabled: boolean;
    initialOwnerKP: number;
    defaultStartingBid: number;
    minimumIncrement: number;
    auctionDurationSeconds: number;
    antiSnipingSettings: { enabled: boolean; windowSeconds: number; extensionSeconds: number };
  };
}

interface AuditItem {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  actor_name: string | null;
  timestamp: string;
}

export function AdminPage() {
  const { pushToast } = useToast();
  const [tab, setTab] = useState("overview");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [auctions, setAuctions] = useState<AuctionItem[]>([]);
  const [owners, setOwners] = useState<OwnerSummary[]>([]);
  const [participants, setParticipants] = useState<ParticipantItem[]>([]);
  const [audits, setAudits] = useState<AuditItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [resetOpen, setResetOpen] = useState(false);

  const [newOwner, setNewOwner] = useState({ name: "", email: "", password: "", ownerNumber: "1", initialBalance: "25000" });
  const [newPlayer, setNewPlayer] = useState({ name: "", email: "", codeforcesHandle: "", leetcodeHandle: "" });

  const loadAll = useCallback(async () => {
    try {
      const [ov, au, ow, pa, al] = await Promise.all([
        api<AdminOverview>("/api/admin/overview"),
        api<{ auctions: AuctionItem[] }>("/api/auctions"),
        api<{ items: OwnerSummary[] }>("/api/owners"),
        api<{ items: ParticipantItem[] }>("/api/participants?limit=100"),
        api<{ items: AuditItem[] }>("/api/admin/audit-logs?limit=50"),
      ]);
      setOverview(ov);
      setAuctions(au.auctions);
      setOwners(ow.items);
      setParticipants(pa.items);
      setAudits(al.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const actionCall = async (path: string, body?: Record<string, unknown>, msg = "Done") => {
    try {
      await api(path, { method: "POST", body: body ? JSON.stringify(body) : undefined });
      pushToast(msg, "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Action failed", "error");
    }
  };

  const handleCreateOwner = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/admin/owners", {
        method: "POST",
        body: JSON.stringify({
          name: newOwner.name,
          email: newOwner.email,
          password: newOwner.password,
          ownerNumber: Number(newOwner.ownerNumber),
          initialBalance: Number(newOwner.initialBalance),
        }),
      });
      setNewOwner({ name: "", email: "", password: "", ownerNumber: "1", initialBalance: "25000" });
      pushToast("Owner created", "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to create owner", "error");
    }
  };

  const handleCreatePlayer = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/admin/participants", {
        method: "POST",
        body: JSON.stringify(newPlayer),
      });
      setNewPlayer({ name: "", email: "", codeforcesHandle: "", leetcodeHandle: "" });
      pushToast("Participant created", "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to create participant", "error");
    }
  };

  if (loading || !overview) return <LoadingState label="Loading admin console" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight">Admin Console</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Event phase: <strong className="text-[var(--text-primary)]">{overview.eventSettings.eventStatus}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => actionCall("/api/admin/auction/start", {}, "Auction started")}>
            Start next
          </Button>
          <Button variant="secondary" size="sm" onClick={() => actionCall("/api/admin/auction/pause", {}, "Auction paused")}>
            Pause
          </Button>
          <Button variant="secondary" size="sm" onClick={() => actionCall("/api/admin/auction/resume", {}, "Auction resumed")}>
            Resume
          </Button>
          <Button variant="secondary" size="sm" onClick={() => actionCall("/api/admin/auction/close", {}, "Auction closed")}>
            Close active
          </Button>
        </div>
      </div>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "auctions", label: "Auctions" },
          { id: "participants", label: "Participants" },
          { id: "owners", label: "Owners" },
          { id: "settings", label: "Event & Settings" },
          { id: "audit", label: "Audit Logs" },
        ]}
      />

      {tab === "overview" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Participants" value={overview.totalParticipants} sublabel={`${overview.soldParticipants} sold · ${overview.availableParticipants} available`} />
          <StatCard label="Active owners" value={overview.totalOwners} sublabel={`${overview.activeAuctions} active auctions`} />
          <StatCard label="Total KP allocated" value={<Currency amount={overview.totalAllocatedKP} size="lg" />} />
          <StatCard label="KP reserved / spent" value={<Currency amount={overview.totalSpentKP} size="lg" />} sublabel={`Reserved: ${overview.totalReservedKP.toLocaleString()} KP`} />
        </div>
      )}

      {tab === "auctions" && (
        <DataTable
          rows={auctions}
          rowKey={(a) => a.id}
          columns={[
            { key: "order", header: "#", render: (a) => <span className="font-mono text-xs">{a.queueOrder}</span> },
            { key: "player", header: "Participant", render: (a) => `${a.participant.participantId} · ${a.participant.displayName}` },
            { key: "status", header: "Status", render: (a) => <Badge tone={a.status === "LIVE" ? "solid" : "default"}>{a.status}</Badge> },
            { key: "bid", header: "Current / Final", align: "right", render: (a) => <Currency amount={a.finalPrice ?? (a.currentBid || a.startingBid)} size="sm" /> },
            {
              key: "actions",
              header: "Controls",
              align: "right",
              render: (a) => (
                <div className="flex justify-end gap-2">
                  {(a.status === "SCHEDULED" || a.status === "CREATED") && (
                    <Button size="sm" onClick={() => actionCall("/api/admin/auction/start", { auctionId: a.id }, "Auction started")}>
                      Start
                    </Button>
                  )}
                  {(a.status === "LIVE" || a.status === "PAUSED") && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => actionCall("/api/admin/auction/close", { auctionId: a.id }, "Auction settled")}>
                        Close
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => actionCall("/api/admin/auction/cancel", { auctionId: a.id }, "Auction cancelled")}>
                        Cancel
                      </Button>
                    </>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {tab === "participants" && (
        <div className="space-y-6">
          <form onSubmit={handleCreatePlayer} className="grid gap-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-5">
            <input required placeholder="Name" value={newPlayer.name} onChange={(e) => setNewPlayer({ ...newPlayer, name: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <input required type="email" placeholder="Email" value={newPlayer.email} onChange={(e) => setNewPlayer({ ...newPlayer, email: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <input placeholder="CF handle" value={newPlayer.codeforcesHandle} onChange={(e) => setNewPlayer({ ...newPlayer, codeforcesHandle: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <input placeholder="LC handle" value={newPlayer.leetcodeHandle} onChange={(e) => setNewPlayer({ ...newPlayer, leetcodeHandle: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <Button type="submit" size="sm">Add participant</Button>
          </form>

          <DataTable
            rows={participants}
            rowKey={(p) => p.id}
            columns={[
              { key: "id", header: "ID", render: (p) => <span className="font-mono text-xs">{p.participantId}</span> },
              { key: "name", header: "Name", render: (p) => p.displayName },
              { key: "verified", header: "Verified", render: (p) => <Badge>{p.profileVerified ? "Verified" : "Pending"}</Badge> },
              { key: "status", header: "Status", render: (p) => <Badge>{p.auctionStatus}</Badge> },
              {
                key: "actions",
                header: "Actions",
                align: "right",
                render: (p) => (
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={() => actionCall(`/api/admin/participants/${p.id}/verify`, { verified: !p.profileVerified }, "Verification updated")}>
                      {p.profileVerified ? "Unverify" : "Verify"}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => actionCall(`/api/participants/${p.id}/sync`, {}, "Platform stats synced")}>
                      Sync
                    </Button>
                    {p.auctionStatus === "AVAILABLE" && (
                      <Button size="sm" onClick={() => actionCall("/api/admin/auction/create", { participantId: p.id }, "Added to auction queue")}>
                        Queue
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === "owners" && (
        <div className="space-y-6">
          <form onSubmit={handleCreateOwner} className="grid gap-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-6">
            <input required placeholder="Owner name" value={newOwner.name} onChange={(e) => setNewOwner({ ...newOwner, name: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <input required type="email" placeholder="Email" value={newOwner.email} onChange={(e) => setNewOwner({ ...newOwner, email: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <input required type="password" placeholder="Password" value={newOwner.password} onChange={(e) => setNewOwner({ ...newOwner, password: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <input required type="number" min={1} max={10} placeholder="#" value={newOwner.ownerNumber} onChange={(e) => setNewOwner({ ...newOwner, ownerNumber: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <input required type="number" min={0} placeholder="Initial KP" value={newOwner.initialBalance} onChange={(e) => setNewOwner({ ...newOwner, initialBalance: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
            <Button type="submit" size="sm">Create owner</Button>
          </form>

          <DataTable
            rows={owners}
            rowKey={(o) => o.id}
            columns={[
              { key: "num", header: "#", render: (o) => <span className="font-mono text-xs">#{o.ownerNumber}</span> },
              { key: "name", header: "Name", render: (o) => o.name },
              { key: "avail", header: "Available", align: "right", render: (o) => <Currency amount={o.availableBalance} size="sm" /> },
              { key: "res", header: "Reserved", align: "right", render: (o) => <Currency amount={o.reservedBalance} size="sm" /> },
              { key: "spent", header: "Spent", align: "right", render: (o) => <Currency amount={o.totalSpent} size="sm" /> },
              { key: "acq", header: "Players", align: "right", render: (o) => o.acquiredCount },
            ]}
          />
        </div>
      )}

      {tab === "settings" && (
        <div className="space-y-6 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div>
            <h2 className="text-sm font-medium">Event phase</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {(["REGISTRATION", "PROFILE_VERIFICATION", "AUCTION_PREPARATION", "LIVE_AUCTION", "COMPLETED"] as EventPhase[]).map((phase) => (
                <Button
                  key={phase}
                  size="sm"
                  variant={overview.eventSettings.eventStatus === phase ? "primary" : "secondary"}
                  onClick={() => actionCall("/api/admin/event-settings", { eventStatus: phase }, `Phase set to ${phase}`)}
                >
                  {phase}
                </Button>
              ))}
            </div>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-5">
            <h2 className="text-sm font-medium text-[var(--status-error)]">Danger zone</h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Resetting clears all bids, auctions, and wallet transactions and restores initial owner balances.
            </p>
            <Button variant="danger" size="sm" className="mt-3" onClick={() => setResetOpen(true)}>
              Reset event data
            </Button>
          </div>
        </div>
      )}

      {tab === "audit" && (
        <DataTable
          rows={audits}
          rowKey={(a) => a.id}
          columns={[
            { key: "time", header: "Time", render: (a) => <span className="font-mono text-xs text-[var(--text-muted)]">{new Date(a.timestamp).toLocaleString()}</span> },
            { key: "action", header: "Action", render: (a) => <Badge>{a.action}</Badge> },
            { key: "actor", header: "Actor", render: (a) => a.actor_name ?? "System" },
            { key: "entity", header: "Entity", render: (a) => <span className="font-mono text-xs">{a.entity_type} · {a.entity_id.slice(0, 8)}</span> },
          ]}
        />
      )}

      <ConfirmationDialog
        open={resetOpen}
        title="Confirm event reset"
        message="This will erase all auctions, bids, and transaction history and restore initial KP balances. Proceed?"
        confirmLabel="Reset event"
        danger
        onCancel={() => setResetOpen(false)}
        onConfirm={async () => {
          setResetOpen(false);
          await actionCall("/api/admin/reset", { confirmText: "RESET KAIZEN EVENT" }, "Event reset complete");
        }}
      />
    </div>
  );
}
