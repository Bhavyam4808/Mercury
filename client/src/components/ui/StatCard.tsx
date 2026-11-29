import type { ReactNode } from "react";

interface StatCardProps {
  label: string;
  value: ReactNode;
  sublabel?: string;
  className?: string;
}

export function StatCard({ label, value, sublabel, className = "" }: StatCardProps) {
  return (
    <div
      className={`rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 ${className}`}
    >
      <div className="text-xs font-medium text-[var(--text-muted)]">{label}</div>
      <div className="mt-2 text-2xl font-medium tracking-tight text-[var(--text-primary)] tabular-nums">
        {value}
      </div>
      {sublabel && <div className="mt-1 text-xs text-[var(--text-muted)]">{sublabel}</div>}
    </div>
  );
}
