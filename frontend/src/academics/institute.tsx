import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, Session } from "../api";
import { useRecordLabel } from "../orientation";
import { courseStatus, Icon, keepPlaceScope, Menu, StudentDialog, useViewportTablePageSize } from "../ui";
import { FilterActions, ListToolbar, Pager, TruncationNote, compareText, pageOf, putParam, readChoice, sortParts, usePageClamp } from "./lists";
import { RegisterPage } from "../layouts/PageShells";
import { Notes, byName, useCatalog } from "./catalogShared";

export type Place = {
  street: string | null;
  place: string | null;
  district: string | null;
  state: string | null;
  pin: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
};
type InstituteRecord = Place & { id: string; name: string; code: string; revision?: number };
const PLACE_FIELDS = [
  ["street", "House and street"],
  ["place", "Place"],
  ["district", "District"],
  ["state", "State"],
  ["pin", "PIN"],
  ["phone", "Phone"],
  ["email", "Email"],
  ["notes", "Notes"],
] as const;

export function PlaceFacts({ values }: { values: Place }) {
  return (
    <dl className="facts">
      {PLACE_FIELDS.map(([key, label]) => (
        <div key={key} className={key === "street" || key === "notes" ? "span-2" : undefined}>
          <dt>{label}</dt>
          <dd className={values[key] ? undefined : "is-empty"}>{values[key] || "Not recorded"}</dd>
        </div>
      ))}
    </dl>
  );
}

function placeLine(values: Place) {
  const parts = [values.place, values.district, values.state, values.pin].filter(Boolean);
  if (values.phone) parts.push(values.phone);
  if (values.email) parts.push(values.email);
  return parts.length ? parts.join(" · ") : "Address not recorded";
}

export function hasPlaceDetails(values: Place) {
  return PLACE_FIELDS.some(([key]) => Boolean(values[key]));
}

const BRANCH_SORTS = [["name", "Name A–Z"], ["name_desc", "Name Z–A"]] as const;

