import { type KeyboardEvent as ReactKeyboardEvent } from "react";

export function moveTab<T extends string>(event: ReactKeyboardEvent, tabs: readonly T[], current: T, onSelect: (tab: T) => void) {
  const index = Math.max(0, tabs.indexOf(current));
  let next = index;
  if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
  else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = tabs.length - 1;
  else return;
  event.preventDefault();
  onSelect(tabs[next]);
  const list = event.currentTarget;
  if (list instanceof HTMLElement) list.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
}

export type IconName = "view" | "view-off" | "edit" | "card" | "filter" | "clear" | "sort" | "add" | "import" | "search" | "chevron";

export function Icon({ name }: { name: IconName }) {
  const common = { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (name === "view") {
    return (
      <svg {...common}>
        <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" />
        <circle cx="12" cy="12" r="2.5" />
      </svg>
    );
  }
  if (name === "view-off") {
    return (
      <svg {...common}>
        <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" />
        <circle cx="12" cy="12" r="2.5" />
        <path d="M4 4l16 16" />
      </svg>
    );
  }
  if (name === "edit") {
    return (
      <svg {...common}>
        <path d="M4 20h4l10-10-4-4L4 16v4z" />
        <path d="M13 7l4 4" />
      </svg>
    );
  }
  if (name === "filter") {
    return (
      <svg {...common}>
        <path d="M4 5h16l-6 7v6l-4 2v-8L4 5z" />
      </svg>
    );
  }
  if (name === "clear") {
    return (
      <svg {...common}>
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    );
  }
  if (name === "sort") {
    return (
      <svg {...common}>
        <path d="M8 7V19M8 19l-3-3M8 19l3-3M16 17V5M16 5l-3 3M16 5l3 3" />
      </svg>
    );
  }
  if (name === "add") {
    return (
      <svg {...common}>
        <path d="M12 5v14M5 12h14" />
      </svg>
    );
  }
  if (name === "import") {
    return (
      <svg {...common}>
        <path d="M12 3v12M8 11l4 4 4-4M5 21h14" />
      </svg>
    );
  }
  if (name === "search") {
    return (
      <svg {...common}>
        <circle cx="11" cy="11" r="6" />
        <path d="M16 16l4 4" />
      </svg>
    );
  }
  if (name === "chevron") {
    return (
      <svg {...common}>
        <path d="M6 9l6 6 6-6" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </svg>
  );
}

export function MultiSelect({
  ariaLabel,
  emptyLabel,
  options,
  values,
  invalid = false,
  disabled = false,
  onChange,
}: {
  ariaLabel: string;
  emptyLabel: string;
  options: { id: string; name: string }[];
  values: string[];
  invalid?: boolean;
  disabled?: boolean;
  onChange: (ids: string[]) => void;
}) {
  const selected = options.filter((item) => values.includes(item.id));
  const summary = selected.length === 0
    ? emptyLabel
    : selected.length <= 2
      ? selected.map((item) => item.name).join(", ")
      : `${selected.length} selected`;
  return (
    <details className={`multi-select${invalid ? " invalid" : ""}${disabled ? " is-disabled" : ""}`}>
      <summary aria-label={ariaLabel}>{summary}</summary>
      <div className="multi-select-menu" role="group" aria-label={ariaLabel}>
        {options.length === 0 ? <p className="meta">Nothing to choose yet.</p> : null}
        {options.map((item) => {
          const checked = values.includes(item.id);
          return (
            <label key={item.id} className="checkbox-row">
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(checked ? values.filter((id) => id !== item.id) : [...values, item.id])}
              />
              {item.name}
            </label>
          );
        })}
      </div>
    </details>
  );
}
