import { FormEvent, ReactNode, useEffect, useState } from "react";
import type { SetURLSearchParams } from "react-router-dom";
import { periodLabel } from "../context";
import { formatDisplayDate } from "../format";
import { Icon, Menu, Text } from "../ui";

export const PAGE_SIZE = 8;

export function intakeLabel(sessionKey?: string | null) {
  if (!sessionKey || !/^\d{4}-\d{2}$/.test(sessionKey)) return "Not recorded";
  return periodLabel(sessionKey);
}

export function batchState(row: { archived?: boolean; closed?: boolean }) {
  if (row.archived && row.closed) return "Archived, closed";
  if (row.archived) return "Archived";
  if (row.closed) return "Closed";
  return "Current";
}

export function dateRange(started?: string | null, ended?: string | null) {
  const from = formatDisplayDate(started);
  const until = formatDisplayDate(ended);
  const fromOk = from && from !== "Not recorded";
  const untilOk = until && until !== "Not recorded";
  if (!fromOk && !untilOk) return "";
  if (fromOk && untilOk) return `${from} – ${until}`;
  if (fromOk) return `From ${from}`;
  return `Until ${until}`;
}

export function pageOf<T>(rows: T[], page: number, size = PAGE_SIZE) {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size) || 1);
  const current = total === 0 ? 1 : Math.min(Math.max(1, page), pages);
  const start = (current - 1) * size;
  const items = rows.slice(start, start + size);
  return {
    items,
    total,
    page: current,
    pages,
    from: total ? start + 1 : 0,
    to: Math.min(total, start + items.length),
  };
}

export function compareText(left: string, right: string, direction: "asc" | "desc") {
  const value = left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
  return direction === "desc" ? -value : value;
}

export function compareOptional(left?: string | null, right?: string | null, direction: "asc" | "desc" = "asc") {
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  const value = left < right ? -1 : left > right ? 1 : 0;
  return direction === "desc" ? -value : value;
}

export function sortParts(token: string) {
  if (token.endsWith("_desc")) return { field: token.slice(0, -5), direction: "desc" as const };
  return { field: token, direction: "asc" as const };
}

export function toggleSort(current: string, field: string) {
  const parsed = sortParts(current);
  if (parsed.field === field && parsed.direction === "asc") return `${field}_desc`;
  return field;
}

export function usePageClamp(requested: number, current: number, params: URLSearchParams, setParams: SetURLSearchParams) {
  useEffect(() => {
    if (requested === current) return;
    const next = new URLSearchParams(params);
    putParam(next, "page", current <= 1 ? "" : String(current));
    setParams(next, { replace: true });
  }, [requested, current, params, setParams]);
}

export function readChoice(params: URLSearchParams, key: string, allowed: readonly string[]) {
  const value = params.get(key) || "";
  return allowed.includes(value) ? value : "";
}

export function putParam(params: URLSearchParams, key: string, value: string) {
  if (value) params.set(key, value);
  else params.delete(key);
}

