import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, Session } from "../api";
import { notify } from "../notify";
import { catalogStatus, keepPlaceScope, StudentDialog, useViewportTablePageSize } from "../ui";
import { FilterActions, ListToolbar, Pager, TruncationNote, compareOptional, compareText, dateRange, intakeLabel, pageOf, putParam, readChoice, sortParts, usePageClamp } from "./lists";
import { RegisterPage } from "../layouts/PageShells";
import { Notes, Row, byName, useCatalog } from "./catalogShared";

const BATCH_SORTS = [
  ["name", "Name A–Z"],
  ["name_desc", "Name Z–A"],
  ["started", "Start date, oldest"],
  ["started_desc", "Start date, newest"],
  ["intake", "Intake, oldest"],
  ["intake_desc", "Intake, newest"],
] as const;

export function BatchesPage({ session }: { session: Session }) {
  const { catalog, error, reload, setError } = useCatalog();
  const [params, setParams] = useSearchParams();
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageSize = useViewportTablePageSize(viewportRef);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState(params.get("q") || "");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const canCorrect = session.actions.includes("catalog.correct") || session.actions.includes("catalog.manage");
  useEffect(() => { setQuery(params.get("q") || ""); }, [params]);

  const branchId = catalog?.branches.some((row) => row.id === params.get("branch_id")) ? params.get("branch_id") || "" : "";
  const courseId = catalog?.courses.some((row) => row.id === (params.get("course_id") || params.get("course"))) ? (params.get("course_id") || params.get("course") || "") : "";
  const period = /^\d{4}-\d{2}$/.test(params.get("period") || "") ? params.get("period") || "" : "";
  const batchId = catalog?.batches.some((row) => row.id === params.get("batch_id")) ? params.get("batch_id") || "" : "";
  const status = readChoice(params, "status", ["active", "archived"]);
  const lifecycle = readChoice(params, "lifecycle", ["open", "closed"]);
  const activeOnly = !lifecycle && params.get("active") === "1";
  const sort = readChoice(params, "sort", BATCH_SORTS.map(([value]) => value)) || "name";
  const requestedPage = Math.max(1, Number(params.get("page")) || 1);
  const [draft, setDraft] = useState({ status, lifecycle: lifecycle || (activeOnly ? "open" : "") });
  const needle = (params.get("q") || "").trim().toLowerCase();
  const parsed = sortParts(sort);
  const showBranch = !branchId;
  const showCourse = !courseId;

  const matched = (catalog?.batches || []).filter((row) => {
    if (needle && !row.name.toLowerCase().includes(needle)) return false;
    if (branchId && row.branch_id !== branchId) return false;
    if (courseId && row.course_id !== courseId) return false;
    if (period && row.session_key !== period) return false;
    if (batchId && row.id !== batchId) return false;
    if (status === "active" && row.archived) return false;
    if (status === "archived" && !row.archived) return false;
    if ((lifecycle === "open" || activeOnly) && row.closed) return false;
    if (lifecycle === "closed" && !row.closed) return false;
    return true;
  }).sort((left, right) => {
    const value = parsed.field === "started"
      ? compareOptional(left.started_on, right.started_on, parsed.direction)
      : parsed.field === "intake"
        ? compareOptional(/^\d{4}-\d{2}$/.test(left.session_key || "") ? left.session_key : "", /^\d{4}-\d{2}$/.test(right.session_key || "") ? right.session_key : "", parsed.direction)
        : compareText(left.name, right.name, parsed.direction);
    return value || compareText(left.name, right.name, "asc") || left.id.localeCompare(right.id);
  });
  const view = pageOf(matched, requestedPage, pageSize);
  usePageClamp(catalog ? requestedPage : 1, catalog ? view.page : 1, params, setParams);

  if (!catalog) {
    return <section className="panel">{error ? <p className="error" role="alert">{error}</p> : <p>Loading batches…</p>}</section>;
  }

  function write(patch: Record<string, string>, resetPage = true) {
    const next = new URLSearchParams(params);
    next.delete("course");
    for (const [key, value] of Object.entries(patch)) putParam(next, key, value);
    if (resetPage) next.delete("page");
    setParams(next, { replace: true });
  }
  function clearFilters() {
    setQuery("");
    const next = keepPlaceScope(params, new URLSearchParams());
    if (sort && sort !== "name") next.set("sort", sort);
    setParams(next, { replace: true });
  }
  function listPath() {
    const search = params.toString();
    return search ? `/batches?${search}` : "/batches";
  }
  function batchHref(row: Row) {
    const next = new URLSearchParams();
    next.set("returnTo", listPath());
    return `/batches/${row.id}?${next.toString()}`;
  }
  function branchesFor(id: string) {
    const offered = new Set(catalog?.offerings.filter((item) => item.course_id === id).map((item) => item.branch_id));
    return byName((catalog?.branches || []).filter((row) => offered.has(row.id)));
  }
  function applyFilters(event: FormEvent) {
    event.preventDefault();
    write({
      status: draft.status,
      lifecycle: draft.lifecycle,
      active: "",
    });
    setFiltersOpen(false);
  }

  const courseName = (id?: string) => catalog.courses.find((row) => row.id === id)?.name || "Not recorded";
  const branchName = (id?: string) => catalog.branches.find((row) => row.id === id)?.name || "Not recorded";
  const pageFiltered = Boolean(needle || status || lifecycle || activeOnly);
  const chips = [
    needle ? { key: "q", label: `Search: ${params.get("q")}` } : null,
    status ? { key: "status", label: status === "archived" ? "Archived" : "Active catalog" } : null,
    lifecycle ? { key: "lifecycle", label: lifecycle === "closed" ? "Closed" : "Open" } : null,
    activeOnly ? { key: "active", label: "Active batches" } : null,
  ].filter((item): item is { key: string; label: string } => Boolean(item));
  const statusLine = error ? "Batches could not be loaded." : "";

  return (
    <RegisterPage>
      <Notes error={error} />
      <TruncationNote truncated={catalog.truncated} />
      <ListToolbar
        title="Batches"
        searchLabel="Search batches"
        placeholder="Batch name"
        query={query}
        onQuery={setQuery}
        onSearch={() => write({ q: query.trim() })}
        sort={sort}
        sortOptions={BATCH_SORTS}
        onSort={(value) => write({ sort: value === "name" ? "" : value })}
        onOpenFilters={() => {
          setDraft({ status, lifecycle: lifecycle || (activeOnly ? "open" : "") });
          setFiltersOpen(true);
        }}
        actions={canCorrect ? (
          <button type="button" onClick={() => { setAdding(true); setError(""); }}>
            Add batch
          </button>
        ) : null}
        summary={statusLine}
        chips={chips}
        onRemove={(key) => {
          if (key === "q") setQuery("");
          write(key === "active" ? { active: "" } : { [key]: "" });
        }}
        onClear={clearFilters}
        filtered={pageFiltered}
      />
      {view.total === 0 ? <p>{pageFiltered || branchId || courseId || period || batchId ? "No batches match." : "No batches yet."}</p> : null}
      <div className="person-card-viewport" ref={viewportRef}>
        {view.total > 0 ? (
          <div className="table-wrap">
            <table className="people-table batches-table">
              <caption className="sr-only">Batches</caption>
              <thead>
                <tr>
                  <th className="batches-primary">Batch</th>
                  <th className="batches-intake">Intake</th>
                  <th>Status</th>
                  <th>Dates and schedule</th>
                </tr>
              </thead>
              <tbody>
                {view.items.map((row) => {
                  const intake = intakeLabel(row.session_key);
                  const intakeShown = intake && intake !== "Not recorded" ? intake : "";
                  const dates = dateRange(row.started_on, row.ended_on);
                  const line = [
                    showBranch && row.branch_id ? branchName(row.branch_id) : "",
                    showCourse && row.course_id ? courseName(row.course_id) : "",
                  ].filter(Boolean).join(" · ");
                  const status = catalogStatus(row);
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="person-cell">
                          <Link to={batchHref(row)}>{row.name}</Link>
                          {line ? <span className="meta">{line}</span> : null}
                        </div>
                      </td>
                      <td className="batches-intake">{intakeShown || "—"}</td>
                      <td><span className={`status-pill is-${status.tone}`}>{status.label}</span></td>
                      <td>
                        {dates || row.timings ? (
                          <div className="person-cell">
                            {dates ? <span>{dates}</span> : null}
                            {row.timings ? <span className="meta">{row.timings}</span> : null}
                          </div>
                        ) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      <Pager from={view.from} to={view.to} total={view.total} page={view.page} pages={view.pages} onPage={(page) => write({ page: page <= 1 ? "" : String(page) }, false)} />
      {adding ? (
        <BatchForm
          courses={byName(catalog.courses)}
          courseId={courseId || catalog.courses[0]?.id || ""}
          branchId={branchId}
          branchesFor={branchesFor}
          onClose={() => setAdding(false)}
          onSaved={async (name) => { notify(`Added ${name}.`); setAdding(false); await reload(); }}
        />
      ) : null}
      {filtersOpen ? (
        <StudentDialog title="Filters" onClose={() => setFiltersOpen(false)}>
          <form className="form-grid" onSubmit={applyFilters}>
            <label>Catalog status
              <select aria-label="Catalog status" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}>
                <option value="">Any catalog status</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label>Batch lifecycle
              <select aria-label="Batch lifecycle" value={draft.lifecycle} onChange={(event) => setDraft({ ...draft, lifecycle: event.target.value })}>
                <option value="">Any lifecycle</option>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <p className="meta span-2">Branch, course, intake, and batch stay in Working in. Open means no end date; closed means an end date is set.</p>
            <FilterActions onReset={() => setDraft({ status: "", lifecycle: "" })} onClose={() => setFiltersOpen(false)} />
          </form>
        </StudentDialog>
      ) : null}
    </RegisterPage>
  );
}

function BatchForm({
  courses,
  courseId,
  branchId: preferredBranch,
  branchesFor,
  onClose,
  onSaved,
}: {
  courses: Row[];
  courseId: string;
  branchId?: string;
  branchesFor: (courseId: string) => Row[];
  onClose: () => void;
  onSaved: (name: string) => Promise<void>;
}) {
  const [selectedCourse, setSelectedCourse] = useState(courseId);
  const branches = branchesFor(selectedCourse);
  const [branchId, setBranchId] = useState(
    preferredBranch && branches.some((row) => row.id === preferredBranch) ? preferredBranch : branches[0]?.id || "",
  );
  const [name, setName] = useState("");
  const [startedOn, setStartedOn] = useState("");
  const [endedOn, setEndedOn] = useState("");
  const [timings, setTimings] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dirty = Boolean(name.trim() || startedOn || endedOn || timings);

  function chooseCourse(id: string) {
    setSelectedCourse(id);
    const nextBranches = branchesFor(id);
    setBranchId(
      preferredBranch && nextBranches.some((row) => row.id === preferredBranch) ? preferredBranch : nextBranches[0]?.id || "",
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCourse) {
      setError("Add a course before adding a batch.");
      return;
    }
    if (!branchId) {
      setError("Offer this course at a branch before adding a batch.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/branches/${branchId}/batches`, {
        method: "POST",
        body: JSON.stringify({ course_id: selectedCourse, name, started_on: startedOn, ended_on: endedOn, timings }),
      });
      await onSaved(name.trim());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the batch.");
      setSaving(false);
    }
  }
  return (
    <StudentDialog title="Add batch" onClose={onClose} dirty={dirty && !saving}>
      <form className="form-grid" onSubmit={save}>
        <label>Course
          <select value={selectedCourse} aria-label="Course" onChange={(event) => chooseCourse(event.target.value)}>
            {courses.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label>Branch
          <select value={branchId} aria-label="Branch" onChange={(event) => setBranchId(event.target.value)}>
            {branches.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label className="span-2">Cohort name
          <input value={name} aria-label="Batch name" onChange={(event) => setName(event.target.value)} autoFocus />
        </label>
        <p className="meta span-2">A month and year in the name records the intake. Dates and schedule are optional.</p>
        <label>Start date
          <input type="date" value={startedOn} aria-label="Start date" onChange={(event) => setStartedOn(event.target.value)} />
        </label>
        <label>End date
          <input type="date" value={endedOn} aria-label="End date" onChange={(event) => setEndedOn(event.target.value)} />
        </label>
        <label className="span-2">Schedule
          <input value={timings} aria-label="Schedule" onChange={(event) => setTimings(event.target.value)} />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Add batch"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}
