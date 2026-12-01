import { useEffect, useState, useCallback, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import type { AuctionItem, EventPhase, OwnerInviteItem, OwnerSummary, ParticipantItem } from "../lib/types";
import { CODING_PLATFORMS } from "../lib/platforms";
import { Tabs } from "../components/ui/Tabs";
import { StatCard } from "../components/ui/StatCard";
import { Currency } from "../components/ui/Currency";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { DataTable } from "../components/ui/DataTable";
import { ConfirmationDialog } from "../components/ui/ConfirmationDialog";
import { LoadingState } from "../components/ui/LoadingState";
import { ErrorState } from "../components/ui/ErrorState";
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
  const [ownerInvites, setOwnerInvites] = useState<OwnerInviteItem[]>([]);
  const [participants, setParticipants] = useState<ParticipantItem[]>([]);
  const [audits, setAudits] = useState<AuditItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [resetOpen, setResetOpen] = useState(false);

  const [newOwner, setNewOwner] = useState({ name: "", email: "", password: "", ownerNumber: "1", initialBalance: "25000" });
  const [inviteForm, setInviteForm] = useState({
    emailsText: "",
    ownerName: "",
    ownerNumber: "",
    initialBalance: "25000",
  });
  const [newPlayer, setNewPlayer] = useState({
    name: "",
    email: "",
    codeforcesHandle: "",
    leetcodeHandle: "",
    codechefHandle: "",
    hackerrankHandle: "",
    gfgHandle: "",
    githubUsername: "",
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [ov, au, ow, inv, pa, al] = await Promise.all([
        api<AdminOverview>("/api/admin/overview"),
        api<{ auctions: AuctionItem[] }>("/api/auctions"),
        api<{ items: OwnerSummary[] }>("/api/owners"),
        api<{ items: OwnerInviteItem[] }>("/api/admin/owner-invites"),
        api<{ items: ParticipantItem[] }>("/api/participants?limit=100"),
        api<{ items: AuditItem[] }>("/api/admin/audit-logs?limit=50"),
      ]);
      setOverview(ov);
      setAuctions(au.auctions);
      setOwners(ow.items);
      setOwnerInvites(inv.items);
      setParticipants(pa.items);
      setAudits(al.items);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Unable to load the Admin Console.");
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

  const handleAddOwnerInvites = async (e: FormEvent) => {
    e.preventDefault();
    const emails = inviteForm.emailsText
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (emails.length === 0) {
      pushToast("Enter at least one owner email", "error");
      return;
    }

    try {
      await api("/api/admin/owner-invites", {
        method: "POST",
        body: JSON.stringify({
          emails,
          ownerName: emails.length === 1 ? inviteForm.ownerName : "",
          ownerNumber: emails.length === 1 && inviteForm.ownerNumber ? Number(inviteForm.ownerNumber) : null,
          initialBalance: inviteForm.initialBalance ? Number(inviteForm.initialBalance) : null,
        }),
      });
      setInviteForm({ emailsText: "", ownerName: "", ownerNumber: "", initialBalance: "25000" });
      pushToast(`Registered ${emails.length} owner email(s) for signup`, "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to register owner emails", "error");
    }
  };

  const handleDeleteInvite = async (inviteId: string) => {
    try {
      await api(`/api/admin/owner-invites/${inviteId}`, { method: "DELETE" });
      pushToast("Owner email removed", "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to remove owner email", "error");
    }
  };

  const handleCreatePlayer = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/admin/participants", {
        method: "POST",
        body: JSON.stringify(newPlayer),
      });
      setNewPlayer({
        name: "",
        email: "",
        codeforcesHandle: "",
        leetcodeHandle: "",
        codechefHandle: "",
        hackerrankHandle: "",
        gfgHandle: "",
        githubUsername: "",
      });
      pushToast("Participant created", "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to create participant", "error");
    }
  };

  if (loading) return <LoadingState label="Loading admin console" />;
  if (loadError || !overview) {
    return (
      <ErrorState
        message={loadError || "Admin Console data is unavailable."}
        onRetry={() => void loadAll()}
      />
    );
  }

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
          <form onSubmit={handleCreatePlayer} className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="text-xs font-medium text-[var(--text-primary)]">Add participant manually</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input required placeholder="Full name" value={newPlayer.name} onChange={(e) => setNewPlayer({ ...newPlayer, name: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="email" placeholder="Email" value={newPlayer.email} onChange={(e) => setNewPlayer({ ...newPlayer, email: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              {CODING_PLATFORMS.map((p) => (
                <input
                  key={p.key}
                  placeholder={p.shortLabel + " link or handle"}
                  value={newPlayer[p.key]}
                  onChange={(e) => setNewPlayer({ ...newPlayer, [p.key]: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 font-mono text-xs"
                />
              ))}
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm">Add participant</Button>
            </div>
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
          <form onSubmit={handleAddOwnerInvites} className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div>
              <div className="text-xs font-medium text-[var(--text-primary)]">
                Register Owner Emails (for Owner Sign Up)
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Add one email or multiple comma/newline-separated emails so owners can sign up with their own password on the Sign Up page.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <textarea
                required
                rows={2}
                placeholder="owner1@example.com, owner2@example.com"
                value={inviteForm.emailsText}
                onChange={(e) => setInviteForm({ ...inviteForm, emailsText: e.target.value })}
                className="sm:col-span-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] p-2.5 font-mono text-xs"
              />
              <input
                placeholder="Team name (optional, single email)"
                value={inviteForm.ownerName}
                onChange={(e) => setInviteForm({ ...inviteForm, ownerName: e.target.value })}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  max={10}
                  placeholder="Slot #"
                  value={inviteForm.ownerNumber}
                  onChange={(e) => setInviteForm({ ...inviteForm, ownerNumber: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="number"
                  min={0}
                  placeholder="Initial KP"
                  value={inviteForm.initialBalance}
                  onChange={(e) => setInviteForm({ ...inviteForm, initialBalance: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm">Register owner email(s)</Button>
            </div>
          </form>

          {ownerInvites.length > 0 && (
            <DataTable
              rows={ownerInvites}
              rowKey={(i) => i.id}
              columns={[
                { key: "email", header: "Registered Owner Email", render: (i) => <span className="font-mono text-xs">{i.email}</span> },
                { key: "name", header: "Team / Owner Name", render: (i) => i.claimedUserName || i.ownerName || "—" },
                { key: "slot", header: "Slot #", render: (i) => (i.ownerNumber ? `#${i.ownerNumber}` : "Auto") },
                { key: "kp", header: "Initial KP", align: "right", render: (i) => <Currency amount={i.initialBalance ?? overview.eventSettings.initialOwnerKP} size="sm" /> },
                { key: "status", header: "Signup Status", render: (i) => <Badge tone={i.claimedUserId ? "solid" : "default"}>{i.claimedUserId ? "Signed up" : "Pending signup"}</Badge> },
                {
                  key: "actions",
                  header: "Action",
                  align: "right",
                  render: (i) =>
                    i.claimedUserId ? null : (
                      <Button size="sm" variant="danger" onClick={() => handleDeleteInvite(i.id)}>
                        Remove
                      </Button>
                    ),
                },
              ]}
            />
          )}

          <form onSubmit={handleCreateOwner} className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="text-xs font-medium text-[var(--text-primary)]">Or create owner account directly</div>
            <div className="grid gap-3 sm:grid-cols-6">
              <input required placeholder="Owner name" value={newOwner.name} onChange={(e) => setNewOwner({ ...newOwner, name: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="email" placeholder="Email" value={newOwner.email} onChange={(e) => setNewOwner({ ...newOwner, email: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="password" placeholder="Password" value={newOwner.password} onChange={(e) => setNewOwner({ ...newOwner, password: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="number" min={1} max={10} placeholder="#" value={newOwner.ownerNumber} onChange={(e) => setNewOwner({ ...newOwner, ownerNumber: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="number" min={0} placeholder="Initial KP" value={newOwner.initialBalance} onChange={(e) => setNewOwner({ ...newOwner, initialBalance: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <Button type="submit" size="sm">Create owner</Button>
            </div>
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
