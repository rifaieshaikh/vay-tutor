import { FormEvent, useEffect, useState } from "react";
import { api } from "../api";
import { CurriculumKind, ExamType } from "../academics/kinds";
import { notify } from "../notify";
import { StudentDialog } from "../ui";

export function CurriculumKinds({ canEdit }: { canEdit: boolean }) {
  const [kinds, setKinds] = useState<CurriculumKind[]>([]);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CurriculumKind | null>(null);

  function load() {
    return api<{ items: CurriculumKind[] }>("/api/v1/curriculum-kinds")
      .then((body) => setKinds(body.items))
      .catch((reason: Error) => setError(reason.message));
  }

  useEffect(() => {
    void load();
  }, []);

  async function archive(kind: CurriculumKind, archived: boolean) {
    setError("");
    try {
      await api(`/api/v1/curriculum-kinds/${kind.key}`, { method: "PATCH", body: JSON.stringify({ archived }) });
      notify(archived ? `${kind.label} is hidden from new items.` : `${kind.label} can be used again.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update that item.");
    }
  }

  return (
    <>
      <div className="title-row">
        <div>
          <h2>Syllabus item types</h2>
          <p className="meta">Unit, chapter, part, paper, and any custom types divide a subject. Each type’s key drives which values appear when that type is chosen on import. Paper stays numbered. Archiving hides a type from new items and leaves existing ones in place.</p>
        </div>
        {canEdit ? <button type="button" onClick={() => setAdding(true)}>Add syllabus item type</button> : null}
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {kinds.length === 0 ? <p>Loading syllabus item types…</p> : (
        <div className="table-wrap">
          <table className="people-table">
            <caption className="sr-only">Syllabus item types</caption>
            <thead><tr><th>Name</th><th>Key</th><th>Status</th>{canEdit ? <th>Actions</th> : null}</tr></thead>
            <tbody>
              {kinds.map((kind) => (
                <tr key={kind.key}>
                  <td>{kind.label}</td>
                  <td><code>{kind.key}</code></td>
                  <td>{kind.archived ? "Archived" : "Active"}{kind.locked ? " · Numbered" : ""}</td>
                  {canEdit ? (
                    <td>
                      <button type="button" className="quiet" onClick={() => setEditing(kind)}>Rename</button>
                      {kind.locked ? null : (
                        <button type="button" className="quiet" onClick={() => void archive(kind, !kind.archived)}>{kind.archived ? "Restore" : "Archive"}</button>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding ? (
        <KindDialog
          title="Add syllabus item type"
          submitLabel="Add syllabus item type"
          nameLabel="Syllabus item type"
          onClose={() => setAdding(false)}
          onSubmit={async (label) => {
            await api("/api/v1/curriculum-kinds", { method: "POST", body: JSON.stringify({ label }) });
            notify(`Added ${label.trim()}.`);
            setAdding(false);
            await load();
          }}
        />
      ) : null}
      {editing ? (
        <KindDialog
          title="Rename syllabus item type"
          submitLabel="Save"
          nameLabel="Syllabus item type"
          initial={editing.label}
          onClose={() => setEditing(null)}
          onSubmit={async (label) => {
            await api(`/api/v1/curriculum-kinds/${editing.key}`, { method: "PATCH", body: JSON.stringify({ label }) });
            notify(`Saved ${label.trim()}.`);
            setEditing(null);
            await load();
          }}
        />
      ) : null}
    </>
  );
}

export function ExamTypes({ canEdit }: { canEdit: boolean }) {
  const [types, setTypes] = useState<ExamType[]>([]);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ExamType | null>(null);

  function load() {
    return api<{ items: ExamType[] }>("/api/v1/exam-types")
      .then((body) => setTypes(body.items))
      .catch((reason: Error) => setError(reason.message));
  }

  useEffect(() => {
    void load();
  }, []);

  async function archive(item: ExamType, archived: boolean) {
    setError("");
    try {
      await api(`/api/v1/exam-types/${item.key}`, { method: "PATCH", body: JSON.stringify({ archived }) });
      notify(archived ? `${item.label} is hidden from new exams.` : `${item.label} can be used again.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update that exam type.");
    }
  }

  return (
    <>
      <div className="title-row">
        <div>
          <h2>Exam types</h2>
          <p className="meta">An exam type names the sitting, such as a test series or a module exam. It does not divide the subject—syllabus item types do that. A lower display order is shown first on the progress card. The column on that exam type's tab uses the syllabus item type from its exams; the part heading is a fallback when that is not clear.</p>
        </div>
        {canEdit ? <button type="button" onClick={() => setAdding(true)}>Add exam type</button> : null}
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {types.length === 0 ? <p>Loading exam types…</p> : (
        <div className="table-wrap">
          <table className="people-table">
            <caption className="sr-only">Exam types</caption>
            <thead><tr><th>Name</th><th>Part heading</th><th>Display order</th><th>Status</th>{canEdit ? <th>Actions</th> : null}</tr></thead>
            <tbody>
              {[...types].sort((left, right) => (left.weight ?? 99) - (right.weight ?? 99) || left.label.localeCompare(right.label)).map((item) => (
                <tr key={item.key}>
                  <td>{item.label}</td>
                  <td>{item.part_heading || "Part"}</td>
                  <td>{item.weight ?? "—"}</td>
                  <td>{item.archived ? "Archived" : "Active"}</td>
                  {canEdit ? (
                    <td>
                      <button type="button" className="quiet" onClick={() => setEditing(item)}>Edit</button>
                      <button type="button" className="quiet" onClick={() => void archive(item, !item.archived)}>{item.archived ? "Restore" : "Archive"}</button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding ? (
        <ExamTypeDialog
          title="Add exam type"
          submitLabel="Add exam type"
          initialWeight={Math.max(0, ...types.map((item) => item.weight || 0)) + 1}
          onClose={() => setAdding(false)}
          onSubmit={async (label, weight, partHeading) => {
            await api("/api/v1/exam-types", { method: "POST", body: JSON.stringify({ label, weight, part_heading: partHeading }) });
            notify(`Added ${label.trim()}.`);
            setAdding(false);
            await load();
          }}
        />
      ) : null}
      {editing ? (
        <ExamTypeDialog
          title="Edit exam type"
          submitLabel="Save"
          initial={editing.label}
          initialWeight={editing.weight || 1}
          initialPartHeading={editing.part_heading || "Part"}
          onClose={() => setEditing(null)}
          onSubmit={async (label, weight, partHeading) => {
            await api(`/api/v1/exam-types/${editing.key}`, { method: "PATCH", body: JSON.stringify({ label, weight, part_heading: partHeading }) });
            notify(`Saved ${label.trim()}.`);
            setEditing(null);
            await load();
          }}
        />
      ) : null}
    </>
  );
}

function ExamTypeDialog({
  title,
  submitLabel,
  initial = "",
  initialWeight,
  initialPartHeading = "Part",
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  initial?: string;
  initialWeight: number;
  initialPartHeading?: string;
  onClose: () => void;
  onSubmit: (label: string, weight: number, partHeading: string) => Promise<void>;
}) {
  const [label, setLabel] = useState(initial);
  const [weight, setWeight] = useState(String(initialWeight));
  const [partHeading, setPartHeading] = useState(initialPartHeading);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const parsed = Number(weight);
  const dirty = label.trim() !== initial.trim() || parsed !== initialWeight || partHeading.trim() !== initialPartHeading.trim();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 99) {
      setError("Enter a display order from 1 to 99.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSubmit(label, parsed, partHeading.trim() || "Part");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title={title} onClose={onClose} dirty={dirty}>
      <form className="form-grid" onSubmit={save}>
        <label>Name
          <input value={label} aria-label="Exam type" onChange={(event) => { setLabel(event.target.value); setError(""); }} />
        </label>
        <label>Part heading
          <input aria-label="Part heading" value={partHeading} onChange={(event) => { setPartHeading(event.target.value); setError(""); }} />
        </label>
        <label>Display order
          <input inputMode="numeric" aria-label="Display order" value={weight} onChange={(event) => { setWeight(event.target.value); setError(""); }} />
        </label>
        <p className="meta span-2">A lower display order is shown first on the progress card. The part heading names that column on the progress card and during import.</p>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="text-button" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving}>{submitLabel}</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function KindDialog({
  title,
  submitLabel,
  nameLabel,
  initial = "",
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  nameLabel: string;
  initial?: string;
  onClose: () => void;
  onSubmit: (label: string) => Promise<void>;
}) {
  const [label, setLabel] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSubmit(label);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title={title} onClose={onClose} dirty={label.trim() !== initial.trim()}>
      <form onSubmit={save}>
        <label>Name
          <input value={label} aria-label={nameLabel} onChange={(event) => setLabel(event.target.value)} />
        </label>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !label.trim()}>{submitLabel}</button>
        </div>
      </form>
    </StudentDialog>
  );
}
