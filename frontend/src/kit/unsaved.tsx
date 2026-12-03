import { useEffect } from "react";
import { askConfirm } from "./ConfirmDialog";

/** Async discard prompt for in-app navigation and dialogs. Native confirm is used only when ConfirmHost is not mounted. */
export async function requestDiscard(dirty: boolean): Promise<boolean> {
  if (!dirty) return true;
  return askConfirm({
    title: "Discard changes?",
    message: "Discard the unsaved changes?",
    confirmLabel: "Discard",
    cancelLabel: "Keep editing",
    destructive: true,
  });
}

/** Sync fallback for legacy call sites during migration. Prefer requestDiscard. */
export function confirmDiscard(dirty: boolean) {
  if (!dirty) return true;
  return window.confirm("Discard the unsaved changes?");
}

let depth = 0;
let navigating = false;

/** True when any mounted form has registered unsaved changes via useUnsaved. */
export function hasUnsavedChanges() {
  return depth > 0;
}

function onClick(event: MouseEvent) {
  if (depth === 0 || event.defaultPrevented || navigating) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  const anchor = (event.target as Element | null)?.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return;
  if (anchor.target && anchor.target !== "_self") return;
  const next = new URL(anchor.href, window.location.href);
  if (next.origin !== window.location.origin) return;
  if (next.pathname + next.search === window.location.pathname + window.location.search) return;
  event.preventDefault();
  event.stopPropagation();
  navigating = true;
  void requestDiscard(true).then((ok) => {
    navigating = false;
    if (ok) {
      depth = 0;
      window.location.assign(anchor.href);
    }
  });
}

function onPop() {
  if (depth === 0 || navigating) return;
  navigating = true;
  void requestDiscard(true).then((ok) => {
    navigating = false;
    if (ok) {
      depth = 0;
      return;
    }
    history.go(1);
  });
}

/** Registers dirty-state guards: ConfirmDialog for in-app nav; native beforeunload for tab close/refresh. */
export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    depth += 1;
    if (depth === 1) {
      document.addEventListener("click", onClick, true);
      window.addEventListener("popstate", onPop);
    }
    function onLeave(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", onLeave);
    return () => {
      depth -= 1;
      if (depth === 0) {
        document.removeEventListener("click", onClick, true);
        window.removeEventListener("popstate", onPop);
      }
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [dirty]);
}
