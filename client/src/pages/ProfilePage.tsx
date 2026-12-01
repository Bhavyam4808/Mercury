import { useEffect, useState, type FormEvent, type ChangeEvent } from "react";
import { Upload, RefreshCw, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { CODING_PLATFORMS, getPlatformProfileUrl } from "../lib/platforms";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { useToast } from "../components/ui/Toast";
import { EmptyState } from "../components/ui/EmptyState";

export function ProfilePage() {
  const { profile, user, refreshMe } = useAuth();
  const { pushToast } = useToast();
  const [form, setForm] = useState({
    displayName: "",
    bio: "",
    codeforcesHandle: "",
    codechefHandle: "",
    leetcodeHandle: "",
    hackerrankHandle: "",
    gfgHandle: "",
    githubUsername: "",
  });
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (profile) {
      setForm({
        displayName: profile.displayName ?? "",
        bio: profile.bio ?? "",
        codeforcesHandle: profile.codeforcesHandle ?? "",
        codechefHandle: profile.codechefHandle ?? "",
        leetcodeHandle: profile.leetcodeHandle ?? "",
        hackerrankHandle: profile.hackerrankHandle ?? "",
        gfgHandle: profile.gfgHandle ?? "",
        githubUsername: profile.githubUsername ?? "",
      });
    }
  }, [profile]);

  if (!profile) {
    return (
      <div className="mx-auto max-w-2xl">
        <EmptyState
          title="Participant profile unavailable"
          description="Your account is signed in, but no participant profile is linked to it. Ask an Admin to verify your registration."
          action={
            <Link
              to="/dashboard"
              className="text-xs font-medium text-[var(--text-primary)] underline underline-offset-2"
            >
              Return to dashboard
            </Link>
          }
        />
      </div>
    );
  }

  const displayName = profile.displayName?.trim() || user?.name || "Participant";

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api(`/api/participants/${profile.id}`, {
        method: "PUT",
        body: JSON.stringify(form),
      });
      await refreshMe();
      pushToast("Profile updated", "success");
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Update failed", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      await api(`/api/participants/${profile.id}/sync`, { method: "POST" });
      pushToast("Platform sync completed", "success");
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Sync failed", "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("avatar", file);
      const base = import.meta.env.VITE_API_URL ?? "";
      const res = await fetch(`${base}/api/participants/${profile.id}/avatar`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? "Upload failed");
      await refreshMe();
      pushToast("Avatar uploaded to Cloudinary", "success");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Avatar upload failed", "error");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight">My Participant Profile</h1>
          <p className="font-mono text-xs text-[var(--text-muted)]">{profile.participantId}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge>{profile.profileVerified ? "Verified" : "Unverified"}</Badge>
          <Badge>{profile.auctionStatus}</Badge>
        </div>
      </div>

      <div className="flex items-center gap-4 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        {profile.avatar ? (
          <img
            src={profile.avatar}
            alt={displayName}
            className="h-14 w-14 rounded-full border border-[var(--border-hairline)] object-cover grayscale"
          />
        ) : (
          <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] font-mono text-sm">
            {displayName.slice(0, 2)}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium hover:bg-[var(--bg-surface-secondary)]">
            <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{uploading ? "Uploading..." : "Upload avatar (Cloudinary)"}</span>
            <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
          </label>
          <Button variant="secondary" size="sm" onClick={handleSync} disabled={syncing}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{syncing ? "Syncing..." : "Sync coding stats"}</span>
          </Button>
        </div>
      </div>

      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
      >
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)]">Display name</label>
          <input
            type="text"
            required
            value={form.displayName}
            onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)]">Bio</label>
          <textarea
            rows={3}
            value={form.bio}
            onChange={(e) => setForm({ ...form, bio: e.target.value })}
            className="mt-1 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] p-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {CODING_PLATFORMS.map((p) => {
            const val = form[p.key];
            const url = getPlatformProfileUrl(val, p.platform);
            return (
              <div key={p.key}>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    {p.label}
                  </label>
                  {url && (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-primary)] underline"
                    >
                      <span>Open</span>
                      <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                    </a>
                  )}
                </div>
                <input
                  type="text"
                  value={val}
                  placeholder={p.placeholder}
                  onChange={(e) => setForm({ ...form, [p.key]: e.target.value })}
                  className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 font-mono text-xs focus:border-[var(--color-near-black)] focus:outline-none"
                />
              </div>
            );
          })}
        </div>

        <div className="flex justify-end pt-2">
          <Button type="submit" disabled={saving}>
            {saving ? "Saving..." : "Save changes"}
          </Button>
        </div>
      </form>
    </div>
  );
}
