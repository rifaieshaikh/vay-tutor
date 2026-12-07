import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPlaceDetails, Place } from "../academics/catalog";
import { CurriculumKind, kindLabel, useCurriculumKinds } from "../academics/kinds";
import { Pager, putParam } from "../academics/lists";
import { RecordPage, RegisterPage } from "../layouts/PageShells";
import { notify } from "../notify";
import { safeBatchWorkspace } from "../students";
import { Icon, Menu, StudentDialog } from "../ui";

type UserGrant = { role: string; scope: Record<string, string | null>; unit_ids?: string[] };
type Grant = { id: string; role: string; actions: string[]; scope: Record<string, string | null>; unit_ids?: string[]; consequence: string };
type TeachingUnit = { id: string; name: string; kind: string };
type TeachingRow = { id: string; name: string; archived?: boolean; course_id?: string; subject_id?: string; units?: TeachingUnit[] };
type TeachingCatalog = { courses: TeachingRow[]; subjects: TeachingRow[]; papers: TeachingRow[] };
type PartPick = { papers: string[]; units: string[] };

function courseLabel(catalog: TeachingCatalog, courseId: string | null | undefined) {
  if (!courseId) return "Every course";
  return catalog.courses.find((course) => course.id === courseId)?.name || "Course";
}

function teacherCourses(grants: { role: string; scope: Record<string, string | null> }[], catalog: TeachingCatalog) {
  const ids = grants.filter((grant) => grant.role === "teacher" && grant.scope.course_id).map((grant) => grant.scope.course_id as string);
  return [...new Set(ids)].sort((left, right) => courseLabel(catalog, left).localeCompare(courseLabel(catalog, right)));
}

type AccessPart = { id: string; name: string; kind: string };
type SubjectAccess = { subjectId: string; name: string; whole: boolean; parts: AccessPart[] };

