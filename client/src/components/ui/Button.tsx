import type { ButtonHTMLAttributes } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

const variants = {
  primary:
    "bg-[var(--color-near-black)] text-[var(--color-white)] border border-[var(--color-near-black)] hover:bg-[var(--color-black)] disabled:opacity-40",
  secondary:
    "bg-[var(--color-white)] text-[var(--color-near-black)] border border-[var(--color-border-grey)] hover:bg-[var(--color-light-grey)] disabled:opacity-40",
  ghost:
    "bg-transparent text-[var(--color-dark-grey)] border border-transparent hover:bg-[var(--color-light-grey)] disabled:opacity-40",
  danger:
    "bg-[var(--color-white)] text-[var(--status-error)] border border-[var(--status-error)] hover:bg-[var(--status-error-bg)] disabled:opacity-40",
};

const sizes = {
  sm: "h-8 px-3 text-xs",
  md: "h-9 px-4 text-sm",
  lg: "h-11 px-5 text-sm",
};

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-md)] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-near-black)] ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    />
  );
}
