import type { ReactNode } from "react";

interface BadgeProps {
  children: ReactNode;
  tone?: "default" | "solid" | "muted" | "success" | "warning" | "error";
  className?: string;
}

const tones = {
  default: "bg-[var(--color-light-grey)] text-[var(--color-near-black)] border-[var(--color-border-grey)]",
  solid: "bg-[var(--color-near-black)] text-[var(--color-white)] border-[var(--color-near-black)]",
  muted: "bg-[var(--color-white)] text-[var(--color-muted-grey)] border-[var(--color-border-grey)]",
  success: "bg-[var(--status-success-bg)] text-[var(--status-success)] border-[var(--color-border-grey)]",
  warning: "bg-[var(--status-warning-bg)] text-[var(--status-warning)] border-[var(--color-border-grey)]",
  error: "bg-[var(--status-error-bg)] text-[var(--status-error)] border-[var(--color-border-grey)]",
};

export function Badge({ children, tone = "default", className = "" }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border px-2 py-0.5 text-xs font-medium ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
