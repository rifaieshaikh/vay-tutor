import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "./Button";

export type ConfirmRequest = {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  resolve: (ok: boolean) => void;
};

let listener: ((request: ConfirmRequest | null) => void) | null = null;
let pending: ConfirmRequest | null = null;

export function subscribeConfirm(next: (request: ConfirmRequest | null) => void) {
  listener = next;
  if (pending) next(pending);
  return () => {
    if (listener === next) listener = null;
  };
}

export function askConfirm(options: Omit<ConfirmRequest, "resolve">): Promise<boolean> {
  return new Promise((resolve) => {
    if (!listener) {
      resolve(window.confirm(options.message));
      return;
    }
    pending = { ...options, resolve };
    listener(pending);
  });
}

export function ConfirmHost() {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);

  useEffect(() => subscribeConfirm(setRequest), []);

  useEffect(() => {
    if (!request) return;
    const node = panelRef.current;
    node?.querySelector<HTMLButtonElement>("button[data-confirm]")?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [request]);

  function finish(ok: boolean) {
    if (!request) return;
    pending = null;
    setRequest(null);
    request.resolve(ok);
  }

  if (!request) return null;

  return createPortal(
    <div className="modal-backdrop" onMouseDown={() => finish(false)}>
      <div
        className="modal compact"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-body`}
        ref={panelRef}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id={titleId}>{request.title}</h2>
        </div>
        <p id={`${titleId}-body`}>{request.message}</p>
        <div className="dialog-actions">
          <Button variant="secondary" type="button" onClick={() => finish(false)}>
            {request.cancelLabel || "Cancel"}
          </Button>
          <Button
            variant={request.destructive ? "destructive" : "primary"}
            type="button"
            data-confirm=""
            onClick={() => finish(true)}
          >
            {request.confirmLabel || "Confirm"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
