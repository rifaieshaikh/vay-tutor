import { FormEvent, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { addCourseExamType, useCourseExamTypes, useExamTypes } from "../academics/kinds";
import { SyllabusCoverageField, useRootChildConfirm, usePublishedCoverage } from "../academics/syllabus";
import { StudentDialog } from "../ui";

export type BatchRow = {
  id: string;
  name: string;
  branch_id: string;
  branch_name: string;
  course_id: string;
  course_name: string;
  archived?: boolean;
  closed?: boolean;
};

type SubjectOption = { id: string; name: string };

export type ExamMetadataValues = {
  title: string;
  examDate: string;
  maximum: string;
  examKind: string;
  subjectId: string;
  syllabusItemIds: string[];
  batchId: string;
  branchId: string;
  courseId: string;
};

type LockedLabels = {
  branch?: string;
  course?: string;
  batch?: string;
  subject?: string;
};

type AddKind = "subject" | "examType";

const emptyValues: ExamMetadataValues = {
  title: "",
  examDate: "",
  maximum: "",
  examKind: "",
  subjectId: "",
  syllabusItemIds: [],
  batchId: "",
  branchId: "",
  courseId: "",
};

export function ExamMetadataCreateForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (marksheetId: string) => void;
}) {
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [values, setValues] = useState<ExamMetadataValues>(emptyValues);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [addKind, setAddKind] = useState<AddKind | null>(null);
  const [loadError, setLoadError] = useState("");
  const { types: courseExamTypes, reload: reloadExamTypes } = useCourseExamTypes(values.courseId);
  const coverage = usePublishedCoverage(values.courseId, values.subjectId);
  const { guard, dialog: coverageConfirm } = useRootChildConfirm(coverage.options);

  const activeTypes = courseExamTypes.filter((item) => !item.archived);
  const branches = useMemo(() => {
    const map = new Map<string, string>();
    for (const batch of batches) {
      if (batch.branch_id) map.set(batch.branch_id, batch.branch_name || batch.branch_id);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [batches]);
  const courses = useMemo(() => {
    const map = new Map<string, string>();
    for (const batch of batches) {
      if (values.branchId && batch.branch_id !== values.branchId) continue;
      if (batch.course_id) map.set(batch.course_id, batch.course_name || batch.course_id);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [batches, values.branchId]);
  const batchChoices = useMemo(
    () => batches.filter((batch) => (!values.branchId || batch.branch_id === values.branchId) && (!values.courseId || batch.course_id === values.courseId) && !batch.archived),
    [batches, values.branchId, values.courseId],
  );

  useEffect(() => {
    let cancelled = false;
    api<{ items: BatchRow[] }>("/api/v1/exams/batches")
      .then((body) => {
        if (!cancelled) setBatches(body.items || []);
      })
      .catch((reason: Error) => {
        if (!cancelled) setLoadError(reason.message || "Could not load batches.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!values.batchId) {
      setSubjects([]);
      return;
    }
    let cancelled = false;
    api<{ subjects: SubjectOption[] }>(`/api/v1/exams?batch_id=${values.batchId}`)
      .then((body) => {
        if (!cancelled) setSubjects(body.subjects || []);
      })
      .catch((reason: Error) => {
        if (!cancelled) setError(reason.message || "Could not load subjects.");
      });
    return () => {
      cancelled = true;
    };
  }, [values.batchId]);

  function patch(next: Partial<ExamMetadataValues>) {
    setValues((current) => ({ ...current, ...next }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    guard(values.syllabusItemIds, () => void save());
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const created = await api<{ marksheet_id: string }>("/api/v1/exams", {
        method: "POST",
        body: JSON.stringify({
          title: values.title,
          exam_date: values.examDate,
          maximum: Number(values.maximum),
          subject_id: values.subjectId,
          syllabus_item_ids: values.syllabusItemIds,
          exam_kind: values.examKind,
          batch_ids: [values.batchId],
        }),
      });
      onCreated(created.marksheet_id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the marksheet.");
      setSaving(false);
    }
  }

  async function addNamed(name: string) {
    if (!addKind) return;
    if (addKind === "examType") {
      if (!values.courseId) throw new Error("Choose a course before adding an exam type.");
      const created = await addCourseExamType(values.courseId, name);
      reloadExamTypes();
      patch({ examKind: created.key });
      return;
    }
    if (!values.courseId) throw new Error("Choose a course before adding a subject.");
    const created = await api<{ id: string }>(`/api/v1/courses/${values.courseId}/subjects`, { method: "POST", body: JSON.stringify({ name }) });
    setSubjects((current) => [...current, { id: created.id, name }]);
    patch({ subjectId: created.id, syllabusItemIds: [] });
  }

  const ready = Boolean(
    values.title.trim()
    && values.examDate
    && values.maximum
    && Number(values.maximum) > 0
    && values.examKind
    && values.subjectId
    && values.syllabusItemIds.length > 0
    && values.batchId,
  );

  return (
    <>
      <form className="form-grid" onSubmit={submit}>
        {loadError ? <p className="error span-2" role="alert">{loadError}</p> : null}
        <label>Branch
          <select aria-label="Branch" value={values.branchId} onChange={(event) => patch({ branchId: event.target.value, courseId: "", batchId: "", subjectId: "", syllabusItemIds: [] })}>
            <option value="">Choose</option>
            {branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>Course
          <select aria-label="Course" value={values.courseId} onChange={(event) => patch({ courseId: event.target.value, batchId: "", subjectId: "", syllabusItemIds: [], examKind: "" })}>
            <option value="">Choose</option>
            {courses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>Batch
          <select aria-label="Batch" value={values.batchId} onChange={(event) => {
            const batch = batches.find((item) => item.id === event.target.value);
            patch({
              batchId: event.target.value,
              branchId: batch?.branch_id || values.branchId,
              courseId: batch?.course_id || values.courseId,
              subjectId: "",
              syllabusItemIds: [],
            });
          }}>
            <option value="">Choose</option>
            {batchChoices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>Subject
          <span className="inline-field">
            <select aria-label="Subject" value={values.subjectId} disabled={!values.batchId} onChange={(event) => patch({ subjectId: event.target.value, syllabusItemIds: [] })}>
              <option value="">Choose</option>
              {subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <button type="button" className="quiet" disabled={!values.courseId} onClick={() => setAddKind("subject")}>Add</button>
          </span>
        </label>
        <label>Syllabus
          <SyllabusCoverageField
            courseId={values.courseId}
            subjectId={values.subjectId}
            coverage={coverage}
            values={values.syllabusItemIds}
            disabled={!values.subjectId}
            onChange={(syllabusItemIds) => patch({ syllabusItemIds })}
          />
        </label>
        <label>Exam Type
          <span className="inline-field">
            <select aria-label="Exam Type" value={values.examKind} onChange={(event) => patch({ examKind: event.target.value })}>
              <option value="">Choose</option>
              {activeTypes.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
            <button type="button" className="quiet" disabled={!values.courseId} onClick={() => setAddKind("examType")}>Add</button>
          </span>
        </label>
        {!values.courseId ? <p className="meta span-2">Choose a course to load its exam types.</p> : null}
        {values.courseId && !activeTypes.length ? <p className="meta span-2">No exam types on this course yet. Add one here or under Course → Assessment types.</p> : null}
        <label className="span-2">Exam Name
          <input aria-label="Exam Name" value={values.title} onChange={(event) => patch({ title: event.target.value })} autoFocus />
        </label>
        <label>Exam Date
          <input aria-label="Exam Date" type="date" value={values.examDate} onChange={(event) => patch({ examDate: event.target.value })} />
        </label>
        <label>Total Mark
          <input aria-label="Total Mark" inputMode="decimal" value={values.maximum} onChange={(event) => patch({ maximum: event.target.value })} />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="text-button" onClick={onClose}>Back</button>
          <button type="submit" disabled={saving || !ready}>{saving ? "Creating…" : "Create draft"}</button>
        </div>
      </form>
      {addKind ? (
        <NamedAddDialog
          kind={addKind}
          onClose={() => setAddKind(null)}
          onSave={async (name) => {
            await addNamed(name);
            setAddKind(null);
          }}
        />
      ) : null}
      {coverageConfirm}
    </>
  );
}

export function ExamMetadataEditForm({
  examId,
  marksheetId,
  courseId,
  subjectId,
  initial,
  locked,
  canEditMaximum,
  onClose,
  onSaved,
}: {
  examId?: string;
  marksheetId: string;
  courseId?: string;
  subjectId?: string;
  initial: Pick<ExamMetadataValues, "title" | "examDate" | "maximum" | "examKind"> & { syllabusItemIds?: string[] };
  locked: LockedLabels;
  canEditMaximum: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { types: courseExamTypes } = useCourseExamTypes(courseId || "");
  const instituteTypes = useExamTypes();
  const examTypes = courseId ? courseExamTypes : instituteTypes;
  const activeTypes = examTypes.filter((item) => !item.archived || item.key === initial.examKind);
  const coverage = usePublishedCoverage(examId && courseId ? courseId : "", subjectId);
  const { guard, dialog: coverageConfirm } = useRootChildConfirm(coverage.options);
  const [title, setTitle] = useState(initial.title);
  const [examDate, setExamDate] = useState(initial.examDate);
  const [maximum, setMaximum] = useState(initial.maximum);
  const [examKind, setExamKind] = useState(initial.examKind);
  const [syllabusItemIds, setSyllabusItemIds] = useState<string[]>(initial.syllabusItemIds || []);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const canEditSyllabus = Boolean(examId && courseId && subjectId);
  const syllabusChanged = (initial.syllabusItemIds || []).length !== syllabusItemIds.length
    || syllabusItemIds.some((id) => !(initial.syllabusItemIds || []).includes(id));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canEditSyllabus && syllabusChanged) {
      if (syllabusItemIds.length === 0) {
        setError("Choose at least one syllabus item.");
        return;
      }
      guard(syllabusItemIds, () => void save());
      return;
    }
    void save();
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      if (examId) {
        const body: Record<string, string | number | string[]> = {
          title,
          exam_date: examDate,
          exam_kind: examKind,
        };
        if (canEditMaximum) body.maximum = Number(maximum);
        if (canEditSyllabus && syllabusChanged) body.syllabus_item_ids = syllabusItemIds;
        await api(`/api/v1/exams/${examId}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await api(`/api/v1/marksheets/${marksheetId}`, {
          method: "PATCH",
          body: JSON.stringify({ title, exam_date: examDate || null }),
        });
      }
      await onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the exam details.");
      setSaving(false);
    }
  }

  return (
    <>
      <form className="form-grid" onSubmit={submit}>
        {locked.branch ? <p className="meta">Branch · {locked.branch}</p> : null}
        {locked.course ? <p className="meta">Course · {locked.course}</p> : null}
        {locked.batch ? <p className="meta">Batch · {locked.batch}</p> : null}
        {locked.subject ? <p className="meta">Subject · {locked.subject}</p> : null}
        <label className="span-2">Exam Name
          <input aria-label="Exam Name" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
        </label>
        <label>Exam Date
          <input aria-label="Exam Date" type="date" value={examDate} onChange={(event) => setExamDate(event.target.value)} required />
        </label>
        <label>Exam Type
          <select aria-label="Exam Type" value={examKind} onChange={(event) => setExamKind(event.target.value)} disabled={!examId}>
            <option value="">Choose</option>
            {activeTypes.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <label>Syllabus
          <SyllabusCoverageField
            courseId={courseId || ""}
            subjectId={subjectId}
            coverage={coverage}
            values={syllabusItemIds}
            disabled={!canEditSyllabus}
            onChange={setSyllabusItemIds}
          />
        </label>
        <label>Total Mark
          <input aria-label="Total Mark" inputMode="decimal" value={maximum} disabled={!canEditMaximum || !examId} onChange={(event) => setMaximum(event.target.value)} />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="text-button" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !title.trim() || !examDate || (Boolean(examId) && !examKind)}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
      {coverageConfirm}
    </>
  );
}

function NamedAddDialog({
  kind,
  onClose,
  onSave,
}: {
  kind: AddKind;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const copy = {
    subject: { title: "Add subject", label: "Subject name", submit: "Add subject" },
    examType: { title: "Add exam type", label: "Exam type name", submit: "Add exam type" },
  }[kind];

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSave(name.trim());
      setName("");
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add that.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title={copy.title} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <label className="span-2">{copy.label}
          <input value={name} onChange={(event) => setName(event.target.value)} autoFocus required />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !name.trim()}>{copy.submit}</button>
        </div>
      </form>
    </StudentDialog>
  );
}
