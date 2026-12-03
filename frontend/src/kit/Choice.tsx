import {
  ChangeEvent,
  KeyboardEvent,
  ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

export type ChoiceOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

export function choiceOptionsFromChildren(children: ReactNode): ChoiceOption[] {
  const out: ChoiceOption[] = [];
  const visit = (node: ReactNode) => {
    if (node == null || typeof node === "boolean") return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node !== "object" || !("type" in node)) return;
    const element = node as { type: unknown; props?: Record<string, unknown> };
    if (element.type !== "option") return;
    const props = element.props || {};
    const value = props.value == null ? "" : String(props.value);
    const label = props.children == null ? value : String(props.children);
    out.push({ value, label, disabled: Boolean(props.disabled) });
  };
  visit(children);
  return out;
}

export function Choice({
  id,
  name,
  value,
  onChange,
  options,
  disabled = false,
  invalid = false,
  compact = false,
  searchable,
  className = "",
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
}: {
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  options: ChoiceOption[];
  disabled?: boolean;
  invalid?: boolean;
  compact?: boolean;
  searchable?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuBox, setMenuBox] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const selected = options.find((item) => item.value === value) || null;
  const allowSearch = searchable ?? options.length > 10;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((item) => item.label.toLowerCase().includes(needle) || item.value.toLowerCase().includes(needle));
  }, [options, query]);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) {
      setMenuBox(null);
      return;
    }
    function place() {
      const button = buttonRef.current;
      if (!button) return;
      const rect = button.getBoundingClientRect();
      const gap = 4;
      const preferred = compact ? Math.max(rect.width, 76) : Math.max(rect.width, 160);
      const width = Math.min(preferred, window.innerWidth - 16);
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const openUp = spaceBelow < 12 * 16 && spaceAbove > spaceBelow;
      const maxHeight = Math.min(14 * 16, Math.max(8 * 16, openUp ? spaceAbove : spaceBelow));
      const top = openUp ? Math.max(8, rect.top - gap - maxHeight) : rect.bottom + gap;
      setMenuBox({ top, left, width, maxHeight });
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, compact, filtered.length]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = window.setTimeout(() => {
      if (allowSearch) searchRef.current?.focus();
      else menuRef.current?.querySelector<HTMLElement>("[aria-selected='true'], [role='option']")?.focus();
    }, 0);
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(event: Event) {
      const key = (event as globalThis.KeyboardEvent).key;
      if (key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    }
    document.addEventListener("mousedown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, allowSearch]);

  function choose(next: string) {
    onChange(next);
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onButtonKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen(true);
    }
  }

  return (
    <div
      className={`choice${invalid ? " is-invalid" : ""}${disabled ? " is-disabled" : ""}${compact ? " is-compact" : ""}${className ? ` ${className}` : ""}`}
      ref={rootRef}
    >
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <button
        type="button"
        id={id}
        ref={buttonRef}
        className="choice-trigger"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onButtonKey}
      >
        <span className={`choice-value${selected ? "" : " is-empty"}`}>
          {selected ? selected.label : "Choose…"}
        </span>
      </button>
      {open && menuBox
        ? createPortal(
            <div
              ref={menuRef}
              className={`choice-menu${compact ? " is-compact" : ""}`}
              style={{
                top: menuBox.top,
                left: menuBox.left,
                width: menuBox.width,
                maxHeight: menuBox.maxHeight,
              }}
              role="presentation"
            >
              {allowSearch ? (
                <input
                  ref={searchRef}
                  className="choice-search"
                  value={query}
                  aria-label="Filter choices"
                  placeholder="Filter…"
                  onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      menuRef.current?.querySelector<HTMLElement>("[role='option']:not([aria-disabled='true'])")?.focus();
                    }
                  }}
                />
              ) : null}
              <div id={listId} className="choice-options" role="listbox" aria-label={ariaLabel || "Choices"}>
                {filtered.length === 0 ? <p className="meta choice-empty">No matches.</p> : null}
                {filtered.map((item) => {
                  const active = item.value === value;
                  return (
                    <button
                      key={`${item.value}::${item.label}`}
                      type="button"
                      role="option"
                      className={`choice-option${active ? " is-active" : ""}`}
                      aria-selected={active}
                      aria-disabled={item.disabled || undefined}
                      disabled={item.disabled}
                      onClick={() => choose(item.value)}
                    >
                      <span>{item.label}</span>
                      {active ? <span className="choice-check" aria-hidden="true">✓</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
