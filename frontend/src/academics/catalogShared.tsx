import { FormEvent, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Band } from "../bands";
import { notify } from "../notify";
import { Choice, requestDiscard, StudentDialog } from "../ui";

export type Unit = { id: string; name: string; kind: string };
export type Row = {
  id: string;
  name: string;
  archived: boolean;
  student_code?: string;
  branch_id?: string;
  course_id?: string;
  subject_id?: string;
  number?: number;
  kind?: string;
  notes?: string;
  started_on?: string;
  ended_on?: string;
  timings?: string;
  session_key?: string;
  closed?: boolean;
  units?: Unit[];
  revision?: number;
  bands?: Band[] | null;
};
export type Offering = { id: string; branch_id?: string; course_id?: string };
export type Catalog = { branches: Row[]; courses: Row[]; batches: Row[]; subjects: Row[]; papers: Row[]; students: Row[]; offerings: Offering[]; truncated?: boolean };

export const KIND = { branches: "branch", courses: "course", batches: "batch", subjects: "subject", students: "student", papers: "paper" } as const;
export type CatalogKind = "branches" | "courses" | "batches" | "subjects" | "papers";
export type CatalogChange = {
  name?: string;
  archived?: boolean;
  closed?: boolean;
  notes?: string;
  started_on?: string;
  ended_on?: string;
  timings?: string;
  branch_id?: string;
  course_id?: string;
  expected_revision?: number;
};

export function byName(rows: Row[]) {
  return [...rows].sort((left, right) => left.name.localeCompare(right.name));
}

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState("");

  async function load() {
    setCatalog(await api<Catalog>("/api/v1/catalog"));
  }

  useEffect(() => {
    load().catch((reason: Error) => setError(reason.message));
  }, []);

  async function correct(kind: CatalogKind, row: Row, body: CatalogChange) {
    setError("");
    await api(`/api/v1/catalog/${KIND[kind]}/${row.id}`, { method: "PATCH", body: JSON.stringify(body) });
    notify(body.name ? `Renamed ${row.name}. The previous name stays on the record.` : body.archived ? `Archived ${row.name}.` : body.archived === false ? `Restored ${row.name}.` : `Saved ${row.name}.`);
    await load();
  }

  return { catalog, error, correct, reload: load, setError };
}

