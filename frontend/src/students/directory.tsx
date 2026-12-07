import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ListToolbar, Pager } from "../academics/lists";
import { api, Session } from "../api";
import { notify } from "../notify";
import { RegisterPage } from "../layouts/PageShells";
import { Button, FilterActions, Icon, keepPlaceScope, Menu, scopedNewHref, StudentDialog, useViewportTablePageSize } from "../ui";
import { StudentEnrollment, StudentFilters, recordedName, safeBatchWorkspace, studentRecordHref } from "./links";
import { StudentDetailDialog } from "./profile";

type Row = { id: string; name: string; archived?: boolean; student_code?: string };
type Catalog = { students: Row[] };
type Preview = {
  source: string;
  target: string;
  source_code?: string;
  target_code?: string;
  move: string[];
  kept_separate: string[];
  moves?: StudentEnrollment[];
  kept?: StudentEnrollment[];
  alias: string;
  results_filling?: number;
  results_kept?: number;
  recovery?: string;
};

function Notes({ error }: { error: string }) {
  if (!error) return null;
  return <p className="error" role="alert">{error}</p>;
}

type StudentActions = { edit: boolean; card: boolean };
type StudentRow = {
  id: string;
  student_code: string;
  display_name: string;
  archived?: boolean;
  contact?: string | null;
  enrollments: StudentEnrollment[];
  actions: StudentActions;
};
type FilterDraft = {
  enrollment: string;
  includeArchived: boolean;
};

function readStudentFilters(params: URLSearchParams): StudentFilters {
  return {
    q: params.get("q") || "",
    branch_id: params.get("branch_id") || "",
    course_id: params.get("course_id") || "",
    batch_id: params.get("batch_id") || "",
  };
}

const SORT_FIELDS = ["name", "code", "branch", "course", "batch", "started", "ended", "status"] as const;
type SortField = (typeof SORT_FIELDS)[number];

function currentEnrollments(rows: StudentEnrollment[]) {
  return rows.filter((item) => !item.ended_on && item.status !== "historical");
}

function enrollmentSummary(rows: StudentEnrollment[]) {
  const current = currentEnrollments(rows);
  const shown = current.length ? current : rows;
  if (!shown.length) return "No enrollment in this view";
  if (shown.length === 1) {
    return [shown[0].branch_name, shown[0].course_name, shown[0].batch_name].filter(Boolean).join(" · ") || "Enrollment recorded";
  }
  return `${shown.length} ${current.length ? "current" : "matching"} enrollments in this view`;
}

function personStatus(archived?: boolean) {
  return archived ? "Archived" : "Active";
}

const SORT_OPTIONS = [
  ["name:asc", "Name, A to Z"],
  ["name:desc", "Name, Z to A"],
  ["code:asc", "Student ID, A to Z"],
  ["code:desc", "Student ID, Z to A"],
  ["branch:asc", "Branch, A to Z"],
  ["branch:desc", "Branch, Z to A"],
  ["course:asc", "Course, A to Z"],
  ["course:desc", "Course, Z to A"],
  ["batch:asc", "Batch, A to Z"],
  ["batch:desc", "Batch, Z to A"],
  ["started:asc", "From, earliest"],
  ["started:desc", "From, latest"],
  ["ended:asc", "Until, earliest"],
  ["ended:desc", "Until, latest"],
  ["status:asc", "Enrollment status, A to Z"],
  ["status:desc", "Enrollment status, Z to A"],
] as const;

function sortToken(field: SortField, direction: "asc" | "desc") {
  return `${field}:${direction}`;
}

function readSort(value: string | null): SortField {
  return SORT_FIELDS.includes(value as SortField) ? value as SortField : "name";
}

function writeSort(next: URLSearchParams, field: SortField, direction: "asc" | "desc") {
  if (field === "name") next.delete("sort");
  else next.set("sort", field);
  if (direction === "desc") next.set("direction", "desc");
  else next.delete("direction");
}

function personMatches(row: Row, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return false;
  return `${row.student_code || ""} ${row.name}`.toLowerCase().includes(needle);
}

function enrollmentLine(item: StudentEnrollment) {
  return [item.branch_name, item.course_name, item.batch_name].filter(Boolean).join(" · ");
}

