import { ReactNode } from "react";
import { Button } from "./Button";

export function LoadingState({ children = "Loading…" }: { children?: ReactNode }) {
  return <p className="status">{children}</p>;
}

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <p>{children}</p>
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <p className="error" role="alert">
      {message}
      {onRetry ? (
        <>
          {" "}
          <Button variant="text" type="button" onClick={onRetry}>
            Try again
          </Button>
        </>
      ) : null}
    </p>
  );
}
