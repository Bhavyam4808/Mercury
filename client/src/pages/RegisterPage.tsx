import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button } from "../components/ui/Button";

export function RegisterPage() {
  const { refreshMe } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    codeforcesHandle: "",
    leetcodeHandle: "",
    codechefHandle: "",
    githubUsername: "",
  });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await api("/api/auth/register", {
        method: "POST",
        body: JSON.stringify(form),
      });
      await refreshMe();
      navigate("/profile");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Registration failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] px-4 py-8">
      <div className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
        <div className="border-b border-[var(--border-hairline)] pb-4">
          <div className="text-lg font-semibold tracking-tight text-[var(--color-black)]">
            Participant Registration
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Create your KAIZEN competitive profile
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3">
          {error && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-xs text-[var(--status-error)]">
              {error}
            </div>
          )}

          {[
            { key: "name", label: "Full name", type: "text", required: true },
            { key: "email", label: "Email", type: "email", required: true },
            { key: "password", label: "Password (min 8 chars)", type: "password", required: true },
            { key: "codeforcesHandle", label: "Codeforces handle", type: "text", required: false },
            { key: "leetcodeHandle", label: "LeetCode username", type: "text", required: false },
            { key: "codechefHandle", label: "CodeChef handle", type: "text", required: false },
            { key: "githubUsername", label: "GitHub username", type: "text", required: false },
          ].map((f) => (
            <div key={f.key}>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                {f.label}
              </label>
              <input
                type={f.type}
                required={f.required}
                value={form[f.key as keyof typeof form]}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
              />
            </div>
          ))}

          <Button type="submit" className="mt-2 w-full" disabled={submitting}>
            {submitting ? "Creating profile..." : "Create participant account"}
          </Button>
        </form>

        <div className="mt-4 border-t border-[var(--border-hairline)] pt-4 text-center text-xs text-[var(--text-muted)]">
          Already registered?{" "}
          <Link to="/login" className="font-medium text-[var(--text-primary)] underline">
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
