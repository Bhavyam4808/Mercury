import type { ReactNode } from "react";

interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] px-6 py-10 text-center">
      <div className="text-sm font-medium text-[var(--text-primary)]">{title}</div>
      {description && <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