export function ListToolbar({
  title,
  searchLabel,
  placeholder,
  query,
  onQuery,
  onSearch,
  sort,
  sortOptions,
  onSort,
  direction,
  directionLabels,
  onDirection,
  onOpenFilters,
  actions,
  summary,
  chips = [],
  onRemove,
  onClear,
  filtered = false,
}: {
  title?: string;
  searchLabel: string;
  placeholder?: string;
  query: string;
  onQuery: (value: string) => void;
  onSearch: () => void;
  sort: string;
  sortOptions: readonly (readonly [string, string] | readonly [string, string, string])[];
  onSort: (value: string) => void;
  direction?: "asc" | "desc";
  directionLabels?: readonly [string, string];
  onDirection?: (value: "asc" | "desc") => void;
  onOpenFilters?: () => void;
  actions?: ReactNode;
  summary?: string;
  chips?: { key: string; label: string }[];
  onRemove?: (key: string) => void;
  onClear?: () => void;
  filtered?: boolean;
}) {
  const [sortOpen, setSortOpen] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    onSearch();
  }
  const choices = sortOptions.filter(([value]) => value !== "__section__");
  const selected = choices.some(([value]) => value === sort) ? sort : (choices[0]?.[0] || "name");
  const orderEnabled = Boolean(onDirection && direction);
  const [ascLabel, descLabel] = directionLabels || ["Low to high", "High to low"];
  return (
    <>
      <form className={title ? "register-bar" : "register-bar register-bar-embedded"} onSubmit={submit}>
        {title ? <Text role="pageTitle" className="register-bar-title">{title}</Text> : null}
        <div className="register-bar-tools">
          <label className="register-bar-search">
            <span className="register-bar-search-icon" aria-hidden="true"><Icon name="search" /></span>
            <span className="sr-only">{searchLabel}</span>
            <input value={query} aria-label={searchLabel} placeholder={placeholder} onChange={(event) => onQuery(event.target.value)} />
          </label>
          <Menu open={sortOpen} onOpenChange={setSortOpen} label="Sort" icon={<Icon name="sort" />}>
            <div className="register-bar-popover-section" role="presentation">Sort by</div>
            {sortOptions.map((option) => {
              const [value, label, detail] = option;
              if (value === "__section__") {
                return <div key={`section:${label}`} className="register-bar-popover-section" role="presentation">{label}</div>;
              }
              const active = selected === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={active ? "register-bar-sort-option is-active" : "register-bar-sort-option"}
                  onClick={() => {
                    onSort(value);
                    if (!orderEnabled) setSortOpen(false);
                  }}
                >
                  <span className="register-bar-sort-copy">
                    <strong>{label}</strong>
                    {detail ? <span>{detail}</span> : null}
                  </span>
                  {active ? <span className="register-bar-sort-mark" aria-hidden="true">✓</span> : null}
                </button>
              );
            })}
            {orderEnabled ? (
              <>
                <div className="register-bar-popover-section" role="presentation">Order</div>
                {(ascLabel === "A to Z"
                  ? [["asc", ascLabel], ["desc", descLabel]] as const
                  : [["desc", descLabel], ["asc", ascLabel]] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={direction === value}
                    className={direction === value ? "register-bar-sort-option is-active" : "register-bar-sort-option"}
                    onClick={() => { onDirection?.(value); setSortOpen(false); }}
                  >
                    <span className="register-bar-sort-copy"><strong>{label}</strong></span>
                    {direction === value ? <span className="register-bar-sort-mark" aria-hidden="true">✓</span> : null}
                  </button>
                ))}
              </>
            ) : null}
          </Menu>
          {onOpenFilters ? (
            <button
              type="button"
              className={filtered ? "register-bar-icon is-active" : "register-bar-icon"}
              aria-label="Filters"
              title="Filters"
              onClick={() => { setSortOpen(false); onOpenFilters(); }}
            >
              <Icon name="filter" />
            </button>
          ) : null}
        </div>
        {actions ? <div className="register-bar-actions">{actions}</div> : null}
      </form>
      {summary || chips.length || filtered ? (
        <p className="filter-row">
          {summary ? <span role="status">{summary}</span> : null}
          {chips.map((chip) => (
            <button key={chip.key} type="button" className="chip-button" onClick={() => onRemove?.(chip.key)}>{chip.label}</button>
          ))}
          {filtered && onClear ? <button type="button" className="quiet" onClick={onClear}>Clear filters</button> : null}
        </p>
      ) : null}
    </>
  );
}

export { FilterActions } from "../kit/FilterActions";

function pageItems(page: number, pages: number): Array<number | "gap"> {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1);
  const marks = new Set<number>([1, pages, page]);
  for (let nearby = page - 1; nearby <= page + 1; nearby += 1) {
    if (nearby >= 1 && nearby <= pages) marks.add(nearby);
  }
  if (page <= 3) {
    marks.add(2);
    marks.add(3);
    marks.add(4);
  }
  if (page >= pages - 2) {
    marks.add(pages - 3);
    marks.add(pages - 2);
    marks.add(pages - 1);
  }
  const ordered = [...marks].sort((left, right) => left - right);
  const items: Array<number | "gap"> = [];
  for (const value of ordered) {
    const previous = items[items.length - 1];
    if (typeof previous === "number" && value - previous > 1) items.push("gap");
    items.push(value);
  }
  return items;
}

export function Pager({
  from,
  to,
  total,
  page,
  pages,
  onPage,
}: {
  from: number;
  to: number;
  total: number;
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  if (total === 0) return null;
  const items = pageItems(page, pages);
  return (
    <nav className="pager" aria-label="Pagination">
      <p className="pager-status">{from}–{to} of {total}</p>
      <div className="pager-controls">
        <button type="button" className="quiet pager-step is-edge" disabled={page <= 1} onClick={() => onPage(1)} aria-label="First page">
          First
        </button>
        <button type="button" className="quiet pager-step" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <div className="pager-pages" role="list">
          {items.map((item, index) => (
            item === "gap" ? (
              <span key={`gap-${index}`} className="pager-gap" aria-hidden="true">…</span>
            ) : (
              <button
                key={item}
                type="button"
                role="listitem"
                className={item === page ? "pager-page is-current" : "pager-page quiet"}
                aria-label={`Page ${item}`}
                aria-current={item === page ? "page" : undefined}
                disabled={item === page}
                onClick={() => onPage(item)}
              >
                {item}
              </button>
            )
          ))}
        </div>
        <button type="button" className="quiet pager-step" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
        </button>
        <button type="button" className="quiet pager-step is-edge" disabled={page >= pages} onClick={() => onPage(pages)} aria-label="Last page">
          Last
        </button>
      </div>
    </nav>
  );
}

export function SortHeader({
  label,
  active,
  direction,
  onClick,
}: {
  label: string;
  active: boolean;
  direction: "asc" | "desc";
  onClick: () => void;
}) {
  return (
    <th aria-sort={active ? (direction === "desc" ? "descending" : "ascending") : "none"}>
      <button type="button" className="sort" onClick={onClick}>{label}</button>
    </th>
  );
}

export function TruncationNote({ truncated }: { truncated?: boolean }) {
  if (!truncated) return null;
  return <p role="status">This directory is showing the first 5,000 records in a list. Narrow the search if a record is missing.</p>;
}
