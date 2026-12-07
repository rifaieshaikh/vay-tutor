import { FormEvent, useCallback, useEffect, useId, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { notify } from "../notify";
import { useRecordLabel } from "../orientation";
import { SyllabusCoverageField, coverageSummary, useRootChildConfirm, usePublishedCoverage } from "../academics/syllabus";
import { Icon, Menu, StudentDialog } from "../ui";
import { RecordPage, RegisterPage } from "../layouts/PageShells";

type OnlineAssessment = {
  id: string;
  course_id: string;
  title: string;
  type_key: string;
  type_version?: number;
  syllabus_item_ids?: string[];
  published_version?: number;
  published_version_id?: string | null;
  papers?: Paper[];
  duration_minutes?: number | null;
  attempt_limit?: number | null;
  release?: string;
};

type Paper = {
  id?: string;
  title: string;
  sections: Section[];
};

type Section = {
  id?: string;
  title: string;
  required?: boolean;
  choose?: number | null;
  groups: Group[];
};

type Group = {
  id?: string;
  title?: string;
  questions: { question_id: string; version?: number }[];
};

type QuestionRow = {
  id: string;
  question_id: string;
  version: number;
  format: string;
  stem: string;
};

type AttemptQuestion = {
  id: string;
  format: string;
  stem: string;
  choices?: { id: string; text: string }[];
  key?: unknown;
  explanation?: string;
  result?: { score: string; maximum: string; state: string };
};

type AttemptView = {
  id: string;
  version_id: string;
  student_id: string;
  status: string;
  released: boolean;
  questions: AttemptQuestion[];
  answers: Record<string, unknown>;
  structure: { id: string; title: string; sections: { id: string; title: string }[] }[];
  score?: { total: string; maximum: string; outcome?: string | null };
};

type StudentChoice = { id: string; display_name: string; student_code?: string };

type CatalogCourse = { id: string; name: string; archived?: boolean };
type Catalog = { courses: CatalogCourse[] };

const QUESTION_FORMATS = [
  { id: "single_choice", label: "Multiple choice (one answer)" },
  { id: "true_false", label: "True or false" },
  { id: "short_text", label: "Written answer (graded by hand)" },
] as const;
const FORMAT_LABELS: Record<string, string> = Object.fromEntries(QUESTION_FORMATS.map((item) => [item.id, item.label]));
const CHOICE_IDS = "abcdefghij";

function readCourseId(params: URLSearchParams) {
  return params.get("course_id") || "";
}

function paperSummary(papers: Paper[] | undefined) {
  if (!papers?.length) return "No papers";
  let sections = 0;
  let questions = 0;
  for (const paper of papers) {
    sections += paper.sections.length;
    for (const section of paper.sections) {
      for (const group of section.groups) {
        questions += group.questions.length;
      }
    }
  }
  return `${papers.length} paper${papers.length === 1 ? "" : "s"} · ${sections} section${sections === 1 ? "" : "s"} · ${questions} question${questions === 1 ? "" : "s"}`;
}

function newIdempotencyKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `submit-${Date.now()}`;
}