function MergeDialog({ catalog, onClose, onMerged }: { catalog: Catalog; onClose: () => void; onMerged: () => void }) {
  const people = catalog.students.filter((row) => !row.archived);
  const [sourceQuery, setSourceQuery] = useState("");
  const [targetQuery, setTargetQuery] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewFor, setPreviewFor] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pair = `${sourceId}|${targetId}`;
  const source = people.find((row) => row.id === sourceId);
  const target = people.find((row) => row.id === targetId);
  const samePerson = Boolean(sourceId && targetId && sourceId === targetId);
  const canPreview = Boolean(sourceId && targetId && !samePerson);
  const previewReady = Boolean(preview && previewFor === pair);
  const dirty = Boolean(sourceId || targetId || sourceQuery.trim() || targetQuery.trim());

  function chooseSource(id: string) {
    setSourceId(id);
    setPreview(null);
    setAcknowledged(false);
    if (id) {
      const row = people.find((item) => item.id === id);
      if (row) setSourceQuery(row.name);
    }
  }

  function chooseTarget(id: string) {
    setTargetId(id);
    setPreview(null);
    setAcknowledged(false);
    if (id) {
      const row = people.find((item) => item.id === id);
      if (row) setTargetQuery(row.name);
    }
  }

  function clearSource() {
    setSourceId("");
    setSourceQuery("");
    setPreview(null);
    setAcknowledged(false);
  }

  function clearTarget() {
    setTargetId("");
    setTargetQuery("");
    setPreview(null);
    setAcknowledged(false);
  }

  async function previewMerge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPreview || busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await api<Preview>("/api/v1/students/merge-preview", {
        method: "POST",
        body: JSON.stringify({ source_id: sourceId, target_id: targetId }),
      });
      setPreview(result);
      setPreviewFor(pair);
      setAcknowledged(false);
    } catch (reason) {
      setPreview(null);
      setError(reason instanceof Error ? reason.message : "Could not preview the merge.");
    } finally {
      setBusy(false);
    }
  }

  async function merge() {
    if (!previewReady || !acknowledged || busy) return;
    setError("");
    setBusy(true);
    try {
      await api("/api/v1/students/merge", {
        method: "POST",
        body: JSON.stringify({ source_id: sourceId, target_id: targetId, acknowledge: true }),
      });
      onMerged();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not merge.");
    } finally {
      setBusy(false);
    }
  }

  function picker(query: string, selected: string, onChoose: (id: string) => void, label: string) {
    if (!query.trim()) return null;
    const matches = people.filter((row) => personMatches(row, query) && row.id !== selected).slice(0, 8);
    return (
      <div className="picker" role="listbox" aria-label={label}>
        {matches.length === 0 ? <p className="meta">No students match.</p> : null}
        {matches.map((row) => (
          <button key={row.id} type="button" role="option" aria-selected={row.id === selected} onClick={() => onChoose(row.id)}>
            <strong>{row.name}</strong>
            <span>{row.student_code || "No id"}</span>
          </button>
        ))}
      </div>
    );
  }

  function choice(row: Row, role: "source" | "keep", onClear: () => void) {
    return (
      <div className="merge-choice" data-role={role}>
        <strong>{row.name}</strong>
        <span className="meta">{row.student_code || "No id"}</span>
        <button type="button" className="quiet" onClick={onClear}>Clear</button>
      </div>
    );
  }

  const moves = preview?.moves || [];
  const kept = preview?.kept || [];

  return (
    <StudentDialog title="Merge students" onClose={onClose} dirty={dirty}>
      <form className="merge-dialog" onSubmit={previewMerge}>
        <p className="meta">Source is archived into the student you keep. The source name is stored as a previous name.</p>
        <div className="merge-columns">
          <div className="merge-column">
            <h3>Source</h3>
            <p className="meta">Archived after merge</p>
            <label className="merge-search">
              <span className="sr-only">Search source student</span>
              <input
                value={sourceQuery}
                onChange={(event) => {
                  setSourceQuery(event.target.value);
                  if (sourceId) setSourceId("");
                  setPreview(null);
                  setAcknowledged(false);
                }}
                placeholder="Name or student id"
                autoComplete="off"
              />
            </label>
            {source ? choice(source, "source", clearSource) : null}
            {!source ? picker(sourceQuery, sourceId, chooseSource, "Source students") : null}
          </div>
          <div className="merge-arrow" aria-hidden="true">→</div>
          <div className="merge-column">
            <h3>Keep</h3>
            <p className="meta">Remains active</p>
            <label className="merge-search">
              <span className="sr-only">Search student to keep</span>
              <input
                value={targetQuery}
                onChange={(event) => {
                  setTargetQuery(event.target.value);
                  if (targetId) setTargetId("");
                  setPreview(null);
                  setAcknowledged(false);
                }}
                placeholder="Name or student id"
                autoComplete="off"
              />
            </label>
            {target ? choice(target, "keep", clearTarget) : null}
            {!target ? picker(targetQuery, targetId, chooseTarget, "Students to keep") : null}
          </div>
        </div>
        {samePerson ? <p className="error" role="alert">Choose two different students.</p> : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        {previewReady && preview ? (
          <section className="merge-preview">
            <h3>Impact</h3>
            <p className="merge-preview-lead">
              <strong>{preview.source_code || "Source"} · {preview.source}</strong>
              <span aria-hidden="true"> → </span>
              <strong>{preview.target_code || "Keep"} · {preview.target}</strong>
            </p>
            <dl className="merge-impact">
              <div>
                <dt>Enrollments that move</dt>
                <dd>{moves.length === 0 ? "None" : moves.map(enrollmentLine).join("; ")}</dd>
              </div>
              <div>
                <dt>Already on kept student</dt>
                <dd>{kept.length === 0 ? "None" : kept.map(enrollmentLine).join("; ")}</dd>
              </div>
              <div>
                <dt>Results filling gaps</dt>
                <dd>{preview.results_filling ?? 0}</dd>
              </div>
              <div>
                <dt>Results left on source</dt>
                <dd>{preview.results_kept ?? 0}</dd>
              </div>
            </dl>
            <p className="meta">Source name is kept as a previous name. {preview.recovery || "This merge cannot be undone."}</p>
            <label className="checkbox-row">
              <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
              I have reviewed this impact
            </label>
          </section>
        ) : null}
        <div className="dialog-actions">
          {previewReady ? (
            <Button type="button" variant="destructive" onClick={merge} disabled={!acknowledged || busy} pending={busy} pendingLabel="Merging…">
              Confirm merge
            </Button>
          ) : (
            <Button type="submit" disabled={!canPreview || busy} pending={busy} pendingLabel="Working…">
              Preview impact
            </Button>
          )}
        </div>
      </form>
    </StudentDialog>
  );
}

