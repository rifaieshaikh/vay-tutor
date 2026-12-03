import { ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./legacy";

type MenuBox = {
  top: number;
  left: number;
  minWidth: number;
  maxHeight: number;
};

export function Menu({
  open,
  onOpenChange,
  label,
  title,
  icon,
  variant = "icon",
  align = "start",
  actions = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  title?: string;
  icon?: ReactNode;
  variant?: "icon" | "actions";
  align?: "start" | "end";
  actions?: boolean;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [box, setBox] = useState<MenuBox | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setBox(null);
      return;
    }

    function place() {
      const trigger = triggerRef.current;
      const menu = menuRef.current;
      if (!trigger) return;

      const rect = trigger.getBoundingClientRect();
      const gap = 6;
      const pad = 8;
      const minWidth = Math.max(actions ? 15 * 16 : 11 * 16, rect.width);
      const measured = menu?.scrollHeight || (actions ? 18 * 16 : 10 * 16);
      const spaceBelow = window.innerHeight - rect.bottom - gap - pad;
      const spaceAbove = rect.top - gap - pad;
      const openUp = spaceBelow < measured && spaceAbove > spaceBelow;
      const available = openUp ? spaceAbove : spaceBelow;
      const maxHeight = Math.max(6 * 16, Math.min(measured, available, 22 * 16));
      let left = align === "end" ? rect.right - minWidth : rect.left;
      left = Math.min(Math.max(pad, left), window.innerWidth - minWidth - pad);
      const top = openUp
        ? Math.max(pad, rect.top - gap - maxHeight)
        : Math.min(rect.bottom + gap, window.innerHeight - maxHeight - pad);
      setBox({ top, left, minWidth, maxHeight });
    }

    // First pass with estimate, then remeasure once the portal node exists.
    place();
    const frame = window.requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, align, actions, children]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      onOpenChange(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onOpenChange(false);
    }
    document.addEventListener("mousedown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onOpenChange]);

  return (
    <div className="register-bar-menu" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className={variant === "actions" ? "register-bar-actions-trigger" : "register-bar-icon"}
        aria-label={label}
        title={title || label}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        onClick={() => onOpenChange(!open)}
      >
        {variant === "icon" ? icon : null}
        {variant === "actions" ? (
          <>
            <span>{label}</span>
            <Icon name="chevron" />
          </>
        ) : null}
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              className={[
                "register-bar-popover",
                "is-portal",
                align === "end" ? "register-bar-popover-end" : "",
                actions ? "register-bar-popover-actions" : "",
              ].filter(Boolean).join(" ")}
              role="menu"
              style={
                box
                  ? {
                      top: box.top,
                      left: box.left,
                      minWidth: box.minWidth,
                      maxHeight: box.maxHeight,
                      visibility: "visible",
                    }
                  : {
                      top: 0,
                      left: 0,
                      visibility: "hidden",
                    }
              }
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
