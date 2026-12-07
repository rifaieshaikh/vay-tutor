import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Session, api } from "../api";
import { notify } from "../notify";
import { formatDisplayDate } from "../format";
import { useRecordLabel } from "../orientation";
import { safeAcademicReturn, safeBatchWorkspace } from "../students";
import { askConfirm, assessmentStatus as marksheetStatus, catalogStatus, Icon, Menu, requestDiscard, StudentDialog, moveTab, useViewportTablePageSize } from "../ui";
import { PublishedSyllabusOutline } from "./syllabus";
import { dateRange, intakeLabel, Pager } from "./lists";
import { RecordPage } from "../layouts/PageShells";

type Person = {
  id: string;
  enrollment_id: string;
  student_code: string;
  display_name: string;
  started_on: string | null;
  ended_on: string | null;
};
type Paper = { id: string; name: string };
type Unit = { id: string; name: string; kind: string };
type Subject = { id: string; name: string; papers: Paper[]; units?: Unit[] };
type Assignment = {
  id: string;
  teacher_id: string;
  teacher_name: string;
  subject_id: string;
  subject_name: string;
  paper_id: string;
  paper_name: string;
  started_on: string | null;
  ended_on: string | null;
  status: string;
};
type Assessment = { id: string; title: string; status: string; subject_id: string; exam_date: string | null };
type ExamRow = {
  id: string;
  title: string;
  exam_date: string;
  subject_id: string;
  subject_name: string;
  scope_label: string;
  marksheet_id: string;
  marksheet_status: string;
  attended: number;
  roster_total: number;
  other_batches: { id: string; name: string; branch_name?: string }[];
};
type Page<T> = { items: T[]; total: number; page: number; pages: number };
type BatchSummary = {
  students_current: number;
  students_historical: number;
  teachers_current: number;
  subjects: number;
  marksheets: number;
  marksheets_open: number;
};
type Workspace = {
  id: string;
  name: string;
  branch_id: string;
  branch_name: string;
  course_id: string;
  course_name: string;
  session_key: string;
  started_on: string | null;
  ended_on: string | null;
  timings: string | null;
  archived?: boolean;
  closed: boolean;
  revision?: number;
  summary?: BatchSummary;
  students: Page<Person>;
  curriculum: Subject[];
  assignments: Assignment[];
  assessments: Page<Assessment>;
};
type BatchChange = {
  name?: string;
  archived?: boolean;
  closed?: boolean;
  started_on?: string;
  ended_on?: string;
  timings?: string;
  branch_id?: string;
  course_id?: string;
  expected_revision?: number;
};
type TeacherOption = { id: string; name: string };
type StudentHit = { id: string; display_name: string; student_code: string };
type CatalogOption = { id: string; name: string; archived?: boolean };
type CatalogOffering = { branch_id?: string; course_id?: string };
type PlacementCatalog = { branches: CatalogOption[]; courses: CatalogOption[]; offerings: CatalogOffering[] };

function contextQuery(board: Workspace, extra: Record<string, string> = {}) {
  const next = new URLSearchParams();
  if (board.branch_id) next.set("branch_id", board.branch_id);
  if (board.course_id) next.set("course_id", board.course_id);
  next.set("batch_id", board.id);
  if (board.session_key) next.set("period", board.session_key);
  for (const [key, value] of Object.entries(extra)) {
    if (value) next.set(key, value);
  }
  return next;
}

const SECTIONS = ["students", "teachers", "syllabus", "assessments"] as const;
type BatchSection = (typeof SECTIONS)[number];

