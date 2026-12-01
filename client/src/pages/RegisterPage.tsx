import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { CODING_PLATFORMS } from "../lib/platforms";
import { Button } from "../components/ui/Button";

type SignupRole = "PARTICIPANT" | "OWNER";

export function RegisterPage() {
  const { refreshMe } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [role, setRole] = useState<SignupRole>(
    searchParams.get("portal")?.toUpperCase() === "OWNER" ? "OWNER" : "PARTICIPANT"
  );
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    codeforcesHandle: "",
    leetcodeHandle: "",
    codechefHandle: "",
    hackerrankHandle: "",
    gfgHandle: "",
    githubUsername: "",
  });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const payload =
        role === "OWNER"
          ? { role, name: form.name, email: form.email, password: form.password }
          : { role, ...form };

      await api("/api/auth/register", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const user = await refreshMe();
      if (!user) {
        setError("Your account was created, but this browser could not verify the session. Sign in to continue.");
        return;
      }
      navigate(user.role === "OWNER" ? "/dashboard" : "/profile");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Registration failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] px-4 py-8">
      <div className="w-full max-w-lg rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
        <div className="border-b border-[var(--border-hairline)] pb-4">
          <div className="text-lg font-semibold tracking-tight text-[var(--color-black)]">KAIZEN</div>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Create an account for the Competitive Intelligence &amp; Auction Arena
          </p>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] p-1 text-xs font-medium">
          <Link
            to={`/login?portal=${role.toLowerCase()}`}
            className="rounded-[var(--radius-sm)] py-1.5 text-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Sign in
          </Link>
          <span className="rounded-[var(--radius-sm)] bg-[var(--bg-surface)] py-1.5 text-center text-[var(--text-primary)]">
            Sign up
          </span>
        </div>

        <div className="mt-4">
          <div className="text-xs font-medium text-[var(--text-secondary)]">Account type</div>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              variant={role === "PARTICIPANT" ? "primary" : "secondary"}
              onClick={() => {
                setRole("PARTICIPANT");
                setSearchParams({ portal: "participant" }, { replace: true });
                setError("");
              }}
            >
              Participant
            </Button>
            <Button
              type="button"
              size="sm"
              variant={role === "OWNER" ? "primary" : "secondary"}
              onClick={() => {
                setRole("OWNER");
                setSearchParams({ portal: "owner" }, { replace: true });
                setError("");
              }}
            >
              Team Owner
            </Button>
          </div>
          {role === "OWNER" && (
            <p className="mt-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] px-3 py-2 text-xs text-[var(--text-muted)]">
              Owner signup requires your email to be pre-registered by an Admin. Your wallet and team slot are activated automatically.
            </p>
          )}
          <p className="mt-2 text-xs text-[var(--text-muted)]">
            Admin sign-up is restricted.{" "}
            <Link to="/admin/login" className="font-medium text-[var(--text-primary)] underline underline-offset-2">
              Admin sign in
            </Link>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {error && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-xs text-[var(--status-error)]">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              {role === "OWNER" ? "Owner / Team name" : "Full name"}
            </label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={role === "OWNER" ? "e.g. Apex Syndicate" : "Your full name"}
              className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">Email</label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="you@example.com"
              className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Password (min 8 chars)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
            />
          </div>

          {role === "PARTICIPANT" && (
            <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
              <div className="text-xs font-medium text-[var(--text-primary)]">
                Coding profile links / handles
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {CODING_PLATFORMS.map((p) => (
                  <div key={p.key}>
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                      {p.shortLabel}
                    </label>
                    <input
                      type="text"
                      value={form[p.key]}
                      onChange={(e) => setForm({ ...form, [p.key]: e.target.value })}
                      placeholder={p.placeholder}
                      className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 font-mono text-xs focus:border-[var(--color-near-black)] focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <Button type="submit" className="mt-2 w-full" disabled={submitting}>
            {submitting
              ? "Creating account..."
              : role === "OWNER"
              ? "Complete Owner sign up"
              : "Create Participant account"}
          </Button>
        </form>

        <div className="mt-4 border-t border-[var(--border-hairline)] pt-4 text-center text-xs text-[var(--text-muted)]">
          Already registered?{" "}
          <Link to={`/login?portal=${role.toLowerCase()}`} className="font-medium text-[var(--text-primary)] underline">
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