export function OnlineAssessmentsPage({ canAdd }: { canAdd: boolean }) {
  const [params, setParams] = useSearchParams();
  const courseId = readCourseId(params);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [items, setItems] = useState<OnlineAssessment[] | null>(null);
  const [types, setTypes] = useState<{ type_key: string; label: string }[]>([]);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [typeKey, setTypeKey] = useState("");

  useEffect(() => {
    api<Catalog>("/api/v1/catalog")
      .then((body) => setCatalog(body))
      .catch(() => setCatalog({ courses: [] }));
  }, []);

  const courses = useMemo(
    () => [...(catalog?.courses || [])].filter((item) => !item.archived).sort((a, b) => a.name.localeCompare(b.name)),
    [catalog],
  );

  const load = useCallback(async (id: string) => {
    if (!id) {
      setItems([]);
      setTypes([]);
      return;
    }
    setError("");
    try {
      const [listBody, typesBody] = await Promise.all([
        api<{ items: OnlineAssessment[] }>(`/api/v1/courses/${id}/online-assessments`),
        api<{ items: { type_key: string; label: string }[] }>(`/api/v1/courses/${id}/assessment-types`),
      ]);
      setItems(listBody.items);
      setTypes(typesBody.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load assessments.");
      setItems([]);
    }
  }, []);

  useEffect(() => {
    setItems(null);
    void load(courseId);
  }, [courseId, load]);

  function chooseCourse(id: string) {
    const next = new URLSearchParams(params);
    if (id) next.set("course_id", id);
    else next.delete("course_id");
    setParams(next);
  }

  async function createAssessment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!courseId || !typeKey || !title.trim()) return;
    setError("");
    try {
      const created = await api<OnlineAssessment>(`/api/v1/courses/${courseId}/online-assessments`, {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), type_key: typeKey, papers: [] }),
      });
      notify(`Created ${created.title}.`);
      setCreateOpen(false);
      setTitle("");
      await load(courseId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create assessment.");
    }
  }

  return (
    <RegisterPage eyebrow="Assessments" title="Online assessments">
      {error ? <p className="error" role="alert">{error}</p> : null}
      <form className="toolbar" onSubmit={(event) => event.preventDefault()}>
        <label>Course
          <select value={courseId} aria-label="Course" onChange={(event) => chooseCourse(event.target.value)}>
            <option value="">Choose a course</option>
            {courses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {canAdd && courseId ? (
          <button type="button" onClick={() => { setTypeKey(types[0]?.type_key || ""); setTitle(""); setCreateOpen(true); }} disabled={!types.length}>New assessment</button>
        ) : null}
      </form>
      {!courseId ? <p className="meta">Choose a course to list its online assessments.</p> : null}
      {courseId && items === null ? <p>Loading…</p> : null}
      {courseId && items && items.length === 0 ? <p>No online assessments on this course yet.</p> : null}
      {courseId && items && items.length > 0 ? (
        <div className="table-wrap">
          <table className="people-table">
            <caption className="sr-only">Online assessments on this course</caption>
            <thead>
              <tr>
                <th>Assessment</th>
                <th>Type</th>
                <th>Contents</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const published = (item.published_version || 0) > 0;
                const courseName = courses.find((row) => row.id === courseId)?.name || "Course";
                const typeLabel = types.find((row) => row.type_key === item.type_key)?.label || item.type_key;
                return (
                  <tr key={item.id}>
                    <td>
                      <div className="person-cell">
                        <Link to={`/online-assessments/${item.id}`}>{item.title}</Link>
                        <span className="meta">{courseName}</span>
                      </div>
                    </td>
                    <td>{typeLabel}</td>
                    <td>{paperSummary(item.papers)}</td>
                    <td>
                      <span className={`status-pill ${published ? "is-published" : "is-draft"}`}>
                        {published ? `Published v${item.published_version}` : "Draft"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {createOpen ? (
        <StudentDialog title="New online assessment" onClose={() => setCreateOpen(false)} dirty={Boolean(title.trim() || typeKey)}>
          <form className="form-grid" onSubmit={createAssessment}>
            <label>Title
              <input value={title} aria-label="Title" onChange={(event) => setTitle(event.target.value)} maxLength={200} required />
            </label>
            <label>Assessment type
              <select value={typeKey} aria-label="Assessment type" onChange={(event) => setTypeKey(event.target.value)} required>
                <option value="">Choose a type</option>
                {types.map((item) => <option key={item.type_key} value={item.type_key}>{item.label}</option>)}
              </select>
            </label>
            {!types.length ? <p className="meta">Enable an assessment type on this course first.</p> : null}
            <div className="row-actions">
              <button type="submit" disabled={!typeKey}>Create</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
    </RegisterPage>
  );
}

export function OnlineAssessmentPage({ canEdit, canPublish, canSit }: { canEdit: boolean; canPublish: boolean; canSit: boolean }) {
  const { assessmentId = "" } = useParams();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<OnlineAssessment | null>(null);
  const [bank, setBank] = useState<QuestionRow[]>([]);
  const [error, setError] = useState("");
  const [lastVersionId, setLastVersionId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [addingQuestion, setAddingQuestion] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [qFormat, setQFormat] = useState<string>("single_choice");
  const [qStem, setQStem] = useState("");
  const [qChoices, setQChoices] = useState<string[]>(["", ""]);
  const [qKey, setQKey] = useState("");
  const [qTrue, setQTrue] = useState("");
  const [qMarks, setQMarks] = useState("1");
  const [qExplanation, setQExplanation] = useState("");
  const [qError, setQError] = useState("");
  const [students, setStudents] = useState<StudentChoice[] | null>(null);
  const [studentsFailed, setStudentsFailed] = useState(false);
  const [coverageIds, setCoverageIds] = useState<string[]>([]);
  const [savingCoverage, setSavingCoverage] = useState(false);
  const coverage = usePublishedCoverage(detail?.course_id || "");
  const { guard: guardCoverage, dialog: coverageConfirm } = useRootChildConfirm(coverage.options);

  const load = useCallback(async () => {
    if (!assessmentId) return;
    setError("");
    try {
      const body = await api<OnlineAssessment>(`/api/v1/online-assessments/${assessmentId}`);
      setDetail(body);
      setCoverageIds(body.syllabus_item_ids || []);
      setLastVersionId(body.published_version_id || "");
      const bankBody = await api<{ items: QuestionRow[] }>(`/api/v1/courses/${body.course_id}/question-bank`);
      setBank(bankBody.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load assessment.");
      setDetail(null);
    }
  }, [assessmentId]);

  useEffect(() => {
    setDetail(null);
    void load();
  }, [load]);

  useRecordLabel(detail?.title || "");

  async function addMcqFromBank(questionId: string) {
    if (!detail) return;
    setError("");
    const papers = detail.papers?.length
      ? detail.papers.map((paper) => ({ ...paper, sections: [...paper.sections] }))
      : [{ title: "Paper 1", sections: [{ title: "Section A", groups: [{ questions: [] as { question_id: string }[] }] }] }];
    const section = papers[0].sections[0] || { title: "Section A", groups: [{ questions: [] as { question_id: string }[] }] };
    const group = section.groups[0] || { questions: [] as { question_id: string }[] };
    const nextQuestions = [...group.questions];
    if (!nextQuestions.some((item) => item.question_id === questionId)) {
      nextQuestions.push({ question_id: questionId });
    }
    papers[0] = {
      ...papers[0],
      sections: [{ ...section, groups: [{ ...group, questions: nextQuestions }] }],
    };
    try {
      const updated = await api<OnlineAssessment>(`/api/v1/online-assessments/${assessmentId}`, {
        method: "PATCH",
        body: JSON.stringify({ papers }),
      });
      setDetail(updated);
      notify("Question added.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update structure.");
    }
  }

  function resetQuestionForm() {
    setQFormat("single_choice");
    setQStem("");
    setQChoices(["", ""]);
    setQKey("");
    setQTrue("");
    setQMarks("1");
    setQExplanation("");
    setQError("");
  }

  function questionPayload() {
    const stem = qStem.trim();
    if (!stem) return { problem: "Enter the question prompt." };
    const marks = qMarks.trim();
    if (!marks || !Number.isFinite(Number(marks)) || Number(marks) <= 0) return { problem: "Enter a maximum score above zero." };
    const base = { format: qFormat, stem, marks, explanation: qExplanation.trim() };
    if (qFormat === "single_choice") {
      const texts = qChoices.map((text) => text.trim());
      if (texts.some((text) => !text)) return { problem: "Fill in every option, or remove the empty ones." };
      if (texts.length < 2) return { problem: "Give at least two options." };
      if (!qKey) return { problem: "Choose the correct answer." };
      const choices = texts.map((text, index) => ({ id: CHOICE_IDS[index], text }));
      return { body: { ...base, choices, key: qKey } };
    }
    if (qFormat === "true_false") {
      if (!qTrue) return { problem: "Choose whether the statement is true or false." };
      return { body: { ...base, key: qTrue === "true" } };
    }
    return { body: base };
  }

  async function createQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const { body, problem } = questionPayload();
    if (!body) {
      setQError(problem || "Check the question.");
      return;
    }
    setQError("");
    setError("");
    try {
      const created = await api<QuestionRow>(`/api/v1/courses/${detail.course_id}/question-bank`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      notify("Question added to the bank.");
      setBank((rows) => [...rows.filter((item) => item.question_id !== created.question_id), created]);
      setAddingQuestion(false);
      resetQuestionForm();
      await addMcqFromBank(created.question_id);
    } catch (reason) {
      setQError(reason instanceof Error ? reason.message : "Could not create question.");
    }
  }

  const savedCoverage = detail?.syllabus_item_ids || [];
  const coverageChanged = savedCoverage.length !== coverageIds.length || coverageIds.some((id) => !savedCoverage.includes(id));

  async function saveCoverage() {
    if (coverageIds.length === 0) {
      setError("Choose at least one syllabus item.");
      return;
    }
    setSavingCoverage(true);
    setError("");
    try {
      const updated = await api<OnlineAssessment>(`/api/v1/online-assessments/${assessmentId}`, {
        method: "PATCH",
        body: JSON.stringify({ syllabus_item_ids: coverageIds }),
      });
      setDetail(updated);
      setCoverageIds(updated.syllabus_item_ids || coverageIds);
      notify("Syllabus coverage saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save syllabus coverage.");
    } finally {
      setSavingCoverage(false);
    }
  }

  async function publish() {
    if (savedCoverage.length === 0 || coverageChanged) {
      setError("Save syllabus coverage before publishing.");
      return;
    }
    setError("");
    try {
      const body = await api<{ version_id: string; version: number; maximum: string }>(
        `/api/v1/online-assessments/${assessmentId}/publish`,
        { method: "POST" },
      );
      setLastVersionId(body.version_id);
      notify(`Published version ${body.version} (max ${body.maximum}).`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not publish.");
    }
  }

  const sitCourseId = detail?.course_id || "";
  useEffect(() => {
    if (!canSit || !sitCourseId) return;
    let cancelled = false;
    setStudents(null);
    setStudentsFailed(false);
    api<{ items: StudentChoice[] }>(`/api/v1/students?course_id=${encodeURIComponent(sitCourseId)}&enrollment=current`)
      .then((body) => { if (!cancelled) setStudents(body.items); })
      .catch(() => { if (!cancelled) setStudentsFailed(true); });
    return () => { cancelled = true; };
  }, [canSit, sitCourseId]);

  async function startAttempt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lastVersionId || !studentId.trim()) return;
    setError("");
    try {
      const body = await api<AttemptView & { resumed?: boolean }>(
        `/api/v1/assessment-versions/${lastVersionId}/attempts`,
        { method: "POST", body: JSON.stringify({ student_id: studentId.trim() }) },
      );
      notify(body.resumed ? "Resumed open attempt." : "Attempt started.");
      navigate(`/online-attempts/${body.id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not start attempt.");
    }
  }

  if (!detail) {
    return (
      <section className="panel wide">
        <p className="meta"><Link to="/online-assessments">Online assessments</Link></p>
        {error ? <p className="error" role="alert">{error}</p> : <p>Loading…</p>}
      </section>
    );
  }

  const published = (detail.published_version || 0) > 0;
  return (
    <RecordPage
      eyebrow="Online assessment"
      title={detail.title}
      status={published ? { label: `Published v${detail.published_version}`, tone: "published" } : { label: "Draft", tone: "draft" }}
      lead={<p className="meta">{detail.type_key}</p>}
      back={<Link className="quiet back-link" to={`/online-assessments?course_id=${detail.course_id}`}>← Online assessments</Link>}
      actions={canPublish ? <button type="button" disabled={savedCoverage.length === 0 || coverageChanged} onClick={publish}>Publish</button> : null}
      menu={(
        <Menu open={actionsOpen} onOpenChange={setActionsOpen} label="Actions" variant="actions" align="end" actions>
          <Link role="menuitem" to={`/online-assessments?course_id=${detail.course_id}`} onClick={() => setActionsOpen(false)}>
            <Icon name="view" />
            <span className="register-bar-action-copy">
              <strong>All assessments</strong>
              <span>Back to the online list</span>
            </span>
          </Link>
        </Menu>
      )}
    >
      {error ? <p className="error" role="alert">{error}</p> : null}
      <h2>Syllabus coverage</h2>
      {canEdit ? (
        <>
          <label>Syllabus
            <SyllabusCoverageField
              courseId={detail.course_id}
              coverage={coverage}
              values={coverageIds}
              onChange={setCoverageIds}
            />
          </label>
          <div className="row-actions">
            <button type="button" disabled={savingCoverage || coverageIds.length === 0 || !coverageChanged} onClick={() => guardCoverage(coverageIds, () => void saveCoverage())}>Save coverage</button>
          </div>
        </>
      ) : (
        <p>{savedCoverage.length ? (coverageSummary(coverage.options, savedCoverage).join(", ") || `${savedCoverage.length} syllabus items`) : "No syllabus coverage yet."}</p>
      )}
      {savedCoverage.length === 0 ? <p className="meta">Choose syllabus coverage and save it before this assessment can be published.</p> : null}
      {coverageConfirm}
      <h2>Structure</h2>
      <p className="meta">{paperSummary(detail.papers)}</p>
      {!detail.papers?.length ? <p>No papers yet.</p> : (
        <ul>
          {detail.papers.map((paper, paperIndex) => (
            <li key={paper.id || paperIndex}>
              <strong>{paper.title || `Paper ${paperIndex + 1}`}</strong>
              <ul>
                {paper.sections.map((section, sectionIndex) => (
                  <li key={section.id || sectionIndex}>
                    {section.title || `Section ${sectionIndex + 1}`}
                    {section.choose ? ` · answer ${section.choose}` : ""}
                    {" · "}
                    {section.groups.reduce((count, group) => count + group.questions.length, 0)} questions
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <>
          <div className="title-row">
            <h2>Question bank</h2>
            <button type="button" onClick={() => { resetQuestionForm(); setAddingQuestion(true); }}>Add question</button>
          </div>
          {bank.length === 0 ? <p className="meta">No questions in the bank yet.</p> : (
            <ul className="people">
              {bank.map((item) => (
                <li key={item.id}>
                  {item.stem.slice(0, 120)}{item.stem.length > 120 ? "…" : ""}
                  {" · "}{FORMAT_LABELS[item.format] || item.format}
                  {" "}
                  <button type="button" className="quiet" onClick={() => addMcqFromBank(item.question_id)}>Add to assessment</button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
      {canSit && lastVersionId ? (
        <>
          <h2>Start sitting</h2>
          <form className="form-grid" onSubmit={startAttempt}>
            {students && !studentsFailed ? (
              <label>Student
                <select value={studentId} aria-label="Student" onChange={(event) => setStudentId(event.target.value)} required>
                  <option value="">Choose a student</option>
                  {students.map((item) => <option key={item.id} value={item.id}>{item.display_name}{item.student_code ? ` (${item.student_code})` : ""}</option>)}
                </select>
              </label>
            ) : studentsFailed ? (
              <label>Student ID
                <input value={studentId} aria-label="Student ID" onChange={(event) => setStudentId(event.target.value)} required />
                <span className="meta">The student list could not be loaded, so paste the student's ID instead.</span>
              </label>
            ) : <p className="meta">Loading students…</p>}
            {students && !studentsFailed && students.length === 0 ? <p className="meta">No currently enrolled students on this course.</p> : null}
            <p className="meta">Uses the latest published version{detail.published_version ? ` (v${detail.published_version})` : ""}.</p>
            <button type="submit" disabled={!studentId.trim()}>Start attempt</button>
          </form>
        </>
      ) : null}
      {addingQuestion ? (
        <StudentDialog title="Add question" onClose={() => setAddingQuestion(false)} dirty={Boolean(qStem.trim())}>
          <form className="form-grid" onSubmit={createQuestion}>
            {qError ? <p className="error span-2" role="alert">{qError}</p> : null}
            <label>Question type
              <select value={qFormat} aria-label="Question type" onChange={(event) => { setQFormat(event.target.value); setQError(""); }}>
                {QUESTION_FORMATS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            <label>Maximum score
              <input inputMode="decimal" aria-label="Maximum score" value={qMarks} onChange={(event) => setQMarks(event.target.value)} required />
            </label>
            <label className="span-2">Question
              <textarea aria-label="Question prompt" value={qStem} onChange={(event) => setQStem(event.target.value)} maxLength={5000} required />
            </label>
            {qFormat === "single_choice" ? (
              <fieldset className="span-2">
                <legend>Options (select the correct answer)</legend>
                {qChoices.map((text, index) => (
                  <div key={index} className="row-actions">
                    <input
                      type="radio"
                      name="correct-option"
                      aria-label={`Option ${CHOICE_IDS[index].toUpperCase()} is correct`}
                      checked={qKey === CHOICE_IDS[index]}
                      onChange={() => setQKey(CHOICE_IDS[index])}
                    />
                    <input
                      aria-label={`Option ${CHOICE_IDS[index].toUpperCase()}`}
                      value={text}
                      placeholder={`Option ${CHOICE_IDS[index].toUpperCase()}`}
                      onChange={(event) => setQChoices((rows) => rows.map((row, at) => (at === index ? event.target.value : row)))}
                    />
                    {qChoices.length > 2 && index === qChoices.length - 1 ? (
                      <button
                        type="button"
                        className="quiet"
                        onClick={() => {
                          setQChoices((rows) => rows.slice(0, -1));
                          if (qKey === CHOICE_IDS[index]) setQKey("");
                        }}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                ))}
                {qChoices.length < 6 ? (
                  <button type="button" className="quiet" onClick={() => setQChoices((rows) => [...rows, ""])}>Add option</button>
                ) : null}
              </fieldset>
            ) : null}
            {qFormat === "true_false" ? (
              <label>Correct answer
                <select value={qTrue} aria-label="Correct answer" onChange={(event) => setQTrue(event.target.value)}>
                  <option value="">Choose</option>
                  <option value="true">True</option>
                  <option value="false">False</option>
                </select>
              </label>
            ) : null}
            {qFormat === "short_text" ? <p className="meta span-2">Written answers are scored by hand after the sitting.</p> : null}
            <label className="span-2">Explanation (optional)
              <textarea aria-label="Explanation" value={qExplanation} onChange={(event) => setQExplanation(event.target.value)} />
            </label>
            <div className="row-actions span-2">
              <button type="submit">Add question</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
    </RecordPage>
  );
}

export function OnlineAttemptPage({ canGrade }: { canGrade: boolean }) {
  const { attemptId = "" } = useParams();
  const [attempt, setAttempt] = useState<AttemptView | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [error, setError] = useState("");
  const [submitKey] = useState(newIdempotencyKey);
  const listId = useId();

  const load = useCallback(async () => {
    if (!attemptId) return;
    setError("");
    try {
      const body = await api<AttemptView>(`/api/v1/online-attempts/${attemptId}`);
      setAttempt(body);
      setAnswers({ ...body.answers });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load attempt.");
      setAttempt(null);
    }
  }, [attemptId]);

  useEffect(() => {
    setAttempt(null);
    void load();
  }, [load]);

  const inProgress = attempt?.status === "in_progress";

  async function saveAnswers(submit: boolean) {
    if (!attempt) return;
    setError("");
    try {
      const body = await api<AttemptView>(`/api/v1/online-attempts/${attemptId}`, {
        method: "PATCH",
        body: JSON.stringify({
          answers,
          submit,
          idempotency_key: submit ? submitKey : undefined,
        }),
      });
      setAttempt(body);
      setAnswers({ ...body.answers });
      if (submit) notify("Attempt submitted.");
      else notify("Answers saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : submit ? "Could not submit." : "Could not save.");
    }
  }

  async function gradeWritten(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!attempt) return;
    const form = event.currentTarget;
    const items: { question_id: string; score: string }[] = [];
    for (const question of attempt.questions) {
      if (question.format !== "short_text" && question.format !== "long_text") continue;
      if (question.result?.state !== "pending") continue;
      const input = form.elements.namedItem(`score-${question.id}`) as HTMLInputElement | null;
      if (input?.value.trim()) {
        items.push({ question_id: question.id, score: input.value.trim() });
      }
    }
    if (!items.length) {
      setError("Enter scores for written answers that need grading.");
      return;
    }
    setError("");
    try {
      await api(`/api/v1/online-attempts/${attemptId}/grade`, {
        method: "POST",
        body: JSON.stringify({ items, release: true }),
      });
      notify("Grades saved and released.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not grade.");
    }
  }

  const pendingWritten = attempt?.questions.filter(
    (item) => (item.format === "short_text" || item.format === "long_text") && item.result?.state === "pending",
  ) || [];

  if (!attempt) {
    return (
      <section className="panel wide">
        {error ? <p className="error" role="alert">{error}</p> : <p>Loading attempt…</p>}
      </section>
    );
  }

  const attemptTone = attempt.status === "submitted" || attempt.status === "graded"
    ? "published"
    : attempt.status.includes("progress")
      ? "submitted"
      : "draft";
  return (
    <RecordPage
      eyebrow="Online attempt"
      title={attempt.status.replaceAll("_", " ")}
      status={{ label: attempt.status.replaceAll("_", " "), tone: attemptTone }}
      lead={<p className="meta">Student ID {attempt.student_id} · {attempt.questions.length} questions</p>}
      back={<Link className="quiet back-link" to="/online-assessments">← Online assessments</Link>}
    >
      {error ? <p className="error" role="alert">{error}</p> : null}
      {attempt.score ? (
        <p>Score {attempt.score.total} / {attempt.score.maximum}{attempt.score.outcome ? ` · ${attempt.score.outcome}` : ""}</p>
      ) : null}
      <form onSubmit={(event) => event.preventDefault()}>
        <ol id={listId}>
          {attempt.questions.map((question, index) => (
            <li key={question.id}>
              <p><strong>Q{index + 1}.</strong> {question.stem}</p>
              {question.format === "single_choice" && question.choices ? (
                <fieldset>
                  <legend className="sr-only">Answer</legend>
                  {question.choices.map((choice) => (
                    <label key={choice.id}>
                      <input
                        type="radio"
                        name={`q-${question.id}`}
                        value={choice.id}
                        checked={answers[question.id] === choice.id}
                        disabled={!inProgress}
                        onChange={() => setAnswers((current) => ({ ...current, [question.id]: choice.id }))}
                      />
                      {choice.text}
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {question.format === "true_false" ? (
                <label>
                  Answer
                  <select
                    value={answers[question.id] === true ? "true" : answers[question.id] === false ? "false" : ""}
                    disabled={!inProgress}
                    onChange={(event) => {
                      const value = event.target.value === "true" ? true : event.target.value === "false" ? false : "";
                      setAnswers((current) => ({ ...current, [question.id]: value }));
                    }}
                  >
                    <option value="">—</option>
                    <option value="true">True</option>
                    <option value="false">False</option>
                  </select>
                </label>
              ) : null}
              {(question.format === "short_text" || question.format === "long_text") ? (
                <label>
                  Answer
                  <textarea
                    value={typeof answers[question.id] === "string" ? answers[question.id] as string : ""}
                    disabled={!inProgress}
                    onChange={(event) => setAnswers((current) => ({ ...current, [question.id]: event.target.value }))}
                  />
                </label>
              ) : null}
              {attempt.released && question.key !== undefined ? (
                <p className="meta">Key: {typeof question.key === "boolean" ? (question.key ? "True" : "False") : String(question.key)}</p>
              ) : null}
              {question.result ? (
                <p className="meta">{question.result.score} / {question.result.maximum} · {question.result.state}</p>
              ) : null}
            </li>
          ))}
        </ol>
        {inProgress ? (
          <div className="row-actions">
            <button type="button" className="secondary" onClick={() => saveAnswers(false)}>Save</button>
            <button type="button" onClick={() => saveAnswers(true)}>Submit</button>
          </div>
        ) : null}
      </form>
      {canGrade && pendingWritten.length > 0 ? (
        <>
          <h2>Grade written answers</h2>
          <form className="form-grid" onSubmit={gradeWritten}>
            {pendingWritten.map((question) => (
              <label key={question.id}>
                {question.stem.slice(0, 80)}
                <input name={`score-${question.id}`} type="number" step="0.01" min="0" aria-label={`Score for ${question.id}`} />
              </label>
            ))}
            <button type="submit">Save and release grades</button>
          </form>
        </>
      ) : null}
    </RecordPage>
  );
}