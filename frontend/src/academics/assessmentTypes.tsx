import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { notify } from "../notify";
import { StudentDialog } from "../ui";

type TypeBody = {
  purpose?: string;
  formats?: string[];
  duration_minutes?: number;
  attempt_limit?: number;
  manual_grading?: boolean;
};

type CourseType = {
  id: string;
  course_id: string;
  type_key: string;
  label: string;
  version: number;
  source_template_id?: string;
  body: TypeBody;
};

type Template = {
  id: string;
  name: string;
  description: string;
  example_for?: string;
  body: TypeBody;
};

function purposeLabel(purpose: string | undefined) {
  if (!purpose) return "—";
  return purpose.charAt(0).toUpperCase() + purpose.slice(1);
}

export function CourseAssessmentTypesPanel({ courseId, canEdit }: { courseId: string; canEdit: boolean }) {
  const [enabled, setEnabled] = useState<CourseType[] | null>(null);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [error, setError] = useState("");
  const [enableOpen, setEnableOpen] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [editing, setEditing] = useState<CourseType | null>(null);
  const [label, setLabel] = useState("");

  const load = useCallback(async () => {
    try {
      const [typesBody, templatesBody] = await Promise.all([
        api<{ items: CourseType[] }>(`/api/v1/courses/${courseId}/assessment-types`),
        api<{ items: Template[] }>("/api/v1/assessment-type-templates"),
      ]);
      setEnabled(typesBody.items);
      setTemplates(templatesBody.items);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load assessment types.");
      setEnabled([]);
      setTemplates([]);
    }
  }, [courseId]);

  useEffect(() => {
    setEnabled(null);
    void load();
  }, [load]);

  const enabledKeys = useMemo(() => new Set((enabled || []).map((item) => item.type_key)), [enabled]);
  const available = useMemo(
    () => (templates || []).filter((item) => !enabledKeys.has(item.id)).sort((left, right) => left.name.localeCompare(right.name)),
    [templates, enabledKeys],
  );

  async function enableTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!templateId) return;
    setError("");
    try {
      await api(`/api/v1/courses/${courseId}/assessment-types`, {
        method: "POST",
        body: JSON.stringify({ template_id: templateId }),
      });
      notify("Assessment type enabled.");
      setEnableOpen(false);
      setTemplateId("");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not enable that type.");
    }
  }

  async function saveLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const trimmed = label.trim();
    if (!trimmed || trimmed === editing.label) {
      setEditing(null);
      return;
    }
    setError("");
    try {
      await api(`/api/v1/course-assessment-types/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({ label: trimmed, expected_version: editing.version }),
      });
      notify("Saved.");
      setEditing(null);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save.");
    }
  }

  if (enabled === null || templates === null) {
    return <p>Loading assessment types…</p>;
  }

  return (
    <>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="title-row">
        <h2>Assessment types</h2>
        {canEdit ? <button type="button" onClick={() => { setTemplateId(available[0]?.id || ""); setEnableOpen(true); }} disabled={!available.length}>Enable from library</button> : null}
      </div>
      <p className="meta">Enabled types define how online assessments on this course behave. They are copied from the library when enabled.</p>
      {enabled.length === 0 ? <p>No assessment types enabled yet. {canEdit ? "Enable one from the library to create online assessments." : ""}</p> : (
        <ul className="people">
          {enabled.map((item) => (
            <li key={item.id}>
              <strong>{item.label}</strong>
              {" · "}{purposeLabel(item.body.purpose)}
              {" · "}{item.type_key}
              {" · v"}{item.version}
              {item.body.duration_minutes ? ` · ${item.body.duration_minutes} min` : ""}
              {item.body.attempt_limit ? ` · ${item.body.attempt_limit} attempt${item.body.attempt_limit === 1 ? "" : "s"}` : ""}
              {canEdit ? (
                <>
                  {" "}
                  <button type="button" className="quiet" onClick={() => { setEditing(item); setLabel(item.label); }}>Rename</button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {enableOpen ? (
        <StudentDialog title="Enable assessment type" onClose={() => setEnableOpen(false)}>
          <form className="form-grid" onSubmit={enableTemplate}>
            <label>Template
              <select value={templateId} aria-label="Template" onChange={(event) => setTemplateId(event.target.value)} required>
                <option value="">Choose a template</option>
                {available.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
            {templateId ? (
              <p className="meta">{available.find((item) => item.id === templateId)?.description}</p>
            ) : null}
            <div className="row-actions">
              <button type="submit" disabled={!templateId}>Enable</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
      {editing ? (
        <StudentDialog title="Rename assessment type" onClose={() => setEditing(null)} dirty={label.trim() !== editing.label}>
          <form className="form-grid" onSubmit={saveLabel}>
            <label>Label
              <input value={label} aria-label="Label" onChange={(event) => setLabel(event.target.value)} maxLength={120} />
            </label>
            <div className="row-actions">
              <button type="submit">Save</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
    </>
  );
}