export function InstitutePage({ session }: { session: Session }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageSize = useViewportTablePageSize(viewportRef);
  const { catalog, error } = useCatalog();
  const [institute, setInstitute] = useState<InstituteRecord | null>(null);
  const [editingInstitute, setEditingInstitute] = useState(false);
  const [adding, setAdding] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [localError, setLocalError] = useState("");
  const [query, setQuery] = useState(params.get("q") || "");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const canCorrect = session.actions.includes("catalog.correct") || session.actions.includes("catalog.manage");
  useRecordLabel(institute?.name || "");

  useEffect(() => {
    api<InstituteRecord>("/api/v1/institute").then(setInstitute).catch((reason: Error) => setLocalError(reason.message));
  }, []);
  useEffect(() => { setQuery(params.get("q") || ""); }, [params]);

  const status = readChoice(params, "status", ["active", "archived"]);
  const courseId = catalog?.courses.some((row) => row.id === params.get("course_id")) ? params.get("course_id") || "" : "";
  const sort = readChoice(params, "sort", BRANCH_SORTS.map(([value]) => value)) || "name";
  const requestedPage = Math.max(1, Number(params.get("page")) || 1);
  const [draft, setDraft] = useState({ status });

  function coursesFor(branchId: string) {
    const ids = new Set(catalog?.offerings.filter((item) => item.branch_id === branchId).map((item) => item.course_id));
    return byName((catalog?.courses || []).filter((item) => ids.has(item.id)));
  }

  const needle = (params.get("q") || "").trim().toLowerCase();
  const direction = sortParts(sort).direction;
  const matched = (catalog?.branches || []).filter((row) => {
    if (needle && !row.name.toLowerCase().includes(needle)) return false;
    if (status === "active" && row.archived) return false;
    if (status === "archived" && !row.archived) return false;
    if (courseId && !coursesFor(row.id).some((course) => course.id === courseId)) return false;
    return true;
  }).sort((left, right) => compareText(left.name, right.name, direction) || left.id.localeCompare(right.id));
  const view = pageOf(matched, requestedPage, pageSize);
  usePageClamp(catalog ? requestedPage : 1, catalog ? view.page : 1, params, setParams);

  if (!catalog || !institute) {
    return <section className="panel">{error || localError ? <p className="error" role="alert">{error || localError}</p> : <p>Loading institute…</p>}</section>;
  }

  function write(patch: Record<string, string>, resetPage = true) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) putParam(next, key, value);
    if (resetPage) next.delete("page");
    setParams(next, { replace: true });
  }
  function listPath() {
    const search = params.toString();
    return search ? `/institute?${search}` : "/institute";
  }
  function commitSearch() {
    write({ q: query.trim() });
  }
  function clearFilters() {
    setQuery("");
    const next = keepPlaceScope(params, new URLSearchParams());
    if (sort && sort !== "name") next.set("sort", sort);
    setParams(next, { replace: true });
  }
  async function addBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError("");
    try {
      const created = await api<{ id: string }>("/api/v1/branches", { method: "POST", body: JSON.stringify({ name: branchName.trim() }) });
      setAdding(false);
      setBranchName("");
      navigate(`/institute/branches/${created.id}`);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "Could not add the branch.");
    }
  }
  const pageFiltered = Boolean(needle || status);
  const chips = [
    needle ? { key: "q", label: `Search: ${params.get("q")}` } : null,
    status ? { key: "status", label: status === "archived" ? "Archived" : "Active" } : null,
  ].filter((item): item is { key: string; label: string } => Boolean(item));
  const scopedEmpty = Boolean(courseId);
  const statusLine = error ? "Branches could not be loaded." : "";

  return (
    <RegisterPage>
      <Notes error={error || localError} />
      <ListToolbar
        title="Branches"
        searchLabel="Search branches"
        placeholder="Branch name"
        query={query}
        onQuery={setQuery}
        onSearch={commitSearch}
        sort={sort}
        sortOptions={BRANCH_SORTS}
        onSort={(value) => write({ sort: value === "name" ? "" : value })}
        onOpenFilters={() => { setDraft({ status }); setFiltersOpen(true); setActionsOpen(false); }}
        actions={canCorrect ? (
          <Menu
            open={actionsOpen}
            onOpenChange={setActionsOpen}
            label="Actions"
            variant="actions"
            align="end"
            actions
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => { setActionsOpen(false); setAdding(true); setBranchName(""); setLocalError(""); }}
            >
              <Icon name="add" />
              <span className="register-bar-action-copy">
                <strong>Add branch</strong>
                <span>Create a new branch</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => { setActionsOpen(false); setEditingInstitute(true); }}
            >
              <Icon name="edit" />
              <span className="register-bar-action-copy">
                <strong>Edit institute</strong>
                <span>Name and address details</span>
              </span>
            </button>
          </Menu>
        ) : null}
        summary={statusLine}
        chips={chips}
        onRemove={(key) => {
          if (key === "q") setQuery("");
          write({ [key]: "" });
        }}
        onClear={clearFilters}
        filtered={pageFiltered}
      />
      <details className="optional-details institute-strip">
        <summary>
          <span className="institute-strip-name">{institute.name}</span>
          <span className="meta">Code {institute.code} · {placeLine(institute)}</span>
        </summary>
        <div className="optional-details-body">
          {hasPlaceDetails(institute) ? <PlaceFacts values={institute} /> : <p className="meta">No address or contact recorded yet.</p>}
        </div>
      </details>
      <TruncationNote truncated={catalog.truncated} />
      {view.total === 0 ? <p>{pageFiltered || scopedEmpty ? "No branches match." : "No branches yet."}</p> : null}
      <div className="person-card-viewport" ref={viewportRef}>
        {view.total > 0 ? (
          <div className="table-wrap">
            <table className="people-table">
              <caption className="sr-only">Branches</caption>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Courses</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {view.items.map((row) => {
                  const courses = coursesFor(row.id);
                  const line = courses.length === 0
                    ? "No courses offered"
                    : `${courses.length} ${courses.length === 1 ? "course" : "courses"}`;
                  const rowStatus = courseStatus(row);
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="person-cell">
                          <Link to={`/institute/branches/${row.id}?returnTo=${encodeURIComponent(listPath())}`}>{row.name}</Link>
                        </div>
                      </td>
                      <td>{line}</td>
                      <td><span className={`status-pill is-${rowStatus.tone}`}>{rowStatus.label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      <Pager from={view.from} to={view.to} total={view.total} page={view.page} pages={view.pages} onPage={(page) => write({ page: page <= 1 ? "" : String(page) }, false)} />
      {editingInstitute ? <InstituteEditor institute={institute} onClose={() => setEditingInstitute(false)} onSaved={setInstitute} /> : null}
      {adding ? (
        <StudentDialog title="Add branch" onClose={() => setAdding(false)} dirty={Boolean(branchName.trim())}>
          <form className="form-grid" onSubmit={addBranch}>
            <label className="span-2">Name
              <input value={branchName} aria-label="Branch name" onChange={(event) => setBranchName(event.target.value)} autoFocus />
            </label>
            {localError ? <p className="error span-2" role="alert">{localError}</p> : null}
            <div className="dialog-actions span-2">
              <button type="button" className="quiet" onClick={() => setAdding(false)}>Cancel</button>
              <button type="submit" disabled={!branchName.trim()}>Add branch</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
      {filtersOpen ? (
        <StudentDialog title="Filters" onClose={() => setFiltersOpen(false)}>
          <form className="form-grid" onSubmit={(event) => { event.preventDefault(); write({ status: draft.status }); setFiltersOpen(false); }}>
            <label className="span-2">Status
              <select aria-label="Status" value={draft.status} onChange={(event) => setDraft({ status: event.target.value })}>
                <option value="">Any status</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <FilterActions onReset={() => setDraft({ status: "" })} onClose={() => setFiltersOpen(false)} />
          </form>
        </StudentDialog>
      ) : null}
    </RegisterPage>
  );
}

function InstituteEditor({ institute, onClose, onSaved }: { institute: InstituteRecord; onClose: () => void; onSaved: (value: InstituteRecord) => void }) {
  const initial = {
    name: institute.name,
    street: institute.street || "",
    place: institute.place || "",
    district: institute.district || "",
    state: institute.state || "",
    pin: institute.pin || "",
    phone: institute.phone || "",
    email: institute.email || "",
    notes: institute.notes || "",
  };
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dirty = (Object.keys(initial) as (keyof typeof initial)[]).some((key) => draft[key] !== initial[key]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.name.trim()) {
      setError("Enter a name.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api("/api/v1/institute", { method: "PATCH", body: JSON.stringify({ ...draft, expected_revision: institute.revision || 0 }) });
      onSaved(await api<InstituteRecord>("/api/v1/institute"));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save.");
      setSaving(false);
    }
  }
  function change(key: keyof typeof draft) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  }
  return (
    <StudentDialog title="Edit institute" onClose={onClose} dirty={dirty && !saving}>
      <form className="form-grid" onSubmit={save}>
        <label className="span-2">Name
          <input value={draft.name} aria-label="Institute name" onChange={change("name")} />
        </label>
        <p className="meta span-2">Code {institute.code}</p>
        <label className="span-2">House and street
          <textarea value={draft.street} rows={2} aria-label="House and street" onChange={change("street")} />
        </label>
        <label>Place
          <input value={draft.place} aria-label="Place" onChange={change("place")} />
        </label>
        <label>District
          <input value={draft.district} aria-label="District" onChange={change("district")} />
        </label>
        <label>State
          <input value={draft.state} aria-label="State" onChange={change("state")} />
        </label>
        <label>PIN
          <input value={draft.pin} inputMode="numeric" maxLength={6} aria-label="PIN" onChange={change("pin")} />
        </label>
        <label>Phone
          <input value={draft.phone} aria-label="Phone" onChange={change("phone")} />
        </label>
        <label>Email
          <input value={draft.email} aria-label="Email" onChange={change("email")} />
        </label>
        <label className="span-2">Notes
          <textarea value={draft.notes} rows={3} aria-label="Notes" onChange={change("notes")} />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !draft.name.trim()}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}
