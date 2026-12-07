import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, Session } from "../api";
import { Band, BandFields, bandsPayload, bandsReady, draftsFrom } from "../bands";
import { notify } from "../notify";
import { useRecordLabel } from "../orientation";
import { safeAcademicReturn } from "../students";
import { catalogStatus, courseStatus, Icon, Menu, StudentDialog, moveTab, useViewportTablePageSize } from "../ui";
import { CourseAssessmentTypesPanel } from "./assessmentTypes";
import { CourseSyllabusPanel } from "./syllabus";
import { SyllabusState } from "./syllabusTypes";
import { FilterActions, ListToolbar, Pager, TruncationNote, compareText, pageOf, putParam, readChoice, sortParts, usePageClamp } from "./lists";
import { RecordPage, RegisterPage } from "../layouts/PageShells";
import { CatalogKind, Notes, Row, byName, useCatalog, CatalogEditor } from "./catalogShared";

const COURSE_SORTS = [["name", "Name A–Z"], ["name_desc", "Name Z–A"]] as const;

export function CoursesPage({ session }: { session: Session }) {
  const navigate = useNavigate();
  const { catalog, error, reload, setError } = useCatalog();
  const [params, setParams] = useSearchParams();
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageSize = useViewportTablePageSize(viewportRef);
  const [addingCourse, setAddingCourse] = useState(false);
  const [courseName, setCourseName] = useState("");
  const [query, setQuery] = useState(params.get("q") || "");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const canCorrect = session.actions.includes("catalog.correct") || session.actions.includes("catalog.manage");
  const requested = params.get("course") || "";
  const returnBranch = params.get("return_branch") || "";
  useEffect(() => { setQuery(params.get("q") || ""); }, [params]);

  const status = readChoice(params, "status", ["active", "archived"]);
  const branchId = catalog?.branches.some((row) => row.id === params.get("branch_id")) ? params.get("branch_id") || "" : "";
  const sort = readChoice(params, "sort", COURSE_SORTS.map(([value]) => value)) || "name";
  const requestedPage = Math.max(1, Number(params.get("page")) || 1);
  const [draft, setDraft] = useState({ status, branchId });
  const needle = (params.get("q") || "").trim().toLowerCase();
  const direction = sortParts(sort).direction;

  function branchesFor(courseId: string) {
    return byName((catalog?.offerings || [])
      .filter((item) => item.course_id === courseId)
      .map((item) => catalog?.branches.find((branch) => branch.id === item.branch_id))
      .filter((branch): branch is Row => Boolean(branch)));
  }

  const matched = (catalog?.courses || []).filter((row) => {
    if (needle && !row.name.toLowerCase().includes(needle)) return false;
    if (status === "active" && row.archived) return false;
    if (status === "archived" && !row.archived) return false;
    if (branchId && !branchesFor(row.id).some((branch) => branch.id === branchId)) return false;
    return true;
  }).sort((left, right) => compareText(left.name, right.name, direction) || left.id.localeCompare(right.id));
  const view = pageOf(matched, requestedPage, pageSize);
  usePageClamp(catalog ? requestedPage : 1, catalog ? view.page : 1, params, setParams);

  if (!catalog) {
    return <section className="panel">{error ? <p className="error" role="alert">{error}</p> : <p>Loading courses…</p>}</section>;
  }
  if (catalog.courses.some((row) => row.id === requested)) {
    return <Navigate to={`/courses/${requested}`} replace />;
  }

  function write(patch: Record<string, string>, resetPage = true) {
    const next = new URLSearchParams(params);
    next.delete("course");
    for (const [key, value] of Object.entries(patch)) putParam(next, key, value);
    if (resetPage) next.delete("page");
    setParams(next);
  }

  async function addCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const created = await api<{ id: string }>("/api/v1/courses", { method: "POST", body: JSON.stringify({ name: courseName.trim() }) });
      await reload();
      setAddingCourse(false);
      setCourseName("");
      notify("Added the course.");
      if (returnBranch && catalog?.branches.some((row) => row.id === returnBranch)) {
        navigate(`/institute/branches/${returnBranch}?section=courses&offer=1`);
      } else {
        navigate(`/courses/${created.id}`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the course.");
    }
  }

  const branchName = catalog.branches.find((row) => row.id === branchId)?.name || "Selected branch";
  const filtered = Boolean(needle || status || branchId);
  const chips = [
    needle ? { key: "q", label: `Search: ${params.get("q")}` } : null,
    status ? { key: "status", label: status === "archived" ? "Archived" : "Active" } : null,
    branchId ? { key: "branch_id", label: branchName } : null,
  ].filter((item): item is { key: string; label: string } => Boolean(item));
  const summary = error ? "Courses could not be loaded." : view.total === 0 ? "0 courses" : `${view.from}–${view.to} of ${view.total}`;

  return (
    <RegisterPage
      eyebrow="Courses"
      title="Courses"
      actions={canCorrect ? (
        <button type="button" onClick={() => { setAddingCourse(true); setCourseName(""); setError(""); }}>Add course</button>
      ) : null}
    >
      <Notes error={error} />
      {returnBranch ? <p className="meta">After this course is added, you return to the branch to offer it.</p> : null}
      <TruncationNote truncated={catalog.truncated} />
      <ListToolbar
        searchLabel="Search courses"
        placeholder="Course name"
        query={query}
        onQuery={setQuery}
        onSearch={() => write({ q: query.trim() })}
        sort={sort}
        sortOptions={COURSE_SORTS}
        onSort={(value) => write({ sort: value === "name" ? "" : value })}
        onOpenFilters={() => { setDraft({ status, branchId }); setFiltersOpen(true); }}
        summary={summary}
        chips={chips}
        onRemove={(key) => write({ [key]: "" })}
        onClear={() => write({ q: "", status: "", branch_id: "" })}
        filtered={filtered}
      />
      {view.total === 0 ? <p>{filtered ? "No courses match." : "No courses yet."}</p> : null}
      <div className="person-card-viewport" ref={viewportRef}>
        {view.total > 0 ? (
          <div className="table-wrap">
            <table className="people-table">
              <caption className="sr-only">Courses</caption>
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Offered at</th>
                  <th>Subjects</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {view.items.map((row) => {
                  const branches = branchesFor(row.id);
                  const subjects = byName(catalog.subjects.filter((subject) => subject.course_id === row.id));
                  const offered = branches.length === 0
                    ? "Not offered at a branch yet"
                    : branches.length <= 3
                      ? branches.map((branch) => branch.name).join(", ")
                      : `Offered at ${branches.length} branches`;
                  const curriculum = subjects.length === 0
                    ? "No subjects yet"
                    : subjects.length <= 4
                      ? subjects.map((subject) => subject.name).join(", ")
                      : `${subjects.length} subjects`;
                  const status = courseStatus(row);
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="person-cell">
                          <Link to={`/courses/${row.id}`}>{row.name}</Link>
                        </div>
                      </td>
                      <td>{offered}</td>
                      <td>{curriculum}</td>
                      <td><span className={`status-pill is-${status.tone}`}>{status.label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      <Pager from={view.from} to={view.to} total={view.total} page={view.page} pages={view.pages} onPage={(page) => write({ page: page <= 1 ? "" : String(page) }, false)} />
      {addingCourse ? (
        <StudentDialog title="Add course" onClose={() => setAddingCourse(false)} dirty={Boolean(courseName.trim())}>
          <form onSubmit={addCourse}>
            <label>Name
              <input value={courseName} aria-label="Course name" onChange={(event) => setCourseName(event.target.value)} />
            </label>
            {error ? <p className="error" role="alert">{error}</p> : null}
            <div className="dialog-actions">
              <button type="button" className="quiet" onClick={() => setAddingCourse(false)}>Cancel</button>
              <button type="submit" disabled={!courseName.trim()}>Add course</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
      {filtersOpen ? (
        <StudentDialog title="Filters" onClose={() => setFiltersOpen(false)}>
          <form className="form-grid" onSubmit={(event) => { event.preventDefault(); write({ status: draft.status, branch_id: draft.branchId }); setFiltersOpen(false); }}>
            <label>Status
              <select aria-label="Status" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}>
                <option value="">Any status</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label>Offered at
              <select aria-label="Offered at" value={draft.branchId} onChange={(event) => setDraft({ ...draft, branchId: event.target.value })}>
                <option value="">Any branch</option>
                {byName(catalog.branches).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}{branch.archived ? " (Archived)" : ""}</option>)}
              </select>
            </label>
            <FilterActions onReset={() => setDraft({ status: "", branchId: "" })} onClose={() => setFiltersOpen(false)} />
          </form>
        </StudentDialog>
      ) : null}
    </RegisterPage>
  );
}

export function CoursePage({ session }: { session: Session }) {
  const { courseId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { catalog, error, correct, reload } = useCatalog();
  const [editing, setEditing] = useState<{ kind: CatalogKind; row: Row } | null>(null);
  const [bandEditor, setBandEditor] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [defaults, setDefaults] = useState<Band[] | null>(null);
  const [outlineCount, setOutlineCount] = useState<number | null>(null);
  const [outlinePublished, setOutlinePublished] = useState(false);
  const [assessmentCount, setAssessmentCount] = useState<number | null>(null);
  const canCorrect = session.actions.includes("catalog.correct") || session.actions.includes("catalog.manage");
  const course = catalog?.courses.find((row) => row.id === courseId);
  useEffect(() => {
    api<{ bands?: Band[] }>("/api/v1/policies/active")
      .then((policy) => setDefaults(policy.bands || null))
      .catch(() => setDefaults(null));
  }, []);
  useEffect(() => {
    if (!courseId) return;
    let cancelled = false;
    setOutlineCount(null);
    setOutlinePublished(false);
    setAssessmentCount(null);
    Promise.all([
      api<SyllabusState>(`/api/v1/courses/${courseId}/syllabus`).catch(() => null),
      api<{ items: { id: string }[] }>(`/api/v1/courses/${courseId}/assessment-types`).catch(() => null),
    ]).then(([syllabus, types]) => {
      if (cancelled) return;
      setOutlineCount(syllabus ? syllabus.items.length : 0);
      setOutlinePublished(Boolean(syllabus?.published));
      setAssessmentCount(types ? types.items.length : 0);
    });
    return () => { cancelled = true; };
  }, [courseId]);
  useRecordLabel(course?.name || "");
  const chosenSection = readChoice(params, "section", ["curriculum", "syllabus", "assessment-types", "offered"]) || "overview";
  const section = (chosenSection === "curriculum" ? "syllabus" : chosenSection) as "overview" | "syllabus" | "assessment-types" | "offered";

  if (!catalog) {
    return <section className="panel">{error ? <p className="error" role="alert">{error}</p> : <p>Loading course…</p>}</section>;
  }
  if (!course) {
    return (
      <section className="panel">
        <Link className="quiet back-link" to="/courses">← Courses</Link>
        <p>This course is not in the catalog.</p>
      </section>
    );
  }
  const subjects = byName(catalog.subjects.filter((row) => row.course_id === course.id));
  const subjectIds = new Set(subjects.map((row) => row.id));
  const papers = catalog.papers.filter((row) => row.subject_id && subjectIds.has(row.subject_id));
  const offered = byName(catalog.offerings
    .filter((item) => item.course_id === course.id)
    .map((item) => catalog.branches.find((branch) => branch.id === item.branch_id))
    .filter((branch): branch is Row => Boolean(branch)));
  const relatedBatches = catalog.batches.filter((row) => row.course_id === course.id).sort((left, right) => compareText(left.name, right.name, "asc"));
  const activeBatches = relatedBatches.filter((row) => !row.archived && !row.closed);
  const closedBatches = relatedBatches.filter((row) => row.archived || row.closed);
  const bandList = course.bands?.length ? course.bands : (defaults || []);
  const listBack = safeAcademicReturn(params.get("returnTo")) || "/courses";
  const listBackLabel = listBack.startsWith("/batches") ? "← Batches" : listBack.startsWith("/institute") ? "← Branches" : "← Courses";

  function chooseSection(next: "overview" | "syllabus" | "assessment-types" | "offered") {
    const query = new URLSearchParams(params);
    putParam(query, "section", next === "overview" ? "" : next);
    setParams(query);
  }

  const summaryCards = [
    {
      key: "subjects",
      label: "Subjects",
      count: subjects.length,
      hint: papers.length ? `${papers.length} ${papers.length === 1 ? "paper" : "papers"}` : "On the curriculum",
      section: "syllabus" as const,
    },
    {
      key: "outline",
      label: "Outline items",
      count: outlineCount ?? "·",
      hint: outlineCount == null ? "Loading" : outlinePublished ? "Published for teaching" : "Draft only",
      section: "syllabus" as const,
      attention: outlineCount != null && outlineCount > 0 && !outlinePublished,
    },
    {
      key: "batches",
      label: "Active batches",
      count: activeBatches.length,
      hint: closedBatches.length ? `${closedBatches.length} closed or archived` : "Open cohorts",
      section: "offered" as const,
    },
    {
      key: "types",
      label: "Exam types",
      count: assessmentCount ?? "·",
      hint: assessmentCount == null ? "Loading" : assessmentCount ? "On this course" : "None yet",
      section: "assessment-types" as const,
    },
  ];

  return (
    <RecordPage
      eyebrow="Course"
      title={course.name}
      status={courseStatus(course)}
      lead={(
        <p className="meta">
          {[
            offered.length ? `${offered.length} ${offered.length === 1 ? "branch" : "branches"}` : "No branch yet",
            `${subjects.length} ${subjects.length === 1 ? "subject" : "subjects"}`,
            `${activeBatches.length} active ${activeBatches.length === 1 ? "batch" : "batches"}`,
          ].join(" · ")}
        </p>
      )}
      back={<Link className="quiet back-link" to={listBack}>{listBackLabel}</Link>}
      summary={(
        <ul className="overview-metric-grid batch-summary-cards" aria-label="Course summary">
          {summaryCards.map((card) => (
            <li key={card.key}>
              <button
                type="button"
                className={`overview-metric-card${card.attention ? " is-attention" : ""}${section === card.section ? " is-selected" : ""}`}
                onClick={() => chooseSection(card.section)}
              >
                <span className="overview-metric-label">{card.label}</span>
                <strong className="overview-metric-count">{card.count}</strong>
                <span className="overview-metric-hint">{card.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      tabs={(
        <nav className="page-tabs" role="tablist" aria-label="Course" onKeyDown={(event) => moveTab(event, ["overview", "syllabus", "assessment-types", "offered"] as const, section, chooseSection)}>
          <button type="button" role="tab" aria-selected={section === "overview"} onClick={() => chooseSection("overview")}>Overview</button>
          <button type="button" role="tab" aria-selected={section === "syllabus"} onClick={() => chooseSection("syllabus")}>
            Curriculum · {subjects.length}
          </button>
          <button type="button" role="tab" aria-selected={section === "assessment-types"} onClick={() => chooseSection("assessment-types")}>
            Exam types{assessmentCount != null ? ` · ${assessmentCount}` : ""}
          </button>
          <button type="button" role="tab" aria-selected={section === "offered"} onClick={() => chooseSection("offered")}>
            Where offered · {offered.length}
          </button>
        </nav>
      )}
      menu={(
        <Menu open={actionsOpen} onOpenChange={setActionsOpen} label="Actions" variant="actions" align="end" actions>
          {canCorrect ? (
            <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setEditing({ kind: "courses", row: course }); }}>
              <Icon name="edit" />
              <span className="register-bar-action-copy">
                <strong>Edit course</strong>
                <span>Name, notes, and archive</span>
              </span>
            </button>
          ) : null}
          {canCorrect ? (
            <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setBandEditor(true); }}>
              <Icon name="edit" />
              <span className="register-bar-action-copy">
                <strong>Edit bands</strong>
                <span>Performance bands for this course</span>
              </span>
            </button>
          ) : null}
          {canCorrect ? (
            <Link role="menuitem" to={`/forms?course_id=${course.id}`} onClick={() => setActionsOpen(false)}>
              <Icon name="view" />
              <span className="register-bar-action-copy">
                <strong>Application questions</strong>
                <span>Manage forms for this course</span>
              </span>
            </Link>
          ) : null}
          <Link role="menuitem" to={`/views?level=course&course_id=${course.id}`} onClick={() => setActionsOpen(false)}>
            <Icon name="view" />
            <span className="register-bar-action-copy">
              <strong>View performance</strong>
              <span>Academic view for this course</span>
            </span>
          </Link>
        </Menu>
      )}
    >
      <Notes error={error} />
      {section === "overview" ? (
        <>
          <ul className="overview-metric-grid course-overview-cards" aria-label="Course numbers">
            {([
              {
                key: "subjects",
                label: "Subjects",
                count: subjects.length,
                hint: papers.length ? `${papers.length} ${papers.length === 1 ? "paper" : "papers"}` : "On the curriculum",
                attention: false,
                section: "syllabus" as const,
              },
              {
                key: "outline",
                label: "Outline items",
                count: outlineCount ?? "·",
                hint: outlineCount == null ? "Loading…" : outlinePublished ? "Published for teaching" : "Draft only",
                attention: outlineCount != null && outlineCount > 0 && !outlinePublished,
                section: "syllabus" as const,
              },
              {
                key: "branches",
                label: "Branches",
                count: offered.length,
                hint: offered.length ? "Where this course is offered" : "Not offered yet",
                attention: false,
                section: "offered" as const,
              },
              {
                key: "active",
                label: "Active batches",
                count: activeBatches.length,
                hint: closedBatches.length ? `${closedBatches.length} closed or archived` : "Open cohorts",
                attention: false,
                section: "offered" as const,
              },
              {
                key: "types",
                label: "Exam types",
                count: assessmentCount ?? "·",
                hint: assessmentCount == null ? "Loading…" : assessmentCount ? "On this course" : "None yet",
                attention: false,
                section: "assessment-types" as const,
              },
              {
                key: "bands",
                label: "Performance bands",
                count: bandList.length,
                hint: course.bands?.length ? "Course-specific scale" : "Institute defaults",
                attention: false,
                section: null,
              },
            ]).map((card) => (
              <li key={card.key}>
                {card.section ? (
                  <button
                    type="button"
                    className={`overview-metric-card${card.attention ? " is-attention" : ""}`}
                    onClick={() => chooseSection(card.section)}
                  >
                    <span className="overview-metric-label">{card.label}</span>
                    <strong className="overview-metric-count">{card.count}</strong>
                    <span className="overview-metric-hint">{card.hint}</span>
                  </button>
                ) : (
                  <div className="overview-metric-card">
                    <span className="overview-metric-label">{card.label}</span>
                    <strong className="overview-metric-count">{card.count}</strong>
                    <span className="overview-metric-hint">{card.hint}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className={course.notes ? undefined : "meta"}>{course.notes || "No notes recorded."}</p>
          <div className="title-row">
            <h2>Performance bands</h2>
            {canCorrect ? <button type="button" className="quiet" onClick={() => setBandEditor(true)}>Edit bands</button> : null}
          </div>
          {bandList.length ? (
            <ul className="overview-metric-grid course-band-cards">
              {bandList.map((item) => (
                <li key={item.key || item.name}>
                  <div className="overview-metric-card course-band-card">
                    <span className="overview-metric-label">
                      {item.color ? <span className="band-swatch" style={{ background: item.color }} aria-hidden="true" /> : null}
                      {item.name}
                    </span>
                    <span className="overview-metric-hint">{item.phrase}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="meta">No performance bands are set yet.</p>
          )}
          {!course.bands?.length && defaults?.length ? (
            <p className="meta">These are the institute defaults. Set course bands from Actions when this course needs its own scale.</p>
          ) : null}
        </>
      ) : null}
      {section === "syllabus" ? <CourseSyllabusPanel courseId={course.id} canEdit={canCorrect && !course.archived} /> : null}
      {section === "assessment-types" ? (
        <CourseAssessmentTypesPanel courseId={course.id} canEdit={canCorrect && !course.archived} />
      ) : null}
      {section === "offered" ? (
        <>
          <h2>Branches</h2>
          {offered.length === 0 ? <p>This course is not offered at a branch yet.</p> : (
            <div className="table-wrap">
              <table className="people-table">
                <caption className="sr-only">Branches offering this course</caption>
                <thead>
                  <tr>
                    <th>Branch</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {offered.map((branch) => {
                    const status = courseStatus(branch);
                    return (
                      <tr key={branch.id}>
                        <td>
                          <div className="person-cell">
                            <Link to={`/institute/branches/${branch.id}?section=courses`}>{branch.name}</Link>
                          </div>
                        </td>
                        <td><span className={`status-pill is-${status.tone}`}>{status.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <h2>Related batches</h2>
          {relatedBatches.length === 0 ? <p>No batches use this course yet.</p> : (
            <div className="table-wrap">
              <table className="people-table">
                <caption className="sr-only">Batches using this course</caption>
                <thead>
                  <tr>
                    <th>Batch</th>
                    <th>Branch</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {relatedBatches.map((row) => {
                    const branchName = catalog.branches.find((branch) => branch.id === row.branch_id)?.name || "Branch not recorded";
                    const status = catalogStatus(row);
                    return (
                      <tr key={row.id}>
                        <td>
                          <div className="person-cell">
                            <Link to={`/batches/${row.id}`}>{row.name}</Link>
                          </div>
                        </td>
                        <td>{branchName}</td>
                        <td><span className={`status-pill is-${status.tone}`}>{status.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
      {editing ? (
        <CatalogEditor kind={editing.kind} row={editing.row} catalog={catalog} onClose={() => setEditing(null)} onSave={(body) => correct(editing.kind, editing.row, body)} />
      ) : null}
      {bandEditor ? (
        <CourseBands
          courseId={course.id}
          bands={course.bands}
          fallback={defaults}
          onClose={() => setBandEditor(false)}
          onSaved={async (messageText) => {
            setBandEditor(false);
            notify(messageText);
            await reload();
          }}
        />
      ) : null}
    </RecordPage>
  );
}

function CourseBands({
  courseId,
  bands,
  fallback,
  onClose,
  onSaved,
}: {
  courseId: string;
  bands?: Band[] | null;
  fallback: Band[] | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [rows, setRows] = useState(draftsFrom(bands?.length ? bands : fallback));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const ready = bandsReady(rows);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/catalog/course/${courseId}`, { method: "PATCH", body: JSON.stringify({ bands: bandsPayload(rows) }) });
      await onSaved("These bands apply to this course.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the bands.");
      setSaving(false);
    }
  }

  async function useSettings() {
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/catalog/course/${courseId}`, { method: "PATCH", body: JSON.stringify({ bands: null }) });
      await onSaved("This course uses the bands in Settings.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the bands.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Bands for this course" onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <p className="meta span-2">Exams and totals for this course use these bands when a marksheet does not set its own. Leave them on Settings when this course should follow the institute bands.</p>
        <BandFields rows={rows} onChange={setRows} />
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="button" className="quiet" disabled={saving || !bands?.length} onClick={() => void useSettings()}>Use settings</button>
          <button type="submit" disabled={saving || !ready}>Save</button>
        </div>
      </form>
    </StudentDialog>
  );
}