export function StudentsPage({ session }: { session: Session }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const applied = readStudentFilters(params);
  const openStudentId = params.get("student") || "";
  const sort = readSort(params.get("sort"));
  const direction = params.get("direction") === "desc" ? "desc" : "asc";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const canMerge = session.actions.includes("catalog.manage");
  const canAdmit = session.actions.includes("student.manage");
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageSize = useViewportTablePageSize(viewportRef);
  const [query, setQuery] = useState(applied.q);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [listNonce, setListNonce] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const period = params.get("period") || "";
  const enrollment = ["current", "historical", "none"].includes(params.get("enrollment") || "") ? params.get("enrollment") || "" : "";
  const includeArchived = params.get("include_archived") === "1";
  const appliedDraft = (): FilterDraft => ({
    enrollment,
    includeArchived,
  });
  const [filterDraft, setFilterDraft] = useState<FilterDraft>(appliedDraft);
  const listKey = [applied.q, applied.branch_id, applied.course_id, applied.batch_id, period, enrollment, includeArchived, sort, direction, page, pageSize, listNonce].join("|");

  useEffect(() => {
    setQuery(applied.q);
  }, [applied.q]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const trimmed = query.trim();
      if (trimmed === applied.q) return;
      const next = new URLSearchParams(params);
      next.delete("student");
      next.delete("page");
      if (trimmed) next.set("q", trimmed);
      else next.delete("q");
      setParams(next);
    }, 300);
    return () => window.clearTimeout(handle);
  }, [query, applied.q, params, setParams]);

  useEffect(() => {
    if (!canMerge) return;
    api<Catalog>("/api/v1/catalog").then(setCatalog).catch((reason: Error) => setError(reason.message));
  }, [canMerge, listNonce]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const search = new URLSearchParams();
    if (applied.q) search.set("q", applied.q);
    if (applied.branch_id) search.set("branch_id", applied.branch_id);
    if (applied.course_id) search.set("course_id", applied.course_id);
    if (applied.batch_id) search.set("batch_id", applied.batch_id);
    if (period) search.set("period", period);
    if (enrollment) search.set("enrollment", enrollment);
    if (includeArchived) search.set("include_archived", "1");
    if (sort !== "name") search.set("sort", sort);
    if (direction === "desc") search.set("direction", "desc");
    search.set("page", String(page));
    search.set("page_size", String(pageSize));
    api<{ items: StudentRow[]; total: number; pages: number }>(`/api/v1/students?${search.toString()}`)
      .then((result) => {
        if (cancelled) return;
        setStudents(result.items);
        setTotal(result.total);
        setPages(result.pages);
        setError("");
      })
      .catch((reason: Error) => {
        if (!cancelled) setError(reason.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [listKey]);

  function write(next: URLSearchParams) {
    setParams(next);
  }

  function commitSearch() {
    const trimmed = query.trim();
    if (trimmed === applied.q) return;
    const next = new URLSearchParams(params);
    next.delete("student");
    next.delete("page");
    if (trimmed) next.set("q", trimmed);
    else next.delete("q");
    write(next);
  }

  function applySort(value: string) {
    const [field, nextDirection] = value.split(":");
    const next = new URLSearchParams(params);
    next.delete("student");
    next.delete("page");
    writeSort(next, readSort(field), nextDirection === "desc" ? "desc" : "asc");
    write(next);
  }

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("student");
    const writeField = (key: string, value: string) => { if (value) next.set(key, value); else next.delete(key); };
    writeField("enrollment", ["current", "historical", "none"].includes(filterDraft.enrollment) ? filterDraft.enrollment : "");
    if (filterDraft.includeArchived) next.set("include_archived", "1");
    else next.delete("include_archived");
    write(next);
    setFiltersOpen(false);
  }

  function removeChip(key: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("student");
    if (key === "q") {
      next.delete("q");
      setQuery("");
    } else next.delete(key);
    write(next);
  }

  function clearFilters() {
    setQuery("");
    const next = keepPlaceScope(params, new URLSearchParams());
    next.delete("enrollment");
    next.delete("include_archived");
    next.delete("student");
    if (sort !== "name") next.set("sort", sort);
    if (direction === "desc") next.set("direction", "desc");
    write(next);
  }

  function setPage(value: number) {
    const next = new URLSearchParams(params);
    next.delete("student");
    if (value <= 1) next.delete("page");
    else next.set("page", String(value));
    write(next);
  }

  function listPath() {
    const next = new URLSearchParams(params);
    next.delete("student");
    next.delete("section");
    next.delete("edit");
    next.delete("scope");
    next.delete("returnTo");
    const search = next.toString();
    return search ? `/students?${search}` : "/students";
  }

  function closeStudent() {
    const batchBack = safeBatchWorkspace(params.get("returnTo"));
    if (batchBack) {
      navigate(batchBack);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete("student");
    next.delete("section");
    next.delete("edit");
    next.delete("scope");
    next.delete("returnTo");
    setParams(next);
  }

  const rangeFrom = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeTo = Math.min(total, (page - 1) * pageSize + students.length);
  const path = listPath();
  const pageFiltered = Boolean(applied.q || enrollment || includeArchived);
  const enrollmentLabel = enrollment === "current" ? "Currently enrolled" : enrollment === "historical" ? "Historical enrollment" : enrollment === "none" ? "No matching enrollment" : "";
  const chips: { key: string; label: string }[] = [];
  if (applied.q) chips.push({ key: "q", label: applied.q });
  if (enrollmentLabel) chips.push({ key: "enrollment", label: enrollmentLabel });
  if (includeArchived) chips.push({ key: "include_archived", label: "Include archived" });
  const token = sortToken(sort, direction);
  const admitHref = scopedNewHref("/students/admissions", params);

  return (
    <RegisterPage>
      <ListToolbar
        title="Students"
        searchLabel="Search students"
        placeholder="Name, student ID, previous name, or contact"
        query={query}
        onQuery={setQuery}
        onSearch={commitSearch}
        sort={token}
        sortOptions={SORT_OPTIONS}
        onSort={applySort}
        onOpenFilters={() => { setFilterDraft(appliedDraft()); setFiltersOpen(true); setAddOpen(false); }}
        actions={canAdmit || canMerge ? (
          <Menu
            open={addOpen}
            onOpenChange={setAddOpen}
            label="Actions"
            variant="actions"
            align="end"
            actions
          >
            {canAdmit ? (
              <Link role="menuitem" to={admitHref} onClick={() => setAddOpen(false)}>
                <Icon name="add" />
                <span className="register-bar-action-copy">
                  <strong>New admission</strong>
                  <span>Open the admission form</span>
                </span>
              </Link>
            ) : null}
            {canMerge ? (
              <button type="button" role="menuitem" onClick={() => { setAddOpen(false); setMerging(true); }}>
                <Icon name="edit" />
                <span className="register-bar-action-copy">
                  <strong>Merge students</strong>
                  <span>Combine duplicate people</span>
                </span>
              </button>
            ) : null}
          </Menu>
        ) : null}
        summary={loading || error ? (error ? "Students could not be loaded." : students.length ? "Updating…" : "Loading students…") : undefined}
        chips={chips}
        onRemove={removeChip}
        onClear={clearFilters}
        filtered={pageFiltered}
      />
      <Notes error={error} />
      {error ? <Button variant="secondary" onClick={() => setListNonce((value) => value + 1)}>Retry</Button> : null}
      {!loading && !error && total === 0 ? <p>{pageFiltered || applied.branch_id || applied.course_id || applied.batch_id || period ? "No students match." : "No students yet."}</p> : null}
      <div ref={viewportRef}>
        {students.length > 0 ? (
          <div className="table-wrap">
            <table className="people-table directory">
              <caption className="sr-only">Students for the current filters</caption>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Student ID</th>
                  <th>Enrollment</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {students.map((row) => (
                  <tr key={row.id}>
                    <td className="person">
                      <div className="person-cell">
                        <Link to={studentRecordHref(row.id, path, applied)}>{recordedName(row.display_name)}</Link>
                        <span className="meta">{row.contact || "No contact"}</span>
                      </div>
                    </td>
                    <td>{row.student_code || "No student ID"}</td>
                    <td className="person">{enrollmentSummary(row.enrollments)}</td>
                    <td>
                      <span className={row.archived ? "status-pill is-archived" : "status-pill is-active"}>{personStatus(row.archived)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      {!error && total > 0 ? (
        <Pager from={rangeFrom} to={rangeTo} total={total} page={page} pages={pages} onPage={setPage} />
      ) : null}
      {filtersOpen ? (
        <StudentDialog title="Filters" onClose={() => setFiltersOpen(false)}>
          <form className="form-grid" onSubmit={applyFilters}>
            <label className="span-2">Enrollment
              <select aria-label="Enrollment" value={filterDraft.enrollment} onChange={(event) => setFilterDraft({ ...filterDraft, enrollment: event.target.value })}>
                <option value="">Any enrollment in this view</option>
                <option value="current">Currently enrolled</option>
                <option value="historical">Historical enrollment</option>
                <option value="none">No matching enrollment</option>
              </select>
            </label>
            <label className="checkbox-row span-2">
              <input type="checkbox" checked={filterDraft.includeArchived} onChange={(event) => setFilterDraft({ ...filterDraft, includeArchived: event.target.checked })} />
              Include archived
            </label>
            <FilterActions onReset={() => setFilterDraft({ enrollment: "", includeArchived: false })} onClose={() => setFiltersOpen(false)} />
          </form>
        </StudentDialog>
      ) : null}
      {merging && catalog ? (
        <MergeDialog
          catalog={catalog}
          onClose={() => setMerging(false)}
          onMerged={() => {
            notify("Merged. The source student is archived and the remaining student keeps both names.");
            setListNonce((value) => value + 1);
          }}
        />
      ) : null}
      {merging && !catalog ? <p role="status">Loading students for merge…</p> : null}
      {openStudentId ? (
        <StudentDetailDialog
          studentId={openStudentId}
          onClose={closeStudent}
          onMutated={() => setListNonce((value) => value + 1)}
        />
      ) : null}
    </RegisterPage>
  );
}

