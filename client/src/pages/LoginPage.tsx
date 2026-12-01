import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button } from "../components/ui/Button";

export function LoginPage() {
  const { refreshMe } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      await refreshMe();
      navigate("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] px-4">
      <div className="w-full max-w-sm rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
        <div className="border-b border-[var(--border-hairline)] pb-4">
          <div className="text-lg font-semibold tracking-tight text-[var(--color-black)]">KAIZEN</div>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Competitive Intelligence &amp; Auction Arena
          </p>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] p-1 text-xs font-medium">
          <span className="rounded-[var(--radius-sm)] bg-[var(--bg-surface)] py-1.5 text-center text-[var(--text-primary)]">
            Sign in
          </span>
          <Link
            to="/register"
            className="rounded-[var(--radius-sm)] py-1.5 text-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Sign up
          </Link>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-xs text-[var(--status-error)]">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">Password</label>
            <input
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

        <div className="mt-4 border-t border-[var(--border-hairline)] pt-4 text-center text-xs text-[var(--text-muted)]">
          New to KAIZEN?{" "}
          <Link to="/register" className="font-medium text-[var(--text-primary)] underline">
            Create Participant or Owner account
          </Link>
        </div>
      </div>
    </div>
  );
}
