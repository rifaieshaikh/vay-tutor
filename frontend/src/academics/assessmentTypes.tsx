import { FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { notify } from "../notify";
import { askConfirm, Choice, Icon, StudentDialog } from "../ui";

type TypeBody = {
  purpose?: string;
  formats?: string[];
  duration_minutes?: number;
  attempt_limit?: number;
  manual_grading?: boolean;
};

export type CourseAssessmentType = {
  id: string;
  course_id: string;
  type_key: string;
  label: string;
  version: number;
  source_template_id?: string;
  body: TypeBody;
  weight?: number;
  part_heading?: string;
  archived?: boolean;
};

const PURPOSE_OPTIONS = [
  { value: "final", label: "Exam / final" },
  { value: "mock", label: "Mock" },
  { value: "checkpoint", label: "Checkpoint" },
  { value: "practice", label: "Practice" },
];

function purposeLabel(purpose: string | undefined) {
  if (!purpose) return "Exam";
  return PURPOSE_OPTIONS.find((item) => item.value === purpose)?.label
    || purpose.charAt(0).toUpperCase() + purpose.slice(1);
}

export function CourseAssessmentTypesPanel({ courseId, canEdit }: { courseId: string; canEdit: boolean }) {
  const [items, setItems] = useState<CourseAssessmentType[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CourseAssessmentType | null>(null);
  const [label, setLabel] = useState("");
  const [purpose, setPurpose] = useState("final");
  const [weight, setWeight] = useState("1");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const body = await api<{ items: CourseAssessmentType[] }>(`/api/v1/courses/${courseId}/assessment-types`);
      setItems(body.items);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load exam types.");
      setItems([]);
    }
  }, [courseId]);

  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  function openAdd() {
    setEditing(null);
    setLabel("");
    setPurpose("final");
    setWeight(String((items || []).reduce((max, item) => Math.max(max, item.weight || 0), 0) + 1));
    setAdding(true);
  }

  function openEdit(item: CourseAssessmentType) {
    setAdding(false);
    setEditing(item);
    setLabel(item.label);
    setPurpose(item.body.purpose && PURPOSE_OPTIONS.some((option) => option.value === item.body.purpose) ? item.body.purpose : "final");
    setWeight(String(item.weight || 1));
  }

  async function addType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/courses/${courseId}/assessment-types`, {
        method: "POST",
        body: JSON.stringify({
          label: trimmed,
          purpose,
          weight: Number(weight) || undefined,
        }),
      });
      notify("Added exam type.");
      setAdding(false);
      setLabel("");
      setPurpose("final");
      setWeight("1");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add that exam type.");
    } finally {
      setBusy(false);
    }
  }

  async function saveType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const trimmed = label.trim();
    if (!trimmed) return;
    const nextWeight = Number(weight) || 1;
    const purposeChanged = purpose !== (editing.body.purpose || "final");
    const unchanged = trimmed === editing.label && nextWeight === (editing.weight || 1) && !purposeChanged;
    if (unchanged) {
      setEditing(null);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        label: trimmed,
        weight: nextWeight,
        expected_version: editing.version,
      };
      if (purposeChanged) {
        payload.body = { ...(editing.body || {}), purpose };
      }
      await api(`/api/v1/course-assessment-types/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      notify("Saved exam type.");
      setEditing(null);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  async function removeType(item: CourseAssessmentType) {
    const ok = await askConfirm({
      title: "Delete exam type?",
      message: `Delete “${item.label}”? Exams that already use it must be changed first.`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/course-assessment-types/${item.id}`, { method: "DELETE" });
      notify("Deleted exam type.");
      if (editing?.id === item.id) setEditing(null);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete.");
    } finally {
      setBusy(false);
    }
  }

  if (items === null) {
    return <p>Loading exam types…</p>;
  }

  const dirtyEdit = Boolean(
    editing
    && (
      label.trim() !== editing.label
      || Number(weight) !== (editing.weight || 1)
      || purpose !== (editing.body.purpose || "final")
    ),
  );

  return (
    <>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="title-row syllabus-toolbar">
        <p className="meta">Exam types for this course. Marksheets, imports, and online assessments all use this list.</p>
        {canEdit ? <button type="button" onClick={openAdd}>Add exam type</button> : null}
      </div>
      {items.length === 0 ? (
        <p>No exam types yet. {canEdit ? "Add types for this course before creating exams." : ""}</p>
      ) : (
        <div className="table-wrap">
          <table className="people-table">
            <caption className="sr-only">Exam types for this course</caption>
            <thead>
              <tr>
                <th>Exam type</th>
                <th>Purpose</th>
                <th>Order</th>
                <th>Details</th>
                {canEdit ? <th>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const details = [
                  item.body.duration_minutes ? `${item.body.duration_minutes} min` : "",
                  item.body.attempt_limit ? `${item.body.attempt_limit} attempt${item.body.attempt_limit === 1 ? "" : "s"}` : "",
                ].filter(Boolean).join(" · ");
                return (
                  <tr key={item.id} id={`type-${item.id}`}>
                    <td>
                      <div className="person-cell">
                        <strong>{item.label}</strong>
                        <span className="meta">{item.type_key}</span>
                      </div>
                    </td>
                    <td>{purposeLabel(item.body.purpose)}</td>
                    <td>{item.weight || "—"}</td>
                    <td>{details || "—"}</td>
                    {canEdit ? (
                      <td>
                        <span className="exam-type-card-actions">
                          <button
                            type="button"
                            className="register-bar-icon"
                            aria-label={`Edit ${item.label}`}
                            title="Edit"
                            disabled={busy}
                            onClick={() => openEdit(item)}
                          >
                            <Icon name="edit" />
                          </button>
                          <button
                            type="button"
                            className="register-bar-icon"
                            aria-label={`Delete ${item.label}`}
                            title="Delete"
                            disabled={busy}
                            onClick={() => void removeType(item)}
                          >
                            <Icon name="clear" />
                          </button>
                        </span>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {adding ? (
        <StudentDialog title="Add exam type" dirty={Boolean(label.trim())} onClose={() => setAdding(false)}>
          <form className="form-grid exam-type-dialog" onSubmit={addType}>
            <label className="span-2">Name
              <input value={label} aria-label="Name" onChange={(event) => setLabel(event.target.value)} maxLength={120} autoFocus required />
            </label>
            <label>Purpose
              <Choice aria-label="Purpose" value={purpose} options={PURPOSE_OPTIONS} onChange={setPurpose} />
            </label>
            <label>Display order
              <input type="number" min={1} max={99} value={weight} aria-label="Display order" onChange={(event) => setWeight(event.target.value)} />
            </label>
            <p className="meta span-2">Used for marksheets, imports, and online assessments on this course. Lower order appears first on progress cards.</p>
            <div className="dialog-actions span-2">
              <button type="button" className="text-button" onClick={() => setAdding(false)}>Cancel</button>
              <button type="submit" disabled={busy || !label.trim()}>{busy ? "Adding…" : "Add"}</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
      {editing ? (
        <StudentDialog title="Edit exam type" dirty={dirtyEdit} onClose={() => setEditing(null)}>
          <form className="form-grid exam-type-dialog" onSubmit={saveType}>
            <label className="span-2">Name
              <input value={label} aria-label="Name" onChange={(event) => setLabel(event.target.value)} maxLength={120} autoFocus required />
            </label>
            <label>Purpose
              <Choice aria-label="Purpose" value={purpose} options={PURPOSE_OPTIONS} onChange={setPurpose} />
            </label>
            <label>Display order
              <input type="number" min={1} max={99} value={weight} aria-label="Display order" onChange={(event) => setWeight(event.target.value)} />
            </label>
            <p className="meta span-2">Key stays {editing.type_key}. Lower order appears first on progress cards.</p>
            <div className="dialog-actions span-2">
              <button type="button" className="text-button" disabled={busy} onClick={() => void removeType(editing)}>Delete</button>
              <span className="dialog-actions-spacer" aria-hidden="true" />
              <button type="button" className="text-button" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" disabled={busy || !label.trim()}>{busy ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
    </>
  );
}