export function CatalogEditor({
  kind,
  row,
  catalog,
  onClose,
  onSave,
}: {
  kind: CatalogKind;
  row: Row;
  catalog?: Catalog | null;
  onClose: () => void;
  onSave: (body: CatalogChange) => Promise<void>;
}) {
  const label = KIND[kind];
  const [name, setName] = useState(row.name);
  const [archived, setArchived] = useState(row.archived);
  const [notes, setNotes] = useState(row.notes || "");
  const [startedOn, setStartedOn] = useState(row.started_on || "");
  const [endedOn, setEndedOn] = useState(row.ended_on || "");
  const [timings, setTimings] = useState(row.timings || "");
  const [closed, setClosed] = useState(Boolean(row.closed));
  const [courseId, setCourseId] = useState(row.course_id || "");
  const [branchId, setBranchId] = useState(row.branch_id || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const schedule = kind === "batches";
  const withNotes = kind === "courses";
  const courses = catalog ? byName(catalog.courses.filter((item) => !item.archived || item.id === (row.course_id || ""))) : [];
  const branchesForCourse = catalog
    ? byName(
      catalog.branches.filter((branch) => {
        if (branch.archived && branch.id !== (row.branch_id || "")) return false;
        return catalog.offerings.some((item) => item.course_id === courseId && item.branch_id === branch.id);
      }),
    )
    : [];
  const dirty = name.trim() !== row.name || archived !== row.archived || (schedule && closed !== Boolean(row.closed)) || (withNotes && notes !== (row.notes || "")) || (schedule && (startedOn !== (row.started_on || "") || endedOn !== (row.ended_on || "") || timings !== (row.timings || "") || courseId !== (row.course_id || "") || branchId !== (row.branch_id || "")));
  const courseOptions = useMemo(
    () => courses.map((item) => ({ value: item.id, label: item.name })),
    [courses],
  );
  const branchOptions = useMemo(() => {
    if (!branchesForCourse.length) return [{ value: "", label: "Offer this course at a branch first" }];
    return branchesForCourse.map((item) => ({ value: item.id, label: item.name }));
  }, [branchesForCourse]);
  const statusOptions = useMemo(
    () => [
      { value: "active", label: "Active" },
      { value: "archived", label: "Archived" },
    ],
    [],
  );

  function chooseCourse(id: string) {
    setCourseId(id);
    const offered = catalog?.offerings.filter((item) => item.course_id === id).map((item) => item.branch_id) || [];
    if (!offered.includes(branchId)) setBranchId(offered.find(Boolean) || "");
  }

  async function requestClose() {
    if (!(await requestDiscard(dirty))) return;
    onClose();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a name.");
      return;
    }
    if (schedule && (!courseId || !branchId)) {
      setError("Choose a course and a branch.");
      return;
    }
    const body: CatalogChange = {};
    if (trimmed !== row.name) body.name = trimmed;
    if (archived !== row.archived) body.archived = archived;
    if (withNotes && notes !== (row.notes || "")) body.notes = notes;
    if (schedule && startedOn !== (row.started_on || "")) body.started_on = startedOn;
    if (schedule && endedOn !== (row.ended_on || "")) body.ended_on = endedOn;
    if (schedule && timings !== (row.timings || "")) body.timings = timings;
    if (schedule && closed !== Boolean(row.closed)) body.closed = closed;
    if (schedule && courseId !== (row.course_id || "")) body.course_id = courseId;
    if (schedule && branchId !== (row.branch_id || "")) body.branch_id = branchId;
    if (!Object.keys(body).length) {
      onClose();
      return;
    }
    body.expected_revision = row.revision || 0;
    setSaving(true);
    setError("");
    try {
      await onSave(body);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title={`Edit ${label}`} onClose={() => void requestClose()}>
      <form onSubmit={save}>
        <label>Name
          <input value={name} aria-label={`${label} name`} onChange={(event) => setName(event.target.value)} />
        </label>
        {schedule && catalog ? (
          <>
            <label>Course
              <Choice aria-label="Course" value={courseId} options={courseOptions} onChange={chooseCourse} />
            </label>
            <label>Branch
              <Choice aria-label="Branch" value={branchId} options={branchOptions} onChange={setBranchId} />
            </label>
            <p className="meta">Moving the batch updates enrollments and related records to the chosen branch and course. End teaching assignments before changing course.</p>
          </>
        ) : null}
        <label>Status
          <Choice
            aria-label="Status"
            compact
            value={archived ? "archived" : "active"}
            options={statusOptions}
            onChange={(next) => setArchived(next === "archived")}
          />
        </label>
        {archived !== row.archived ? (
          <p className="meta">
            {archived
              ? "Archiving keeps existing offerings, batches, enrollments, assignments, and results. New offerings, batches, subjects, and items stay out until this record is restored."
              : "Restoring allows new records under this one again. Children that were already archived stay archived."}
          </p>
        ) : null}
        {withNotes ? (
          <label>Notes
            <textarea value={notes} rows={3} aria-label="Notes" onChange={(event) => setNotes(event.target.value)} />
          </label>
        ) : null}
        {schedule ? (
          <>
            <label>
              <input type="checkbox" checked={closed} aria-label="Closed" onChange={(event) => setClosed(event.target.checked)} /> Closed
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
            <p className="meta">Archiving keeps the batch, its enrollments, assignments, and results. An end date, including a future date, closes new enrollments immediately. Intake stays on the batch name. There is no timetable check.</p>
            <label>Schedule
              <input value={timings} aria-label="Schedule" onChange={(event) => setTimings(event.target.value)} />
            </label>
          </>
        ) : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={() => void requestClose()}>Cancel</button>
          <button type="submit" disabled={saving || !name.trim() || (schedule && (!courseId || !branchId))}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}

export function Notes({ error }: { error: string }) {
  if (!error) return null;
  return <p className="error" role="alert">{error}</p>;
}
