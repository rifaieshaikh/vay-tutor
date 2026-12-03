import { ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./legacy";
import { requestDiscard } from "./unsaved";

export function Dialog({
  title,
  onClose,
  dirty = false,
  children,
  size = "compact",
}: {
  title: string;
  onClose: () => void;
  dirty?: boolean;
  children: ReactNode;
  size?: "compact" | "sheet-view";
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const dirtyRef = useRef(dirty);
  closeRef.current = onClose;
  dirtyRef.current = dirty;

  async function requestClose() {
    if (!(await requestDiscard(dirtyRef.current))) return;
    closeRef.current();
  }

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = panelRef.current;
    const fields = node
      ? [...node.querySelectorAll<HTMLElement>("button, input, select, textarea")].filter((item) => !item.hasAttribute("disabled"))
      : [];
    (fields.find((item) => item.matches("input:not([type=file]), textarea, select")) || fields[0] || node)?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (document.querySelector("[role='alertdialog']")) return;
        event.preventDefault();
        void requestClose();
        return;
      }
      if (event.key !== "Tab" || !node) return;
      const items = [...node.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href]")].filter(
        (item) => !item.hasAttribute("disabled"),
      );
      if (!items.length) return;
      const active = document.activeElement;
      const inside = active instanceof Node && node.contains(active);
      const first = items[0];
      const last = items[items.length - 1];
      if (!inside || (event.shiftKey && active === first) || (!event.shiftKey && active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    const backdrop = node?.parentElement;
    const hidden: HTMLElement[] = [];
    if (backdrop?.parentElement) {
      for (const child of backdrop.parentElement.children) {
        if (child !== backdrop && child instanceof HTMLElement) {
          child.inert = true;
          hidden.push(child);
        }
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      for (const item of hidden) item.inert = false;
      previous?.focus();
    };
  }, []);

  return createPortal(
    <div className="modal-backdrop" onMouseDown={() => void requestClose()}>
      <div
        className={`modal ${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={panelRef}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="modal-close"
            aria-label="Close"
            title="Close"
            onClick={() => void requestClose()}
          >
            <Icon name="clear" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** @deprecated Prefer Dialog — kept for existing imports during migration. */
export const StudentDialog = Dialog;
