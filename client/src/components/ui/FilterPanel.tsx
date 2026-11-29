import type { ReactNode } from "react";

export function FilterPanel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`flex flex-wrap items-center gap-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 ${className}`}
    >
      {children}
    </div>
  );
}