export function BatchPage({ session }: { session: Session }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageSize = useViewportTablePageSize(viewportRef);
  const { batchId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const studentPage = Math.max(1, Number(params.get("student_page")) || 1);
  const assessmentPage = Math.max(1, Number(params.get("assessment_page")) || 1);
  const rawSection = params.get("section") === "curriculum" ? "syllabus" : params.get("section");
  const section: BatchSection = SECTIONS.includes(rawSection as BatchSection) ? rawSection as BatchSection : "students";
  const studentQuery = params.get("student_q") || "";
  const studentState = params.get("student_state") === "current" || params.get("student_state") === "historical" ? params.get("student_state") || "" : "";
  const assessmentQuery = params.get("assessment_q") || "";
  const assessmentStatus = params.get("assessment_status") || "";
  const assessmentSubject = params.get("assessment_subject") || "";
  const canAssign = session.actions.includes("user.manage");
  const canEnroll = session.actions.includes("student.manage");
  const canCorrect = session.actions.includes("catalog.correct") || session.actions.includes("catalog.manage");
  const [board, setBoard] = useState<Workspace | null>(null);
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [teacherId, setTeacherId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [paperId, setPaperId] = useState("");
  const [startedOn, setStartedOn] = useState("");
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<StudentHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [enrolling, setEnrolling] = useState("");
  const [addingStudent, setAddingStudent] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [editing, setEditing] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [teacherQuery, setTeacherQuery] = useState("");
  const [teacherStatus, setTeacherStatus] = useState("");
  const [teacherSubject, setTeacherSubject] = useState("");
  useRecordLabel(board && board.id === batchId ? board.name : "");

  function loadKey() {
    return `${batchId}|${studentPage}|${assessmentPage}|${pageSize}|${studentQuery}|${studentState}|${assessmentQuery}|${assessmentStatus}|${assessmentSubject}`;
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    const search = new URLSearchParams({
      student_page: String(studentPage),
      assessment_page: String(assessmentPage),
      page_size: String(pageSize),
    });
    if (studentQuery) search.set("student_q", studentQuery);
    if (studentState) search.set("student_state", studentState);
    if (assessmentQuery) search.set("assessment_q", assessmentQuery);
    if (assessmentStatus) search.set("assessment_status", assessmentStatus);
    if (assessmentSubject) search.set("assessment_subject", assessmentSubject);
    api<Workspace>(`/api/v1/batches/${batchId}?${search.toString()}`)
      .then((result) => {
        if (cancelled) return;
        setBoard(result);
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
  }, [loadKey()]);

  useEffect(() => {
    let cancelled = false;
    api<{ items: ExamRow[] }>(`/api/v1/exams?batch_id=${batchId}`)
      .then((result) => {
        if (!cancelled) setExams(result.items);
      })
      .catch(() => {
        if (!cancelled) setExams([]);
      });
    return () => {
      cancelled = true;
    };
  }, [batchId, board?.id]);

  useEffect(() => {
    if (!canAssign) return;
    api<{ items: { id: string; name: string; active: boolean }[] }>("/api/v1/teachers")
      .then((result) => setTeachers(result.items.filter((item) => item.active)))
      .catch(() => undefined);
  }, [canAssign]);

  function turn(key: "student_page" | "assessment_page", value: number) {
    const next = new URLSearchParams(params);
    if (value <= 1) next.delete(key);
    else next.set(key, String(value));
    setParams(next);
  }

  function chooseSection(nextSection: BatchSection) {
    const next = new URLSearchParams(params);
    if (nextSection === "students") next.delete("section");
    else next.set("section", nextSection);
    setParams(next);
  }

  async function reload() {
    const search = new URLSearchParams({
      student_page: String(studentPage),
      assessment_page: String(assessmentPage),
      page_size: String(pageSize),
    });
    if (studentQuery) search.set("student_q", studentQuery);
    if (studentState) search.set("student_state", studentState);
    if (assessmentQuery) search.set("assessment_q", assessmentQuery);
    if (assessmentStatus) search.set("assessment_status", assessmentStatus);
    if (assessmentSubject) search.set("assessment_subject", assessmentSubject);
    setBoard(await api<Workspace>(`/api/v1/batches/${batchId}?${search.toString()}`));
  }

  async function setClosed(closed: boolean) {
    if (!board) return;
    if (closed) {
      const ok = await askConfirm({
        title: "Close batch?",
        message: "Close this batch? It stops accepting enrollments.",
        confirmLabel: "Close batch",
        destructive: true,
      });
      if (!ok) return;
    }
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/catalog/batch/${board.id}`, { method: "PATCH", body: JSON.stringify({ closed }) });
      notify(closed ? "Closed the batch." : "Reopened the batch.");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The batch was not updated.");
    } finally {
      setSaving(false);
    }
  }

  async function assign(event: FormEvent) {
    event.preventDefault();
    if (!board) return;
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/batches/${board.id}/assignments`, {
        method: "POST",
        body: JSON.stringify({
          teacher_id: teacherId,
          subject_id: subjectId,
          paper_id: paperId,
          started_on: startedOn,
        }),
      });
      setTeacherId("");
      setSubjectId("");
      setPaperId("");
      setStartedOn("");
      setAssigning(false);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the assignment.");
    } finally {
      setSaving(false);
    }
  }

  async function endAssignment(assignment: Assignment) {
    if (!board) return;
    setError("");
    try {
      await api(`/api/v1/batches/${board.id}/assignments/${assignment.id}/end`, {
        method: "POST",
        body: JSON.stringify({ ended_on: "" }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not end the assignment.");
    }
  }

  async function findStudents(event: FormEvent) {
    event.preventDefault();
    if (!board || !query.trim()) return;
    setError("");
    const search = new URLSearchParams({ q: query.trim(), page_size: "8" });
    try {
      const result = await api<{ items: StudentHit[] }>(`/api/v1/students?${search.toString()}`);
      setHits(result.items);
      setSearched(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not search students.");
    }
  }

  async function enroll(student: StudentHit) {
    if (!board) return;
    setEnrolling(student.id);
    setError("");
    try {
      await api(`/api/v1/students/${student.id}/enrollments`, {
        method: "POST",
        body: JSON.stringify({ branch_id: board.branch_id, course_id: board.course_id, batch_id: board.id }),
      });
      await reload();
      setHits([]);
      setQuery("");
      setSearched(false);
      setAddingStudent(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not enroll the student.");
    } finally {
      setEnrolling("");
    }
  }

  if (!board || board.id !== batchId) {
    return <section className="panel">{error ? <p className="error" role="alert">{error}</p> : <p>{loading ? "Loading batch…" : "This batch was not found."}</p>}</section>;
  }

  const here = safeBatchWorkspace(`/batches/${board.id}?${contextQuery(board, {
    section: section === "students" ? "" : section,
    student_page: studentPage > 1 ? String(studentPage) : "",
    assessment_page: assessmentPage > 1 ? String(assessmentPage) : "",
  }).toString()}`) || `/batches/${board.id}`;
  const teacherNeedle = teacherQuery.trim().toLowerCase();
  const papers = board.curriculum.find((item) => item.id === subjectId)?.papers || [];
  const visibleAssignments = board.assignments.filter((row) => {
    if (teacherStatus && row.status !== teacherStatus) return false;
    if (teacherSubject && row.subject_id !== teacherSubject) return false;
    if (teacherNeedle && !`${row.teacher_name} ${row.subject_name} ${row.paper_name}`.toLowerCase().includes(teacherNeedle)) return false;
    return true;
  });
  const examNeedle = assessmentQuery.trim().toLowerCase();
  const visibleExams = exams.filter((row) => {
    if (examNeedle && !`${row.title} ${row.scope_label} ${row.subject_name}`.toLowerCase().includes(examNeedle)) return false;
    if (assessmentStatus && row.marksheet_status !== assessmentStatus) return false;
    if (assessmentSubject && row.subject_id !== assessmentSubject) return false;
    return true;
  });
  const returnTo = encodeURIComponent(here);
  const listBack = safeAcademicReturn(params.get("returnTo")) || "/batches";
  const reportQuery = contextQuery(board);

  const status = catalogStatus(board);
  const dates = dateRange(board.started_on, board.ended_on);
  const intake = intakeLabel(board.session_key);
  const placeLine = [
    board.branch_name,
    board.course_name,
    intake !== "Not recorded" ? intake : "",
  ].filter(Boolean).join(" · ");
  const scheduleLine = [dates, board.timings].filter(Boolean).join(" · ");
  const summary: BatchSummary = board.summary || {
    students_current: board.students.total,
    students_historical: 0,
    teachers_current: new Set(board.assignments.filter((row) => row.status === "current").map((row) => row.teacher_id)).size,
    subjects: board.curriculum.length,
    marksheets: board.assessments.total,
    marksheets_open: board.assessments.items.filter((row) => row.status === "draft" || row.status === "submitted").length,
  };
  const summaryCards = [
    {
      key: "students",
      label: "Current students",
      count: summary.students_current,
      hint: summary.students_historical ? `${summary.students_historical} historical` : "Enrolled now",
      section: "students" as BatchSection,
      attention: false,
    },
    {
      key: "teachers",
      label: "Teachers",
      count: summary.teachers_current,
      hint: "Current teaching assignments",
      section: "teachers" as BatchSection,
      attention: false,
    },
    {
      key: "subjects",
      label: "Subjects",
      count: summary.subjects,
      hint: "On the course syllabus",
      section: "syllabus" as BatchSection,
      attention: false,
    },
    {
      key: "marksheets",
      label: "Marksheets",
      count: summary.marksheets,
      hint: summary.marksheets_open ? `${summary.marksheets_open} need attention` : "All clear",
      section: "assessments" as BatchSection,
      attention: summary.marksheets_open > 0,
    },
  ];

  return (
    <RecordPage
      eyebrow="Batch"
      title={board.name}
      status={status}
      lead={(
        <>
          <p className="meta">{placeLine || "Place not recorded"}</p>
          {scheduleLine ? <p className="meta">{scheduleLine}</p> : null}
        </>
      )}
      actions={section === "students" && canEnroll && !board.closed && !board.archived ? (
        <button type="button" onClick={() => setAddingStudent(true)}>Add enrollment</button>
      ) : null}
      menu={(
        <Menu
          open={actionsOpen}
          onOpenChange={setActionsOpen}
          label="Actions"
          variant="actions"
          align="end"
          actions
        >
          {canCorrect ? (
            <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setEditing(true); setError(""); }}>
              <Icon name="edit" />
              <span className="register-bar-action-copy">
                <strong>Edit batch</strong>
                <span>Name, dates, and placement</span>
              </span>
            </button>
          ) : null}
          {canCorrect ? (
            <button type="button" role="menuitem" disabled={saving} onClick={() => { setActionsOpen(false); void setClosed(!board.closed); }}>
              <Icon name="clear" />
              <span className="register-bar-action-copy">
                <strong>{board.closed ? "Reopen batch" : "Close batch"}</strong>
                <span>{board.closed ? "Accept enrollments again" : "Stop new enrollments"}</span>
              </span>
            </button>
          ) : null}
          {board.branch_id ? (
            <Link role="menuitem" to={`/institute/branches/${board.branch_id}?returnTo=${returnTo}`} onClick={() => setActionsOpen(false)}>
              <Icon name="view" />
              <span className="register-bar-action-copy">
                <strong>Open branch</strong>
                <span>{board.branch_name || "Branch"}</span>
              </span>
            </Link>
          ) : null}
          {board.course_id ? (
            <Link role="menuitem" to={`/courses/${board.course_id}?returnTo=${returnTo}`} onClick={() => setActionsOpen(false)}>
              <Icon name="view" />
              <span className="register-bar-action-copy">
                <strong>Open course</strong>
                <span>{board.course_name || "Course"}</span>
              </span>
            </Link>
          ) : null}
          <Link role="menuitem" to={`/views?level=batch&${reportQuery.toString()}`} onClick={() => setActionsOpen(false)}>
            <Icon name="view" />
            <span className="register-bar-action-copy">
              <strong>View performance</strong>
              <span>Academic view for this batch</span>
            </span>
          </Link>
          <Link role="menuitem" to={`/cards?${reportQuery.toString()}`} onClick={() => setActionsOpen(false)}>
            <Icon name="card" />
            <span className="register-bar-action-copy">
              <strong>Progress cards</strong>
              <span>Published results for this batch</span>
            </span>
          </Link>
          <Link role="menuitem" to={`/marksheets?${reportQuery.toString()}`} onClick={() => setActionsOpen(false)}>
            <Icon name="view" />
            <span className="register-bar-action-copy">
              <strong>Marksheets</strong>
              <span>Open marksheets in this scope</span>
            </span>
          </Link>
          <Link role="menuitem" to={`/ecr/${board.id}`} onClick={() => setActionsOpen(false)}>
            <Icon name="view" />
            <span className="register-bar-action-copy">
              <strong>Exam register</strong>
              <span>Exams for this batch</span>
            </span>
          </Link>
        </Menu>
      )}
      back={<Link className="quiet back-link" to={listBack}>← Batches</Link>}
      summary={(
        <ul className="overview-metric-grid batch-summary-cards" aria-label="Batch summary">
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
        <nav className="page-tabs" role="tablist" aria-label="Batch" onKeyDown={(event) => moveTab(event, SECTIONS, section, chooseSection)}>
          <button type="button" role="tab" aria-selected={section === "students"} onClick={() => chooseSection("students")}>
            Students · {summary.students_current}
          </button>
          <button type="button" role="tab" aria-selected={section === "teachers"} onClick={() => chooseSection("teachers")}>
            Teachers · {summary.teachers_current}
          </button>
          <button type="button" role="tab" aria-selected={section === "syllabus"} onClick={() => chooseSection("syllabus")}>
            Syllabus · {summary.subjects}
          </button>
          <button type="button" role="tab" aria-selected={section === "assessments"} onClick={() => chooseSection("assessments")}>
            Assessments · {summary.marksheets}
          </button>
        </nav>
      )}
    >
      {error ? <p className="error" role="alert">{error}</p> : null}
      {editing ? (
        <BatchEditor
          board={board}
          onClose={() => setEditing(false)}
          onSaved={async (body) => {
            notify(
              body.name
                ? `Renamed ${board.name}. The previous name stays on the record.`
                : body.archived
                  ? `Archived ${board.name}.`
                  : body.archived === false
                    ? `Restored ${board.name}.`
                    : `Saved ${board.name}.`,
            );
            setEditing(false);
            await reload();
          }}
        />
      ) : null}

      {section === "students" ? (
        <>
          <form className="register-bar register-bar-embedded" onSubmit={(event) => {
            event.preventDefault();
            const next = new URLSearchParams(params);
            const field = event.currentTarget.elements.namedItem("student_q");
            const value = field instanceof HTMLInputElement ? field.value.trim() : "";
            if (value) next.set("student_q", value);
            else next.delete("student_q");
            next.delete("student_page");
            setParams(next);
          }}>
            <div className="register-bar-tools">
              <label className="register-bar-search">
                <span className="sr-only">Search students</span>
                <input name="student_q" defaultValue={studentQuery} aria-label="Search students in this batch" placeholder="Name or code" />
              </label>
              <label>
                <span className="sr-only">Enrollment</span>
                <select aria-label="Enrollment status" value={studentState} onChange={(event) => {
                  const next = new URLSearchParams(params);
                  if (event.target.value) next.set("student_state", event.target.value);
                  else next.delete("student_state");
                  next.delete("student_page");
                  setParams(next);
                }}>
                  <option value="">Current and historical</option>
                  <option value="current">Current</option>
                  <option value="historical">Historical</option>
                </select>
              </label>
              <button type="submit">Search</button>
            </div>
          </form>
          {board.students.total === 0 ? <p>{studentQuery || studentState ? "No students match." : "No students are enrolled in this batch."}</p> : (
            <>
              <div className="person-card-viewport" ref={viewportRef}>
                {board.students.items.length > 0 ? (
                  <div className="table-wrap">
                    <table className="people-table">
                      <caption className="sr-only">Students enrolled in this batch</caption>
                      <thead>
                        <tr>
                          <th>Student</th>
                          <th>Enrollment</th>
                          <th>Dates</th>
                        </tr>
                      </thead>
                      <tbody>
                        {board.students.items.map((row) => {
                          const historical = Boolean(row.ended_on);
                          const dates = dateRange(row.started_on, row.ended_on);
                          return (
                            <tr key={row.enrollment_id}>
                              <td>
                                <div className="person-cell">
                                  <Link to={`/students?student=${row.id}&${contextQuery(board)}`}>{row.display_name}</Link>
                                  <span className="meta">{row.student_code || "No student ID"}</span>
                                </div>
                              </td>
                              <td>
                                <span className={`status-pill ${historical ? "is-historical" : "is-active"}`}>{historical ? "Historical" : "Current"}</span>
                              </td>
                              <td>{dates || "—"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
              <Pager
                from={board.students.total === 0 ? 0 : (board.students.page - 1) * pageSize + 1}
                to={Math.min(board.students.total, (board.students.page - 1) * pageSize + board.students.items.length)}
                total={board.students.total}
                page={board.students.page}
                pages={board.students.pages}
                onPage={(nextPage) => turn("student_page", nextPage)}
              />
            </>
          )}
        </>
      ) : null}

      {section === "teachers" ? (
        <>
          <div className="title-row">
            <h2>Teachers</h2>
            {canAssign && !board.closed && !board.archived ? <button type="button" onClick={() => setAssigning(true)}>Assign teacher</button> : null}
          </div>
          <p className="meta">A teaching assignment is not login access. Ending it keeps the record.</p>
          <form className="toolbar" onSubmit={(event) => event.preventDefault()}>
            <label>Search
              <input value={teacherQuery} aria-label="Search teachers" placeholder="Teacher, subject, or paper" onChange={(event) => setTeacherQuery(event.target.value)} />
            </label>
            <label>Status
              <select aria-label="Assignment status" value={teacherStatus} onChange={(event) => setTeacherStatus(event.target.value)}>
                <option value="">Any status</option>
                <option value="current">Current</option>
                <option value="ended">Ended</option>
              </select>
            </label>
            <label>Subject
              <select aria-label="Assignment subject" value={teacherSubject} onChange={(event) => setTeacherSubject(event.target.value)}>
                <option value="">Any subject</option>
                {board.curriculum.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
              </select>
            </label>
          </form>
          {visibleAssignments.length === 0 ? <p>{board.assignments.length === 0 ? "No teacher is assigned to this batch." : "No teachers match."}</p> : (
            <div className="person-card-viewport" ref={viewportRef}>
              <div className="table-wrap">
                <table className="people-table">
                  <caption className="sr-only">Teachers assigned to this batch</caption>
                  <thead>
                    <tr>
                      <th>Teacher</th>
                      <th>Subject</th>
                      <th>Paper</th>
                      <th>Status</th>
                      <th>Dates</th>
                      {canAssign ? <th>Actions</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleAssignments.map((row) => {
                      const dates = dateRange(row.started_on, row.ended_on);
                      const ended = row.status === "ended";
                      return (
                        <tr key={row.id}>
                          <td>
                            <div className="person-cell">
                              <Link to={`/teachers/${row.teacher_id}?returnTo=${returnTo}`}>{row.teacher_name}</Link>
                            </div>
                          </td>
                          <td>{row.subject_name || "Subject not recorded"}</td>
                          <td>{row.paper_name || "Every paper"}</td>
                          <td>
                            <span className={`status-pill ${ended ? "is-historical" : "is-active"}`}>{ended ? "Ended" : "Current"}</span>
                          </td>
                          <td>{dates || "—"}</td>
                          {canAssign ? (
                            <td>
                              {!ended ? (
                                <button type="button" className="quiet" onClick={() => void endAssignment(row)}>
                                  End assignment
                                </button>
                              ) : null}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : null}

      {section === "syllabus" ? (
        <PublishedSyllabusOutline courseId={board.course_id} />
      ) : null}

      {section === "assessments" ? (
        <>
          <h2>Assessments</h2>
          <form className="toolbar" onSubmit={(event) => {
            event.preventDefault();
            const next = new URLSearchParams(params);
            const field = event.currentTarget.elements.namedItem("assessment_q");
            const value = field instanceof HTMLInputElement ? field.value.trim() : "";
            if (value) next.set("assessment_q", value);
            else next.delete("assessment_q");
            next.delete("assessment_page");
            setParams(next);
          }}>
            <label>Search
              <input name="assessment_q" defaultValue={assessmentQuery} aria-label="Search assessments" placeholder="Marksheet title" />
            </label>
            <label>Status
              <select aria-label="Assessment status" value={assessmentStatus} onChange={(event) => {
                const next = new URLSearchParams(params);
                if (event.target.value) next.set("assessment_status", event.target.value);
                else next.delete("assessment_status");
                next.delete("assessment_page");
                setParams(next);
              }}>
                <option value="">Any status</option>
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
                <option value="published">Published</option>
              </select>
            </label>
            <label>Subject
              <select aria-label="Assessment subject" value={assessmentSubject} onChange={(event) => {
                const next = new URLSearchParams(params);
                if (event.target.value) next.set("assessment_subject", event.target.value);
                else next.delete("assessment_subject");
                next.delete("assessment_page");
                setParams(next);
              }}>
                <option value="">Any subject</option>
                {board.curriculum.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
              </select>
            </label>
            <button type="submit">Search</button>
          </form>
          {visibleExams.length === 0 ? <p>{assessmentQuery || assessmentStatus || assessmentSubject ? "No exams match." : "No exams are recorded for this batch."}</p> : (
            <div className="person-card-viewport" ref={viewportRef}>
              <div className="table-wrap">
                <table className="people-table">
                  <caption className="sr-only">Exams recorded for this batch</caption>
                  <thead>
                    <tr>
                      <th>Exam</th>
                      <th>Date</th>
                      <th>Attended</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleExams.map((row) => {
                      const sheetStatus = marksheetStatus(row.marksheet_status);
                      return (
                        <tr key={row.id}>
                          <td>
                            <div className="person-cell">
                              <Link to={`/marksheets/${row.marksheet_id}?${reportQuery.toString()}&returnTo=${returnTo}`}>{row.title}</Link>
                              {row.scope_label ? <span className="meta">{row.scope_label}</span> : null}
                            </div>
                          </td>
                          <td>{formatDisplayDate(row.exam_date)}</td>
                          <td>{row.attended} / {row.roster_total}</td>
                          <td><span className={`status-pill is-${sheetStatus.tone}`}>{sheetStatus.label}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : null}

      {addingStudent ? (
        <StudentDialog title="Add enrollment" onClose={() => { setAddingStudent(false); setHits([]); setSearched(false); }} dirty={Boolean(query.trim() || hits.length)}>
          <form className="form-grid" onSubmit={findStudents}>
            <p className="span-2">Find an existing student. A new applicant starts in Admissions.</p>
            <label className="span-2">Student
              <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Find a student" />
            </label>
            <div className="dialog-actions span-2">
              <button type="button" className="secondary" onClick={() => { setAddingStudent(false); setHits([]); setSearched(false); }}>Cancel</button>
              <button type="submit" disabled={!query.trim()}>Find</button>
              <Link to={`/students/admissions?course_id=${board.course_id}`}>Open admissions</Link>
            </div>
            {searched && hits.length === 0 ? <p className="span-2">No students match. Clear the search or open admissions.</p> : null}
            {hits.length === 0 ? null : (
              <ul className="span-2">
                {hits.map((row) => (
                  <li key={row.id}>
                    {row.display_name} {row.student_code ? `(${row.student_code})` : ""}
                    <button type="button" className="quiet" disabled={enrolling === row.id} onClick={() => enroll(row)}>Enroll</button>
                  </li>
                ))}
              </ul>
            )}
          </form>
        </StudentDialog>
      ) : null}
      {assigning ? (
        <StudentDialog title="Assign teacher" onClose={() => setAssigning(false)} dirty={Boolean(teacherId || subjectId || paperId || startedOn)}>
          <form className="form-grid" onSubmit={assign}>
            <p className="span-2">This records who teaches the subject. It does not grant an account.</p>
            <label>Teacher
              <select value={teacherId} aria-label="Teacher" onChange={(event) => setTeacherId(event.target.value)}>
                <option value="">Choose</option>
                {teachers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label>Subject
              <select value={subjectId} aria-label="Subject" onChange={(event) => { setSubjectId(event.target.value); setPaperId(""); }}>
                <option value="">Choose</option>
                {board.curriculum.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label>Paper
              <select value={paperId} aria-label="Paper" onChange={(event) => setPaperId(event.target.value)}>
                <option value="">Every paper</option>
                {papers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label>From
              <input type="date" value={startedOn} aria-label="Assignment from" onChange={(event) => setStartedOn(event.target.value)} />
            </label>
            <div className="dialog-actions span-2">
              <button type="button" className="secondary" onClick={() => setAssigning(false)}>Cancel</button>
              <button type="submit" disabled={saving || !teacherId || !subjectId}>{saving ? "Saving…" : "Assign teacher"}</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
    </RecordPage>
  );
}

function BatchEditor({
  board,
  onClose,
  onSaved,
}: {
  board: Workspace;
  onClose: () => void;
  onSaved: (body: BatchChange) => Promise<void>;
}) {
  const [name, setName] = useState(board.name);
  const [archived, setArchived] = useState(Boolean(board.archived));
  const [closed, setClosed] = useState(Boolean(board.closed));
  const [startedOn, setStartedOn] = useState(board.started_on || "");
  const [endedOn, setEndedOn] = useState(board.ended_on || "");
  const [timings, setTimings] = useState(board.timings || "");
  const [courseId, setCourseId] = useState(board.course_id || "");
  const [branchId, setBranchId] = useState(board.branch_id || "");
  const [catalog, setCatalog] = useState<PlacementCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const currentCourse = board.course_id
    ? { id: board.course_id, name: board.course_name || "Current course" }
    : null;
  const currentBranch = board.branch_id
    ? { id: board.branch_id, name: board.branch_name || "Current branch" }
    : null;
  const courses = (() => {
    const rows = [...(catalog?.courses || [])].filter((item) => !item.archived || item.id === board.course_id);
    if (currentCourse && !rows.some((item) => item.id === currentCourse.id)) rows.push(currentCourse);
    return rows.sort((left, right) => left.name.localeCompare(right.name));
  })();
  const branchesForCourse = (() => {
    const offered = new Set(
      (catalog?.offerings || [])
        .filter((item) => item.course_id === courseId)
        .map((item) => item.branch_id || ""),
    );
    const rows = [...(catalog?.branches || [])].filter((branch) => {
      if (branch.archived && branch.id !== board.branch_id) return false;
      return offered.has(branch.id);
    });
    if (branchId && !rows.some((item) => item.id === branchId)) {
      const named = (catalog?.branches || []).find((item) => item.id === branchId)
        || (currentBranch && currentBranch.id === branchId ? currentBranch : null);
      rows.push(named || { id: branchId, name: "Selected branch" });
    }
    return rows.sort((left, right) => left.name.localeCompare(right.name));
  })();
  const dirty =
    name.trim() !== board.name
    || archived !== Boolean(board.archived)
    || closed !== Boolean(board.closed)
    || startedOn !== (board.started_on || "")
    || endedOn !== (board.ended_on || "")
    || timings !== (board.timings || "")
    || courseId !== (board.course_id || "")
    || branchId !== (board.branch_id || "");

  useEffect(() => {
    let cancelled = false;
    api<PlacementCatalog>("/api/v1/catalog")
      .then((next) => {
        if (cancelled) return;
        setCatalog(next);
        setCatalogError("");
      })
      .catch((reason: Error) => {
        if (!cancelled) setCatalogError(reason.message || "Could not load courses and branches.");
      });
    return () => { cancelled = true; };
  }, []);

  function chooseCourse(id: string) {
    setCourseId(id);
    const offered = (catalog?.offerings || []).filter((item) => item.course_id === id).map((item) => item.branch_id || "");
    if (offered.length && !offered.includes(branchId)) setBranchId(offered.find(Boolean) || "");
  }

  async function requestClose() {
    if (!(await requestDiscard(dirty))) return;
    onClose();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a name.");
      return;
    }
    if (!courseId || !branchId) {
      setError("Choose a course and a branch.");
      return;
    }
    const body: BatchChange = {};
    if (trimmed !== board.name) body.name = trimmed;
    if (archived !== Boolean(board.archived)) body.archived = archived;
    if (startedOn !== (board.started_on || "")) body.started_on = startedOn;
    if (endedOn !== (board.ended_on || "")) body.ended_on = endedOn;
    if (timings !== (board.timings || "")) body.timings = timings;
    if (closed !== Boolean(board.closed)) body.closed = closed;
    if (courseId !== (board.course_id || "")) body.course_id = courseId;
    if (branchId !== (board.branch_id || "")) body.branch_id = branchId;
    if (!Object.keys(body).length) {
      onClose();
      return;
    }
    body.expected_revision = board.revision || 0;
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/catalog/batch/${board.id}`, { method: "PATCH", body: JSON.stringify(body) });
      await onSaved(body);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Edit batch" onClose={() => void requestClose()}>
      <form onSubmit={save}>
        <label>Name
          <input value={name} aria-label="Batch name" onChange={(event) => setName(event.target.value)} />
        </label>
        <label>Course
          <select value={courseId} aria-label="Course" onChange={(event) => chooseCourse(event.target.value)}>
            {!courses.length ? <option value={courseId || ""}>{catalog ? "Add a course first" : "Loading courses…"}</option> : null}
            {courses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>Branch
          <select value={branchId} aria-label="Branch" onChange={(event) => setBranchId(event.target.value)}>
            {branchesForCourse.length ? null : <option value="">{catalog ? "Offer this course at a branch first" : "Loading branches…"}</option>}
            {branchesForCourse.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <p className="meta">Moving the batch updates enrollments and related records to the chosen branch and course. End teaching assignments before changing course.</p>
        {catalogError ? <p className="error" role="alert">{catalogError}</p> : null}
        <label>Status
          <select value={archived ? "archived" : "active"} aria-label="Status" onChange={(event) => setArchived(event.target.value === "archived")}>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        {archived !== Boolean(board.archived) ? (
          <p className="meta">
            {archived
              ? "Archiving keeps the batch, its enrollments, assignments, and results. New enrollments and assignments stay out until this record is restored."
              : "Restoring allows new enrollments and assignments again."}
          </p>
        ) : null}
        <label>
          <input type="checkbox" checked={closed} aria-label="Closed" onChange={(event) => setClosed(event.target.checked)} /> Closed (not accepting enrollments)
        </label>
        <p className="meta">Closing the batch keeps new enrollments out. The end date stays a date on the batch.</p>
        <div className="form-grid">
          <label>Start date
            <input type="date" value={startedOn} aria-label="Start date" onChange={(event) => setStartedOn(event.target.value)} />
          </label>
          <label>End date
            <input type="date" value={endedOn} aria-label="End date" onChange={(event) => setEndedOn(event.target.value)} />
          </label>
        </div>
        <p className="meta">Intake stays on the batch name.</p>
        <label>Schedule
          <input value={timings} aria-label="Schedule" onChange={(event) => setTimings(event.target.value)} />
        </label>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={() => void requestClose()}>Cancel</button>
          <button type="submit" disabled={saving || !name.trim() || !courseId || !branchId}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}