function subjectAccess(grants: UserGrant[], catalog: TeachingCatalog, courseId: string, kinds: CurriculumKind[]): SubjectAccess[] {
  const rows = grants.filter((grant) => grant.role === "teacher" && grant.scope.course_id === courseId);
  const bySubject = new Map<string, UserGrant[]>();
  for (const grant of rows) {
    const subjectId = grant.scope.subject_id;
    if (!subjectId) continue;
    bySubject.set(subjectId, [...(bySubject.get(subjectId) || []), grant]);
  }
  if (bySubject.size === 0) return [{ subjectId: "*", name: "Every subject", whole: true, parts: [] }];
  return [...bySubject.entries()]
    .map(([subjectId, items]) => {
      const subject = catalog.subjects.find((item) => item.id === subjectId);
      const paperIds = [...new Set(items.map((item) => item.scope.paper_id).filter((id): id is string => Boolean(id)))];
      const unitIds = [...new Set(items.flatMap((item) => item.unit_ids || []))];
      const parts: AccessPart[] = [
        ...paperIds.map((id) => ({
          id,
          name: catalog.papers.find((paper) => paper.id === id)?.name || "Paper",
          kind: "Paper",
        })),
        ...unitIds.map((id) => {
          const unit = subject?.units?.find((item) => item.id === id);
          return {
            id,
            name: unit?.name || "Part",
            kind: kindLabel(kinds, unit?.kind || "unit"),
          };
        }),
      ];
      return {
        subjectId,
        name: subject?.name || "Subject",
        whole: parts.length === 0,
        parts,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

function picksFrom(grants: Grant[], courseId: string) {
  const picks: Record<string, PartPick> = {};
  grants.filter((grant) => grant.role === "teacher" && grant.scope.course_id === courseId && grant.scope.subject_id).forEach((grant) => {
    const subjectId = grant.scope.subject_id as string;
    const current = picks[subjectId] || { papers: [], units: [] };
    if (grant.scope.paper_id && !current.papers.includes(grant.scope.paper_id)) current.papers.push(grant.scope.paper_id);
    (grant.unit_ids || []).forEach((unitId) => {
      if (!current.units.includes(unitId)) current.units.push(unitId);
    });
    picks[subjectId] = current;
  });
  return picks;
}

type TeacherRecord = Place & {
  id: string;
  name: string;
  active: boolean;
  app_user: boolean;
  user_id?: string | null;
  login_email?: string | null;
  grants: Grant[];
};

function teacherContactLine(teacher: TeacherRecord) {
  const parts = [teacher.phone, teacher.email || teacher.login_email].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No contact details";
}

const TEACHER_CONTACT_FIELDS = [
  ["phone", "Mobile"],
  ["email", "Email"],
  ["street", "House and street"],
  ["place", "Place"],
  ["district", "District"],
  ["state", "State"],
  ["pin", "PIN"],
  ["notes", "Notes"],
] as const;

function TeacherContactFacts({ values }: { values: Place }) {
  return (
    <dl className="facts teacher-detail-facts" aria-label="Contact details">
      {TEACHER_CONTACT_FIELDS.map(([key, label]) => (
        <div key={key} className={key === "street" || key === "notes" ? "span-2" : undefined}>
          <dt>{label}</dt>
          <dd className={values[key] ? undefined : "is-empty"}>{values[key] || "Not recorded"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function TeachersPage() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [params, setParams] = useSearchParams();
  const query = params.get("q") || "";
  const page = Number(params.get("page") || 1);
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [catalog, setCatalog] = useState<TeachingCatalog>({ courses: [], subjects: [], papers: [] });
  const [draftQuery, setDraftQuery] = useState(query);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setDraftQuery(query);
  }, [query]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const trimmed = draftQuery.trim();
      if (trimmed === query) return;
      const next = new URLSearchParams(params);
      putParam(next, "page", "");
      if (trimmed) next.set("q", trimmed);
      else next.delete("q");
      setParams(next);
    }, 300);
    return () => window.clearTimeout(handle);
  }, [draftQuery, query, params, setParams]);

  const reloadList = useCallback(async () => {
    const search = new URLSearchParams();
    if (query) search.set("q", query);
    search.set("page", String(page));
    search.set("page_size", "8");
    const [teacherPage, nextCatalog] = await Promise.all([
      api<{ items: TeacherRecord[]; total: number; pages: number }>(`/api/v1/teachers?${search.toString()}`),
      api<TeachingCatalog>("/api/v1/catalog"),
    ]);
    setTeachers(teacherPage.items);
    setTotal(teacherPage.total);
    setPages(teacherPage.pages);
    setCatalog(nextCatalog);
  }, [query, page]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    reloadList()
      .catch((reason: Error) => {
        if (cancelled) return;
        setTeachers([]);
        setTotal(0);
        setError(reason.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadList]);

  function commitSearch(event: FormEvent) {
    event.preventDefault();
    const trimmed = draftQuery.trim();
    if (trimmed === query) return;
    const next = new URLSearchParams(params);
    putParam(next, "page", "");
    if (trimmed) next.set("q", trimmed);
    else next.delete("q");
    setParams(next);
  }

  function clearSearch() {
    setDraftQuery("");
    const next = new URLSearchParams(params);
    next.delete("q");
    putParam(next, "page", "");
    setParams(next);
  }

  function setPage(nextPage: number) {
    const next = new URLSearchParams(params);
    putParam(next, "page", nextPage <= 1 ? "" : String(nextPage));
    setParams(next);
  }

  const rangeFrom = total === 0 ? 0 : (page - 1) * 8 + 1;
  const rangeTo = Math.min(total, (page - 1) * 8 + teachers.length);

  return (
    <RegisterPage
      eyebrow="Staff"
      title="Teachers"
      actions={(
        <button type="button" onClick={() => { setAdding(true); setError(""); }}>Add teacher</button>
      )}
    >
      <form className="toolbar" onSubmit={commitSearch}>
        <label>Search
          <input
            value={draftQuery}
            aria-label="Search teachers"
            placeholder="Name, email, or mobile"
            onChange={(event) => setDraftQuery(event.target.value)}
          />
        </label>
        {draftQuery.trim() ? <button type="button" className="quiet" onClick={clearSearch}>Clear search</button> : null}
      </form>
      <p className="filter-row">
        <span role="status">
          {loading ? "Loading teachers…" : error ? "Teachers could not be loaded." : total === 0 ? (query ? "No teachers match." : "No teachers yet.") : `${rangeFrom}–${rangeTo} of ${total} teacher${total === 1 ? "" : "s"}`}
        </span>
        {query ? <button type="button" className="chip-button" onClick={clearSearch}>Search: {query}</button> : null}
      </p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div ref={viewportRef}>
        {teachers.length > 0 ? (
          <div className="table-wrap">
            <table className="people-table">
              <caption className="sr-only">Teachers for the current search</caption>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Contact</th>
                  <th>Courses</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {teachers.map((teacher) => {
                  const courses = teacherCourses(teacher.grants || [], catalog);
                  const wide = (teacher.grants || []).some((grant) => grant.role === "teacher" && !grant.scope.course_id);
                  const labels = [...(wide ? ["Every course"] : []), ...courses.map((id) => courseLabel(catalog, id))];
                  return (
                    <tr key={teacher.id}>
                      <td>
                        <div className="person-cell">
                          <Link
                            to={`#teacher-${teacher.id}`}
                            onClick={(event) => {
                              event.preventDefault();
                              setOpenId(teacher.id);
                            }}
                          >
                            {teacher.name}
                          </Link>
                        </div>
                      </td>
                      <td>{teacherContactLine(teacher)}</td>
                      <td>{labels.length ? labels.join(", ") : "No preferences yet"}</td>
                      <td>
                        <span className={teacher.active ? "status-pill is-active" : "status-pill is-archived"}>{teacher.active ? "Active" : "Inactive"}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      {!error && total > 0 ? (
        <Pager from={rangeFrom} to={rangeTo} total={total} page={page} pages={pages} onPage={setPage} />
      ) : null}
      {adding ? (
        <TeacherForm
          onClose={() => setAdding(false)}
          onSaved={async (teacher) => {
            setAdding(false);
            notify(`Added ${teacher.name}.`);
            await reloadList();
            setOpenId(teacher.id);
          }}
        />
      ) : null}
      {openId ? (
        <TeacherDetailDialog
          teacherId={openId}
          catalog={catalog}
          onClose={() => setOpenId(null)}
          onChanged={async () => {
            await reloadList();
          }}
        />
      ) : null}
    </RegisterPage>
  );
}

export function TeacherPage() {
  const { teacherId = "" } = useParams();
  const [params] = useSearchParams();
  const batchBack = safeBatchWorkspace(params.get("returnTo"));
  const [preview, setPreview] = useState<TeacherRecord | null>(null);
  const [catalog, setCatalog] = useState<TeachingCatalog>({ courses: [], subjects: [], papers: [] });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [access, nextCatalog] = await Promise.all([
      api<TeacherRecord>(`/api/v1/teachers/${teacherId}`),
      api<TeachingCatalog>("/api/v1/catalog"),
    ]);
    setPreview(access);
    setCatalog(nextCatalog);
  }, [teacherId]);

  useEffect(() => {
    setLoading(true);
    setPreview(null);
    load().catch((reason: Error) => setError(reason.message)).finally(() => setLoading(false));
  }, [load]);

  if (loading) return <section className="panel"><p>Loading teacher…</p></section>;
  if (!preview) {
    return (
      <section className="panel">
        <p className="meta"><Link to="/teachers">Teachers</Link></p>
        {error ? <p className="error" role="alert">{error}</p> : <p>This teacher was not found.</p>}
      </section>
    );
  }

  return (
    <RecordPage
      eyebrow="Staff"
      title={preview.name}
      status={preview.active ? { label: "Active", tone: "active" } : { label: "Inactive", tone: "archived" }}
      lead={<p className="meta">{preview.app_user ? `App user · ${preview.email}` : "Teacher only"}</p>}
      back={batchBack ? <Link className="quiet back-link" to={batchBack}>← Batch</Link> : <Link className="quiet back-link" to="/teachers">← Teachers</Link>}
    >
      {error ? <p className="error" role="alert">{error}</p> : null}
      <TeacherDetailBody
        teacher={preview}
        catalog={catalog}
        onReload={async () => {
          await load();
        }}
        onError={setError}
      />
    </RecordPage>
  );
}

function TeacherDetailDialog({
  teacherId,
  catalog,
  onClose,
  onChanged,
}: {
  teacherId: string;
  catalog: TeachingCatalog;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [teacher, setTeacher] = useState<TeacherRecord | null>(null);
  const [localCatalog, setLocalCatalog] = useState(catalog);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [access, nextCatalog] = await Promise.all([
      api<TeacherRecord>(`/api/v1/teachers/${teacherId}`),
      api<TeachingCatalog>("/api/v1/catalog"),
    ]);
    setTeacher(access);
    setLocalCatalog(nextCatalog);
  }, [teacherId]);

  useEffect(() => {
    setLoading(true);
    setError("");
    load()
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoading(false));
  }, [load]);

  return (
    <StudentDialog title={teacher?.name || "Teacher"} onClose={onClose}>
      <div className="teacher-detail-dialog">
        {loading ? <p>Loading teacher…</p> : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        {!loading && teacher ? (
          <TeacherDetailBody
            teacher={teacher}
            catalog={localCatalog}
            onReload={async () => {
              await load();
              await onChanged();
            }}
            onError={setError}
          />
        ) : null}
      </div>
    </StudentDialog>
  );
}

function TeacherDetailBody({
  teacher,
  catalog,
  onReload,
  onError,
}: {
  teacher: TeacherRecord;
  catalog: TeachingCatalog;
  onReload: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const kinds = useCurriculumKinds();
  const teacherGrants = teacher.grants.filter((grant) => grant.role === "teacher");
  const courses = teacherCourses(teacherGrants, catalog);
  const wide = teacherGrants.some((grant) => !grant.scope.course_id);

  async function clearCourse() {
    if (!removing) return;
    setBusy(true);
    onError("");
    try {
      await api(`/api/v1/teachers/${teacher.id}/teaching`, { method: "PUT", body: JSON.stringify({ course_id: removing, subjects: [] }) });
      notify(`Cleared preferences for ${courseLabel(catalog, removing)}.`);
      setRemoving(null);
      await onReload();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "Could not remove the course.");
      setRemoving(null);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive() {
    setActionsOpen(false);
    setBusy(true);
    onError("");
    try {
      await api(`/api/v1/teachers/${teacher.id}`, { method: "PATCH", body: JSON.stringify({ active: !teacher.active }) });
      notify(`${teacher.name} is now ${teacher.active ? "inactive" : "active"}.`);
      await onReload();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "Could not update the teacher.");
    } finally {
      setBusy(false);
    }
  }

  const contactReady = hasPlaceDetails(teacher);

  return (
    <>
      <div className="title-row syllabus-toolbar">
        <p className="meta">
          {teacher.app_user
            ? "Can sign in. Preferences control which course subjects they cover."
            : "Teacher only — cannot sign in. Preferences record what they teach."}
        </p>
        <div className="row-actions">
          <Menu open={actionsOpen} onOpenChange={setActionsOpen} label="Actions" variant="actions" align="end" actions>
            {teacher.user_id ? (
              <Link role="menuitem" to={`/access/${teacher.user_id}`} onClick={() => setActionsOpen(false)}>
                <Icon name="view" />
                <span className="register-bar-action-copy">
                  <strong>Users and access</strong>
                  <span>Open app login grants</span>
                </span>
              </Link>
            ) : null}
            <button type="button" role="menuitem" disabled={busy || Boolean(teacher.user_id)} onClick={() => void toggleActive()}>
              <Icon name="clear" />
              <span className="register-bar-action-copy">
                <strong>{teacher.active ? "Deactivate" : "Activate"}</strong>
                <span>{teacher.user_id ? "Use Users and access for app users" : teacher.active ? "Hide from active staff lists" : "Return to active staff lists"}</span>
              </span>
            </button>
          </Menu>
        </div>
      </div>

      <dl className="facts teacher-detail-facts" aria-label="Teacher summary">
        <div>
          <dt>Status</dt>
          <dd>{teacher.active ? "Active" : "Inactive"}</dd>
        </div>
        <div>
          <dt>Account</dt>
          <dd>{teacher.app_user ? "App user" : "Teacher only"}</dd>
        </div>
        {teacher.app_user ? (
          <div className="span-2">
            <dt>Login email</dt>
            <dd className={teacher.login_email ? undefined : "is-empty"}>{teacher.login_email || "Not recorded"}</dd>
          </div>
        ) : null}
      </dl>

      {wide ? (
        <p className="meta teacher-detail-note">A Teacher grant already covers every course. Narrow it in Users and access if needed.</p>
      ) : null}

      <section className="teacher-detail-section" aria-labelledby="teacher-contact-heading">
        <div className="title-row">
          <h2 id="teacher-contact-heading">Contact</h2>
          <button type="button" className="quiet" disabled={busy} onClick={() => { setEditingDetails(true); onError(""); }}>
            {contactReady ? "Edit" : "Add"}
          </button>
        </div>
        {contactReady ? (
          <TeacherContactFacts values={teacher} />
        ) : (
          <p className="meta teacher-empty-copy">No mobile, email, or address yet.</p>
        )}
      </section>

      <section className="teacher-detail-section" aria-labelledby="teacher-preferences-heading">
        <div className="title-row">
          <h2 id="teacher-preferences-heading">Teaching preferences</h2>
          <button type="button" className="quiet" disabled={busy} onClick={() => { setAdding(true); onError(""); }}>
            {courses.length ? "Add course" : "Set"}
          </button>
        </div>
        {courses.length === 0 ? (
          <p className="meta teacher-empty-copy">No subjects chosen yet. Pick them from a course.</p>
        ) : (
          <ul className="teacher-access-courses">
            {courses.map((courseId) => {
              const access = subjectAccess(teacherGrants, catalog, courseId, kinds);
              return (
                <li key={courseId} className="teacher-access-course">
                  <div className="teacher-access-course-head">
                    <div>
                      <strong>{courseLabel(catalog, courseId)}</strong>
                      <p className="meta">
                        {access.length === 1 && access[0].subjectId === "*"
                          ? "Every subject"
                          : `${access.length} subject${access.length === 1 ? "" : "s"}`}
                      </p>
                    </div>
                    <div className="icon-actions">
                      <button type="button" disabled={busy} onClick={() => setEditing(courseId)} aria-label={`Edit preferences for ${courseLabel(catalog, courseId)}`} title="Edit preferences">
                        <Icon name="edit" />
                      </button>
                      <button type="button" disabled={busy} onClick={() => setRemoving(courseId)} aria-label={`Clear preferences for ${courseLabel(catalog, courseId)}`} title="Clear preferences">
                        <Icon name="clear" />
                      </button>
                    </div>
                  </div>
                  {access[0]?.subjectId === "*" ? null : (
                    <ul className="teacher-access-subjects">
                      {access.map((subject) => (
                        <li key={subject.subjectId}>
                          <div className="teacher-access-subject-head">
                            <strong>{subject.name}</strong>
                            <span className="meta">{subject.whole ? "Whole subject" : `${subject.parts.length} part${subject.parts.length === 1 ? "" : "s"}`}</span>
                          </div>
                          {subject.whole ? null : (
                            <ul className="teacher-access-parts">
                              {subject.parts.map((part) => (
                                <li key={part.id}>
                                  <span className="teacher-access-part-kind">{part.kind}</span>
                                  <span className="teacher-access-part-name">{part.name}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {adding || editing ? (
        <CourseAssignment
          teacherId={teacher.id}
          courseId={editing || ""}
          grants={teacher.grants}
          catalog={catalog}
          taken={courses}
          onClose={() => { setAdding(false); setEditing(null); }}
          onSaved={async (name) => {
            setAdding(false);
            setEditing(null);
            notify(`Saved preferences for ${name}.`);
            await onReload();
          }}
        />
      ) : null}
      {editingDetails ? (
        <TeacherDetailsForm
          teacher={teacher}
          onClose={() => setEditingDetails(false)}
          onSaved={async () => {
            setEditingDetails(false);
            notify(`Updated ${teacher.name}.`);
            await onReload();
          }}
        />
      ) : null}
      {removing ? (
        <StudentDialog title="Clear teaching preferences" onClose={() => setRemoving(null)}>
          <p>
            Clear preferences for {courseLabel(catalog, removing)} from {teacher.name}?
            {teacher.app_user ? " Their app access for this course will be removed." : ""}
            {" "}Preferences for other courses stay.
          </p>
          <div className="dialog-actions">
            <button type="button" className="text-button" onClick={() => setRemoving(null)}>Cancel</button>
            <button type="button" disabled={busy} onClick={() => void clearCourse()}>Clear preferences</button>
          </div>
        </StudentDialog>
      ) : null}
    </>
  );
}

function CourseAssignment({
  teacherId,
  courseId,
  grants,
  catalog,
  taken,
  onClose,
  onSaved,
}: {
  teacherId: string;
  courseId: string;
  grants: Grant[];
  catalog: TeachingCatalog;
  taken: string[];
  onClose: () => void;
  onSaved: (name: string) => Promise<void>;
}) {
  const initialPicks = courseId ? picksFrom(grants, courseId) : {};
  const [course, setCourse] = useState(courseId);
  const [included, setIncluded] = useState<Record<string, PartPick>>(() => initialPicks);
  const [limiting, setLimiting] = useState<Record<string, boolean>>(() => {
    const next: Record<string, boolean> = {};
    for (const [subjectId, pick] of Object.entries(initialPicks)) {
      if (pick.papers.length > 0 || pick.units.length > 0) next[subjectId] = true;
    }
    return next;
  });
  const [partQuery, setPartQuery] = useState<Record<string, string>>({});
  const [acknowledge, setAcknowledge] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const kinds = useCurriculumKinds();
  const choices = catalog.courses.filter((item) => !item.archived && (item.id === courseId || !taken.includes(item.id)));
  const subjects = catalog.subjects.filter((item) => item.course_id === course && !item.archived).sort((left, right) => left.name.localeCompare(right.name));
  const ready = Boolean(course && Object.keys(included).length);

  function chooseCourse(next: string) {
    setCourse(next);
    setIncluded({});
    setLimiting({});
    setPartQuery({});
    setAcknowledge(false);
  }

  function toggleSubject(subjectId: string) {
    setAcknowledge(false);
    setIncluded((current) => {
      const next = { ...current };
      if (next[subjectId]) delete next[subjectId];
      else next[subjectId] = { papers: [], units: [] };
      return next;
    });
    setLimiting((current) => {
      if (!current[subjectId]) return current;
      const next = { ...current };
      delete next[subjectId];
      return next;
    });
    setPartQuery((current) => {
      if (!current[subjectId]) return current;
      const next = { ...current };
      delete next[subjectId];
      return next;
    });
  }

  function setWholeSubject(subjectId: string) {
    setAcknowledge(false);
    setIncluded((current) => ({ ...current, [subjectId]: { papers: [], units: [] } }));
    setLimiting((current) => {
      const next = { ...current };
      delete next[subjectId];
      return next;
    });
  }

  function openLimit(subjectId: string) {
    setLimiting((current) => ({ ...current, [subjectId]: true }));
  }

  function togglePart(subjectId: string, kind: "papers" | "units", partId: string) {
    setAcknowledge(false);
    setIncluded((current) => {
      const pick = current[subjectId] || { papers: [], units: [] };
      const values = pick[kind].includes(partId) ? pick[kind].filter((id) => id !== partId) : [...pick[kind], partId];
      return { ...current, [subjectId]: { ...pick, [kind]: values } };
    });
  }

  function subjectsPayload() {
    return Object.entries(included).map(([subjectId, pick]) => {
      const papers = catalog.papers.filter((paper) => paper.subject_id === subjectId && !paper.archived);
      const units = catalog.subjects.find((item) => item.id === subjectId)?.units || [];
      const everyPaper = papers.length > 0 && pick.papers.length === papers.length;
      const everyUnit = units.length > 0 && pick.units.length === units.length;
      return {
        subject_id: subjectId,
        paper_ids: pick.papers.length > 0 && !everyPaper ? pick.papers : [],
        unit_ids: pick.units.length > 0 && !everyUnit ? pick.units : [],
      };
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/teachers/${teacherId}/teaching`, {
        method: "PUT",
        body: JSON.stringify({ course_id: course, subjects: subjectsPayload(), acknowledge_scope: acknowledge }),
      });
      await onSaved(courseLabel(catalog, course));
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "grant.acknowledge_scope") {
        setAcknowledge(true);
        setError(`${reason.message} Confirm to save this assignment.`);
      } else {
        setError(reason instanceof Error ? reason.message : "Could not save the assignment.");
      }
      setSaving(false);
    }
  }

  return (
    <StudentDialog title={courseId ? `Teaching preferences · ${courseLabel(catalog, courseId)}` : "Teaching preferences"} onClose={onClose}>
      <form className="teacher-assign-dialog" onSubmit={save}>
        <div className="teacher-assign-top">
          <p className="meta">
            Select a course, then choose the subjects this teacher prefers to teach. Limit parts only when they should cover specific papers or units.
          </p>
          <label>Course
            <select value={course} aria-label="Course" disabled={Boolean(courseId)} onChange={(event) => chooseCourse(event.target.value)}>
              <option value="">Choose a course</option>
              {choices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        </div>
        <div className="teacher-assign-subjects" aria-label="Subjects">
          {!course ? <p className="meta">Choose a course to see its subjects.</p> : null}
          {course && subjects.length === 0 ? <p className="meta">This course has no subjects yet.</p> : null}
          {subjects.map((subject) => {
            const pick = included[subject.id];
            const selected = Boolean(pick);
            const papers = catalog.papers.filter((paper) => paper.subject_id === subject.id && !paper.archived);
            const units = subject.units || [];
            const hasParts = papers.length > 0 || units.length > 0;
            const limited = selected && (pick.papers.length > 0 || pick.units.length > 0);
            const showParts = selected && hasParts && (limited || limiting[subject.id]);
            const partCount = (pick?.papers.length || 0) + (pick?.units.length || 0);
            const query = (partQuery[subject.id] || "").trim().toLowerCase();
            const visiblePapers = query ? papers.filter((paper) => paper.name.toLowerCase().includes(query)) : papers;
            const visibleUnits = query ? units.filter((unit) => unit.name.toLowerCase().includes(query)) : units;
            return (
              <div key={subject.id} className={`teacher-assign-subject${selected ? " is-selected" : ""}`}>
                <div className="teacher-assign-subject-row">
                  <label className="teacher-assign-subject-main">
                    <input
                      type="checkbox"
                      checked={selected}
                      aria-label={`Include ${subject.name}`}
                      onChange={() => toggleSubject(subject.id)}
                    />
                    <strong>{subject.name}</strong>
                  </label>
                  <span className="meta">
                    {!selected
                      ? "Not preferred"
                      : limited
                        ? `${partCount} part${partCount === 1 ? "" : "s"}`
                        : "Whole subject"}
                  </span>
                </div>
                {selected && hasParts ? (
                  <div className="teacher-assign-subject-actions">
                    {showParts ? (
                      <button type="button" className="text-button" onClick={() => setWholeSubject(subject.id)}>
                        Prefer whole subject
                      </button>
                    ) : (
                      <button type="button" className="text-button" onClick={() => openLimit(subject.id)}>
                        Limit parts…
                      </button>
                    )}
                  </div>
                ) : null}
                {selected && !hasParts ? (
                  <p className="meta teacher-assign-empty">No papers or units on this subject — whole subject preference.</p>
                ) : null}
                {showParts ? (
                  <div className="teacher-assign-parts-panel">
                    {papers.length + units.length > 8 ? (
                      <label className="teacher-assign-filter">
                        <span className="sr-only">Filter parts in {subject.name}</span>
                        <input
                          value={partQuery[subject.id] || ""}
                          placeholder="Filter papers and units"
                          aria-label={`Filter parts in ${subject.name}`}
                          onChange={(event) => setPartQuery((current) => ({ ...current, [subject.id]: event.target.value }))}
                        />
                      </label>
                    ) : null}
                    <ul className="teacher-assign-parts">
                      {visiblePapers.map((paper) => {
                        const on = pick.papers.includes(paper.id);
                        return (
                          <li key={paper.id}>
                            <label className={`teacher-assign-part${on ? " is-selected" : ""}`}>
                              <input type="checkbox" checked={on} onChange={() => togglePart(subject.id, "papers", paper.id)} />
                              <span className="teacher-assign-part-kind">Paper</span>
                              <span className="teacher-assign-part-name">{paper.name}</span>
                            </label>
                          </li>
                        );
                      })}
                      {visibleUnits.map((unit) => {
                        const on = pick.units.includes(unit.id);
                        return (
                          <li key={unit.id}>
                            <label className={`teacher-assign-part${on ? " is-selected" : ""}`}>
                              <input type="checkbox" checked={on} onChange={() => togglePart(subject.id, "units", unit.id)} />
                              <span className="teacher-assign-part-kind">{kindLabel(kinds, unit.kind)}</span>
                              <span className="teacher-assign-part-name">{unit.name}</span>
                            </label>
                          </li>
                        );
                      })}
                      {visiblePapers.length === 0 && visibleUnits.length === 0 ? (
                        <li className="meta teacher-assign-empty">No parts match this filter.</li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={onClose}>Cancel</button>
          {acknowledge ? (
            <button type="submit" disabled={saving || !ready}>Confirm preference change</button>
          ) : (
            <button type="submit" disabled={saving || !ready}>Save preferences</button>
          )}
        </div>
      </form>
    </StudentDialog>
  );
}

function TeacherDetailsForm({
  teacher,
  onClose,
  onSaved,
}: {
  teacher: TeacherRecord;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState({
    name: teacher.name,
    street: teacher.street || "",
    place: teacher.place || "",
    district: teacher.district || "",
    state: teacher.state || "",
    pin: teacher.pin || "",
    phone: teacher.phone || "",
    email: teacher.email || "",
    notes: teacher.notes || "",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lockedName = teacher.app_user;
  const dirty = (
    (!lockedName && draft.name.trim() !== teacher.name)
    || draft.street !== (teacher.street || "")
    || draft.place !== (teacher.place || "")
    || draft.district !== (teacher.district || "")
    || draft.state !== (teacher.state || "")
    || draft.pin !== (teacher.pin || "")
    || draft.phone !== (teacher.phone || "")
    || draft.email !== (teacher.email || "")
    || draft.notes !== (teacher.notes || "")
  );
  const ready = Boolean((lockedName || draft.name.trim()) && dirty);

  function change(key: keyof typeof draft) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft((current) => ({ ...current, [key]: event.target.value }));
    };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const body: Record<string, string> = {
        street: draft.street,
        place: draft.place,
        district: draft.district,
        state: draft.state,
        pin: draft.pin,
        phone: draft.phone,
        email: draft.email,
        notes: draft.notes,
      };
      if (!lockedName) body.name = draft.name.trim();
      await api(`/api/v1/teachers/${teacher.id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      await onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the teacher.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Edit contact details" onClose={onClose} dirty={dirty}>
      <form className="teacher-contact-dialog" onSubmit={save}>
        {lockedName ? (
          <p className="meta">Name and login email stay in Users and access. Update mobile, address, and notes here.</p>
        ) : null}
        <div className="form-grid teacher-contact-fields">
          <label className="span-2">Name
            <input value={draft.name} aria-label="Name" disabled={lockedName} onChange={change("name")} autoFocus={!lockedName} />
          </label>
          <p className="section-label span-2">Reach</p>
          <label>Mobile
            <input value={draft.phone} aria-label="Mobile" inputMode="tel" placeholder="Optional" onChange={change("phone")} autoFocus={lockedName} />
          </label>
          <label>Email
            <input type="email" value={draft.email} aria-label="Email" placeholder="Optional" onChange={change("email")} />
          </label>
          <p className="section-label span-2">Address</p>
          <label className="span-2">House and street
            <input value={draft.street} aria-label="House and street" placeholder="Optional" onChange={change("street")} />
          </label>
          <label>Place<input value={draft.place} aria-label="Place" onChange={change("place")} /></label>
          <label>District<input value={draft.district} aria-label="District" onChange={change("district")} /></label>
          <label>State<input value={draft.state} aria-label="State" onChange={change("state")} /></label>
          <label>PIN<input value={draft.pin} inputMode="numeric" maxLength={6} aria-label="PIN" onChange={change("pin")} /></label>
          <label className="span-2">Notes
            <textarea value={draft.notes} rows={2} aria-label="Notes" placeholder="Optional contact notes" onChange={change("notes")} />
          </label>
          {error ? <p className="error span-2" role="alert">{error}</p> : null}
        </div>
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !ready}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function TeacherForm({ onClose, onSaved }: { onClose: () => void; onSaved: (teacher: TeacherRecord) => Promise<void> }) {
  const [draft, setDraft] = useState({
    name: "",
    kind: "teacher",
    email: "",
    password: "",
    phone: "",
    street: "",
    place: "",
    district: "",
    state: "",
    pin: "",
    notes: "",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const account = draft.kind === "app";
  const ready = Boolean(draft.name.trim() && (!account || (draft.email.trim() && draft.password)));
  const dirty = Object.values(draft).some((value) => Boolean(String(value).trim()) && value !== "teacher");

  function change(key: keyof typeof draft) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      setDraft((current) => ({ ...current, [key]: event.target.value }));
    };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const created = await api<TeacherRecord>("/api/v1/teachers", {
        method: "POST",
        body: JSON.stringify({
          name: draft.name,
          app_user: account,
          email: draft.email,
          password: draft.password,
          phone: draft.phone,
          street: draft.street,
          place: draft.place,
          district: draft.district,
          state: draft.state,
          pin: draft.pin,
          notes: draft.notes,
        }),
      });
      await onSaved(created);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the teacher.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Add teacher" onClose={onClose} dirty={dirty}>
      <form className="teacher-contact-dialog" onSubmit={save}>
        <p className="meta">An app user can sign in. A teacher only stays on this list. Set teaching preferences afterwards.</p>
        <div className="form-grid teacher-contact-fields">
          <label>Name
            <input value={draft.name} aria-label="Name" onChange={change("name")} autoFocus />
          </label>
          <label>Account
            <select value={draft.kind} aria-label="Account" onChange={change("kind")}>
              <option value="teacher">Teacher only</option>
              <option value="app">App user</option>
            </select>
          </label>
          <p className="section-label span-2">Reach</p>
          <label>Mobile
            <input value={draft.phone} aria-label="Mobile" inputMode="tel" placeholder="Optional" onChange={change("phone")} />
          </label>
          <label>Email
            <input
              type="email"
              value={draft.email}
              aria-label="Email"
              placeholder={account ? "Required for login" : "Optional"}
              onChange={change("email")}
            />
          </label>
          {account ? (
            <label className="span-2">Password
              <input type="password" value={draft.password} aria-label="Password" onChange={change("password")} />
            </label>
          ) : null}
          <details className="optional-details span-2">
            <summary>Address and notes</summary>
            <div className="optional-details-body">
              <div className="form-grid">
                <label className="span-2">House and street
                  <input value={draft.street} aria-label="House and street" placeholder="Optional" onChange={change("street")} />
                </label>
                <label>Place<input value={draft.place} aria-label="Place" onChange={change("place")} /></label>
                <label>District<input value={draft.district} aria-label="District" onChange={change("district")} /></label>
                <label>State<input value={draft.state} aria-label="State" onChange={change("state")} /></label>
                <label>PIN<input value={draft.pin} inputMode="numeric" maxLength={6} aria-label="PIN" onChange={change("pin")} /></label>
                <label className="span-2">Notes
                  <textarea value={draft.notes} rows={2} aria-label="Notes" placeholder="Optional contact notes" onChange={change("notes")} />
                </label>
              </div>
            </div>
          </details>
          {error ? <p className="error span-2" role="alert">{error}</p> : null}
        </div>
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !ready}>{saving ? "Saving…" : "Add teacher"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}
