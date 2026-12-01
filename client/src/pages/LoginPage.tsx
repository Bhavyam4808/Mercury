import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Gavel, ShieldCheck, UserRound, type LucideIcon } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { UserRole } from "../lib/types";
import { Button } from "../components/ui/Button";

const PORTALS: Record<UserRole, { title: string; description: string; icon: LucideIcon }> = {
  PARTICIPANT: {
    title: "Participant",
    description: "Your profile and coding stats",
    icon: UserRound,
  },
  OWNER: {
    title: "Team owner",
    description: "Your team, wallet and bids",
    icon: Gavel,
  },
  ADMIN: {
    title: "Admin",
    description: "Manage the entire event",
    icon: ShieldCheck,
  },
};

const PORTAL_ROLES: UserRole[] = ["PARTICIPANT", "OWNER", "ADMIN"];

function getPortalRole(value: string | null): UserRole {
  switch (value?.toUpperCase()) {
    case "OWNER":
      return "OWNER";
    case "ADMIN":
      return "ADMIN";
    default:
      return "PARTICIPANT";
  }
}

function roleName(role: string): string {
  switch (role) {
    case "ADMIN":
      return "Admin";
    case "OWNER":
      return "Team owner";
    case "PARTICIPANT":
      return "Participant";
    default:
      return "another";
  }
}

export function LoginPage() {
  const { refreshMe } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const portalRole = getPortalRole(searchParams.get("portal"));
  const portal = PORTALS[portalRole];
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const selectPortal = (role: UserRole) => {
    setSearchParams({ portal: role.toLowerCase() }, { replace: true });
    setError("");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await api<{ user: { role: string } }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      if (result.user.role !== portalRole) {
        try {
          await api("/api/auth/logout", { method: "POST" });
        } catch (logoutError) {
          const detail = logoutError instanceof ApiError ? ` ${logoutError.message}` : "";
          setError(
            `This account is for the ${roleName(result.user.role)} portal, but its session could not be cleared. Refresh the page and choose the matching portal.${detail}`
          );
          return;
        }
        setError(
          `This account is for the ${roleName(result.user.role)} portal. Choose that portal and sign in again.`
        );
        return;
      }

      const user = await refreshMe();
      if (!user) {
        setError("Your credentials were accepted, but this browser could not verify the session. Check cookie settings and try again.");
        return;
      }
      navigate(user.role === "ADMIN" ? "/admin" : user.role === "PARTICIPANT" ? "/profile" : "/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] px-4 py-8">
      <div className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-sm sm:p-8">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
          <div>
            <div className="text-lg font-semibold tracking-tight text-[var(--color-black)]">KAIZEN</div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Competitive Intelligence &amp; Auction Arena
            </p>
          </div>
          <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
            Secure access
          </span>
        </div>

        <div className="mt-5">
          <h1 className="text-base font-semibold tracking-tight">Choose your portal</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">Sign in with the account type assigned to you.</p>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label="Choose a sign-in portal">
          {PORTAL_ROLES.map((role) => {
            const option = PORTALS[role];
            const Icon = option.icon;
            const selected = role === portalRole;
            return (
              <button
                key={role}
                type="button"
                aria-pressed={selected}
                onClick={() => selectPortal(role)}
                className={`flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-md)] border p-2 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-near-black)] ${
                  selected
                    ? "border-[var(--color-near-black)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                <span className="text-xs font-semibold">{option.title}</span>
                <span className="text-[10px] leading-tight">{option.description}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-5">
          <h2 className="text-sm font-semibold">Sign in to {portal.title}</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{portal.description}</p>
        </div>

        <div className="mt-4 flex items-center justify-between border-b border-[var(--border-hairline)] pb-3 text-xs">
          <span className="font-medium text-[var(--text-primary)]">Sign in</span>
          {portalRole === "ADMIN" ? (
            <span className="text-[var(--text-muted)]">Admin access is provisioned</span>
          ) : (
            <Link
              to={`/register?portal=${portalRole.toLowerCase()}`}
              className="font-medium text-[var(--text-primary)] underline underline-offset-2"
            >
              Create {portalRole === "OWNER" ? "owner" : "participant"} account
            </Link>
          )}
        </div>

        {portalRole === "ADMIN" && (
          <p className="mt-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] px-3 py-2 text-xs text-[var(--text-muted)]">
            Admin accounts are created through secure provisioning. Public admin sign-up is disabled.
          </p>
        )}
        {portalRole === "OWNER" && (
          <p className="mt-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] px-3 py-2 text-xs text-[var(--text-muted)]">
            Team owner sign-up is available only for email addresses pre-approved by an Admin.
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div role="alert" className="rounded-[var(--radius-md)] border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-xs text-[var(--status-error)]">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-[var(--text-secondary)]">Email</label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-[var(--text-secondary)]">Password</label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
            />
          </div>

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? "Signing in..." : "Sign in"}
          </Button>
        </form>

        <div className="mt-5 border-t border-[var(--border-hairline)] pt-4 text-center text-xs text-[var(--text-muted)]">
          {portalRole === "ADMIN" ? (
            <>Need an administrator account? Contact the platform administrator.</>
          ) : (
            <>
              New to KAIZEN?{" "}
              <Link
                to={`/register?portal=${portalRole.toLowerCase()}`}
                className="font-medium text-[var(--text-primary)] underline underline-offset-2"
              >
                Sign up as {portalRole === "OWNER" ? "a team owner" : "a participant"}
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
