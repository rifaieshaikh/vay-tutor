import { FormEvent, useCallback, useEffect, useId, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { notify } from "../notify";
import { useRecordLabel } from "../orientation";
import { SyllabusCoverageField, coverageSummary, useRootChildConfirm, usePublishedCoverage } from "../academics/syllabus";
import { StudentDialog } from "../ui";

type OnlineAssessment = {
  id: string;
  course_id: string;
  title: string;
  type_key: string;
  type_version?: number;
  syllabus_item_ids?: string[];
  published_version?: number;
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

type CatalogCourse = { id: string; name: string; archived?: boolean };
type Catalog = { courses: CatalogCourse[] };

const MCQ = {
  format: "single_choice",
  stem: "Sample question — edit after saving.",
  choices: [{ id: "a", text: "Option A" }, { id: "b", text: "Option B" }],
  key: "b",
  explanation: "",
};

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
    <section className="panel wide">
      <p className="eyebrow">Assessments</p>
      <h1>Online assessments</h1>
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
        <ul className="people">
          {items.map((item) => (
            <li key={item.id}>
              <Link to={`/online-assessments/${item.id}`}>{item.title}</Link>
              {" · "}{item.type_key}
              {" · "}{(item.published_version || 0) > 0 ? `Published v${item.published_version}` : "Draft"}
              {" · "}{paperSummary(item.papers)}
            </li>
          ))}
        </ul>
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
    </section>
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
  const [addingMcq, setAddingMcq] = useState(false);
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
      const bankBody = await api<{ items: QuestionRow[] }>(`/api/v1/courses/${body.course_id}/question-bank?format=single_choice`);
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

  async function createBankMcq(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    setError("");
    try {
      const created = await api<QuestionRow>(`/api/v1/courses/${detail.course_id}/question-bank`, {
        method: "POST",
        body: JSON.stringify(MCQ),
      });
      notify("Question added to the bank.");
      setBank((rows) => [...rows.filter((item) => item.question_id !== created.question_id), created]);
      setAddingMcq(false);
      await addMcqFromBank(created.question_id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create question.");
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

  return (
    <section className="panel wide">
      <p className="meta"><Link to={`/online-assessments?course_id=${detail.course_id}`}>Online assessments</Link></p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="title-row">
        <div>
          <p className="eyebrow">Online assessment</p>
          <h1>{detail.title}</h1>
          <p className="meta">{detail.type_key}{(detail.published_version || 0) > 0 ? ` · published v${detail.published_version}` : " · draft"}</p>
        </div>
        <div className="row-actions">
          {canPublish ? <button type="button" disabled={savedCoverage.length === 0 || coverageChanged} onClick={publish}>Publish</button> : null}
        </div>
      </div>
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
            <button type="button" onClick={() => setAddingMcq(true)}>Add sample MCQ</button>
          </div>
          {bank.length === 0 ? <p className="meta">No single-choice questions in the bank yet.</p> : (
            <ul className="people">
              {bank.map((item) => (
                <li key={item.id}>
                  {item.stem.slice(0, 120)}{item.stem.length > 120 ? "…" : ""}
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
            <label>Student id
              <input value={studentId} aria-label="Student id" onChange={(event) => setStudentId(event.target.value)} required />
            </label>
            <p className="meta">Uses version {lastVersionId} from the latest publish in this session.</p>
            <button type="submit">Start attempt</button>
          </form>
        </>
      ) : null}
      {addingMcq ? (
        <StudentDialog title="Add sample MCQ" onClose={() => setAddingMcq(false)}>
          <form className="form-grid" onSubmit={createBankMcq}>
            <p className="meta">Creates a placeholder single-choice question, then adds it to this assessment.</p>
            <button type="submit">Create and add</button>
          </form>
        </StudentDialog>
      ) : null}
    </section>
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
      notify("Grading saved.");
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

  return (
    <section className="panel wide">
      {error ? <p className="error" role="alert">{error}</p> : null}
      <p className="eyebrow">Online attempt</p>
      <h1>{attempt.status.replaceAll("_", " ")}</h1>
      <p className="meta">Student {attempt.student_id} · {attempt.questions.length} questions</p>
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
            <button type="submit">Save grades</button>
          </form>
        </>
      ) : null}
    </section>
  );
}