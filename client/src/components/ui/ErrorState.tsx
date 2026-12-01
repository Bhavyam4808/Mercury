import { AlertCircle } from "lucide-react";
import { Button } from "./Button";

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--status-error-bg)] px-6 py-8 text-center"
    >
      <AlertCircle className="h-5 w-5 text-[var(--status-error)]" strokeWidth={1.5} />
      <p className="mt-2 text-sm text-[var(--status-error)]">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
