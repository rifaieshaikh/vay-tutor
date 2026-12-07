import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { notify } from "../notify";
import { isIsoDate } from "../format";
import { askConfirm, ImportImpactPanel, ImportStageNav } from "../ui";
import { WizardPage } from "../layouts/PageShells";

type Issue = { field: string; message: string };
type Header = { index: number; label: string };

type ImportRow = {
  id: string;
  source_row: number;
  included: boolean;
  name: string;
  roll_number: string;
  phone: string;
  school_name: string;
  stream: string;
  class_label: string;
  subject_marks: number | null;
  gk_marks: number | null;
  subject_correct?: number | null;
  gk_correct?: number | null;
  moderation?: number | null;
  subject_moderation_share?: number | null;
  gk_moderation_share?: number | null;
  moderated_subject?: number | null;
  moderated_gk?: number | null;
  subject_mark_per_question?: number | null;
  gk_mark_per_question?: number | null;
  total_marks: number | null;
  rank: number | null;
  sheet_id?: string;
  sheet_name?: string;
  issues: Issue[];
};

type Defaults = {
  school_name: string;
  exam_date: string;
  class_label: string;
  stream: string;
};

type SampleRow = { source_row: number; cells: string[]; included: boolean };

type SheetDraft = {
  id: string;
  name: string;
  included: boolean;
  headers: Header[];
  header_row?: number;
  column_mapping: Record<string, number>;
  suggested_mapping?: Record<string, number>;
  defaults: Defaults;
  setup_ready: boolean;
  raw_row_count: number;
  sample_rows: SampleRow[];
  row_count: number;
  included_count: number;
  invalid_count: number;
  rows: ImportRow[];
};

type ImportDraft = {
  id: string;
  exam_id: string;
  filename: string;
  state: string;
  sheets: SheetDraft[];
  mapping_ready: boolean;
  row_count: number;
  raw_row_count: number;
  included_count: number;
  invalid_count: number;
  rows: ImportRow[];
};

type Exam = {
  id: string;
  title: string;
  exam_date?: string;
  subject_max?: number;
  gk_max?: number;
  subject_mark_per_question?: number;
  gk_mark_per_question?: number;
};

type DraftRow = {
  included: boolean;
  name: string;
  roll_number: string;
  phone: string;
  stream: string;
  class_label: string;
  subject_marks: string;
  gk_marks: string;
  moderation: string;
};

function splitModeration(moderation: number, subjectPer: number, gkPer: number): [number, number] {
  const total = Math.max(0, Math.trunc(Number(moderation) || 0));
  const subjectWeight = Math.max(0, Math.trunc(subjectPer) || 0);
  const gkWeight = Math.max(0, Math.trunc(gkPer) || 0);
  const cycle = subjectWeight + gkWeight;
  if (total <= 0 || cycle <= 0) return [0, 0];

  const fullCycles = Math.trunc(total / cycle);
  let remainder = total % cycle;
  let subjectShare = fullCycles * subjectWeight;
  let gkShare = fullCycles * gkWeight;

  if (remainder === 0) return [subjectShare, gkShare];
  if (gkWeight && remainder === gkWeight) return [subjectShare, gkShare + gkWeight];
  if (subjectWeight && remainder === subjectWeight) return [subjectShare + subjectWeight, gkShare];

  if (subjectWeight && remainder >= subjectWeight) {
    const chunks = Math.trunc(remainder / subjectWeight);
    subjectShare += chunks * subjectWeight;
    remainder -= chunks * subjectWeight;
  }
  if (gkWeight && remainder >= gkWeight) {
    const chunks = Math.trunc(remainder / gkWeight);
    gkShare += chunks * gkWeight;
    remainder -= chunks * gkWeight;
  }
  if (remainder) subjectShare += remainder;
  return [subjectShare, gkShare];
}

function moderatedMarksForRow(
  row: ImportRow,
  local: DraftRow,
  exam: Exam | null,
): {
  subjectShare: number;
  gkShare: number;
  moderatedSubject: number | null;
  moderatedGk: number | null;
  total: number | null;
} {
  const subjectRaw = local.subject_marks.trim() === "" ? null : Number(local.subject_marks);
  const gkRaw = local.gk_marks.trim() === "" ? null : Number(local.gk_marks);
  const moderation = Number(local.moderation || 0);
  if (subjectRaw == null || Number.isNaN(subjectRaw) || gkRaw == null || Number.isNaN(gkRaw)) {
    return {
      subjectShare: row.subject_moderation_share ?? 0,
      gkShare: row.gk_moderation_share ?? 0,
      moderatedSubject: row.moderated_subject ?? null,
      moderatedGk: row.moderated_gk ?? null,
      total: row.total_marks,
    };
  }
  const subjectPer = row.subject_mark_per_question ?? exam?.subject_mark_per_question ?? 4;
  const gkPer = row.gk_mark_per_question ?? exam?.gk_mark_per_question ?? 2;
  const subjectMax = exam?.subject_max ?? 80;
  const gkMax = exam?.gk_max ?? 20;
  const [subjectShare, gkShare] = splitModeration(moderation, subjectPer, gkPer);
  const moderatedSubject = Math.min(subjectRaw + subjectShare, subjectMax);
  const moderatedGk = Math.min(gkRaw + gkShare, gkMax);
  return {
    subjectShare,
    gkShare,
    moderatedSubject,
    moderatedGk,
    total: moderatedSubject + moderatedGk,
  };
}

type SheetForm = {
  included: boolean;
  defaults: Defaults;
  mapping: Record<string, string>;
  newSchool: boolean;
};

const FIELD_OPTIONS: { key: string; label: string; required?: boolean; hint?: string }[] = [
  { key: "name", label: "Name", required: true },
  { key: "roll_number", label: "Roll number" },
  { key: "phone", label: "Mobile number" },
  { key: "class_label", label: "Class" },
  { key: "stream", label: "Stream" },
  { key: "subject_correct", label: "Subject correct answers" },
  { key: "subject_marks", label: "Subject marks", hint: "Or map Total/Mark below" },
  { key: "gk_correct", label: "GK correct answers" },
  { key: "gk_marks", label: "GK marks" },
  { key: "moderation", label: "Moderation", hint: "Split across subject/GK by marks per question" },
  { key: "total_marks", label: "Total / Mark", hint: "Final total, or sole marks column" },
];

function mappingReady(mapping: Record<string, string>) {
  return Boolean(mapping.name && (mapping.subject_marks || mapping.total_marks));
}

function validDate(value: string | undefined) {
  return isIsoDate(value) ? (value as string) : "";
}

function emptyDefaults(examDate = ""): Defaults {
  return { school_name: "", exam_date: validDate(examDate), class_label: "", stream: "" };
}

function sheetFormFromServer(sheet: SheetDraft, examDate = ""): SheetForm {
  const mapping: Record<string, string> = {};
  for (const field of FIELD_OPTIONS) {
    const index = sheet.column_mapping?.[field.key] ?? sheet.suggested_mapping?.[field.key];
    mapping[field.key] = index == null ? "" : String(index);
  }
  return {
    included: Boolean(sheet.included),
    defaults: {
      school_name: sheet.defaults?.school_name || "",
      exam_date: validDate(sheet.defaults?.exam_date) || validDate(examDate),
      class_label: sheet.defaults?.class_label || "",
      stream: sheet.defaults?.stream || "",
    },
    mapping,
    newSchool: false,
  };
}

function rowFromServer(row: ImportRow): DraftRow {
  return {
    included: Boolean(row.included),
    name: row.name || "",
    roll_number: row.roll_number || "",
    phone: row.phone || "",
    stream: row.stream || "",
    class_label: row.class_label || "",
    subject_marks: row.subject_marks == null ? "" : String(row.subject_marks),
    gk_marks: row.gk_marks == null ? "" : String(row.gk_marks),
    moderation: row.moderation == null ? "0" : String(row.moderation),
  };
}

function issueMap(row: ImportRow | undefined) {
  const map: Record<string, string> = {};
  for (const issue of row?.issues || []) {
    if (issue.field && !map[issue.field]) map[issue.field] = issue.message;
  }
  return map;
}

function mappedSampleValue(form: SheetForm, sample: SampleRow, field: string) {
  const index = form.mapping[field];
  if (index === "" || index == null) return "—";
  const cell = sample.cells[Number(index)];
  return cell || "—";
}

export function ScholarshipImportWizardPage() {
  const { examId = "", importId = "" } = useParams();
  const navigate = useNavigate();
  const [exam, setExam] = useState<Exam | null>(null);
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [rows, setRows] = useState<Record<string, DraftRow>>({});
  const [sheetForms, setSheetForms] = useState<Record<string, SheetForm>>({});
  const [activeSheetId, setActiveSheetId] = useState("");
  const [step, setStep] = useState(importId ? 1 : 0);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(true);
  const [result, setResult] = useState<{ created: number; updated: number } | null>(null);
  const [impact, setImpact] = useState<{ included: number; created: number; updated: number } | null>(null);
  const [schools, setSchools] = useState<string[]>([]);

  useEffect(() => {
    api<Exam>(`/api/v1/scholarship-exams/${examId}`)
      .then(setExam)
      .catch((reason: Error) => setError(reason.message));
    api<{ items: string[] }>(`/api/v1/scholarship-exams/${examId}/schools`)
      .then((body) => setSchools(body.items))
      .catch(() => undefined);
  }, [examId]);

  useEffect(() => {
    if (!importId) return;
    setPending(true);
    api<ImportDraft>(`/api/v1/scholarship-imports/${importId}`)
      .then((loaded) => {
        remember(loaded);
        if (loaded.state === "committed") setStep(3);
        else if (loaded.state === "needs_review" && loaded.mapping_ready) setStep(2);
        else setStep(1);
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setPending(false));
  }, [importId]);

  useEffect(() => {
    if (step !== 3 || !draft || result || draft.state === "committed") {
      return;
    }
    let cancelled = false;
    api<{ included: number; created: number; updated: number }>(`/api/v1/scholarship-imports/${draft.id}/impact`)
      .then((body) => {
        if (!cancelled) setImpact(body);
      })
      .catch(() => {
        if (!cancelled) setImpact(null);
      });
    return () => {
      cancelled = true;
    };
  }, [step, draft, result]);

  function remember(next: ImportDraft) {
    setDraft(next);
    const mappedRows: Record<string, DraftRow> = {};
    for (const row of next.rows || []) mappedRows[row.id] = rowFromServer(row);
    setRows(mappedRows);
    const forms: Record<string, SheetForm> = {};
    for (const sheet of next.sheets || []) {
      forms[sheet.id] = sheetFormFromServer(sheet, exam?.exam_date || "");
      if (sheet.defaults?.school_name && !schools.includes(sheet.defaults.school_name)) {
        forms[sheet.id].newSchool = true;
      }
    }
    setSheetForms(forms);
    setActiveSheetId((current) => {
      if (current && forms[current]) return current;
      return next.sheets?.[0]?.id || "";
    });
    setSaved(true);
    setError("");
  }

  const serverById = useMemo(() => {
    const map: Record<string, ImportRow> = {};
    for (const row of draft?.rows || []) map[row.id] = row;
    return map;
  }, [draft]);

  const dirtyRows = useMemo(() => {
    if (!draft) return false;
    for (const row of draft.rows) {
      const local = rows[row.id];
      if (!local) continue;
      const baseline = rowFromServer(row);
      if (
        local.included !== baseline.included ||
        local.name !== baseline.name ||
        local.roll_number !== baseline.roll_number ||
        local.phone !== baseline.phone ||
        local.stream !== baseline.stream ||
        local.class_label !== baseline.class_label ||
        local.subject_marks !== baseline.subject_marks ||
        local.gk_marks !== baseline.gk_marks ||
        local.moderation !== baseline.moderation
      ) {
        return true;
      }
    }
    return false;
  }, [draft, rows]);

  const showSheetColumn = (draft?.sheets?.length || 0) > 1;
  const showRollColumn = useMemo(
    () =>
      Boolean(
        draft?.rows.some((row) => String(rows[row.id]?.roll_number ?? row.roll_number ?? "").trim()),
      ),
    [draft, rows],
  );
  const showPhoneColumn = useMemo(
    () => Boolean(draft?.rows.some((row) => String(rows[row.id]?.phone ?? row.phone ?? "").trim())),
    [draft, rows],
  );
  const showIssuesColumn = useMemo(
    () => Boolean(draft && (draft.invalid_count > 0 || draft.rows.some((row) => (row.issues || []).length))),
    [draft],
  );

  const setupDirty = useMemo(() => {
    if (!draft) return false;
    for (const sheet of draft.sheets || []) {
      const form = sheetForms[sheet.id];
      if (!form) continue;
      if (form.included !== sheet.included) return true;
      const d = sheet.defaults || emptyDefaults();
      if (
        form.defaults.school_name !== (d.school_name || "") ||
        form.defaults.exam_date !== (d.exam_date || "") ||
        form.defaults.class_label !== (d.class_label || "") ||
        form.defaults.stream !== (d.stream || "")
      ) {
        return true;
      }
      for (const field of FIELD_OPTIONS) {
        const current = form.mapping[field.key] || "";
        const savedIndex = sheet.column_mapping?.[field.key];
        const saved = savedIndex == null ? "" : String(savedIndex);
        if (current !== saved) return true;
      }
    }
    return false;
  }, [draft, sheetForms]);

  const includedInvalid = useMemo(() => {
    if (!draft || dirtyRows) return 0;
    return (draft.rows || []).filter((row) => row.included && (row.issues || []).length).length;
  }, [draft, dirtyRows]);

  const includedCount = useMemo(() => Object.values(rows).filter((row) => row.included).length, [rows]);

  function updateRow(id: string, patch: Partial<DraftRow>) {
    setRows((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
    setSaved(false);
  }

  function updateSheetForm(sheetId: string, patch: Partial<SheetForm> | ((current: SheetForm) => SheetForm)) {
    setSheetForms((current) => {
      const prev = current[sheetId];
      if (!prev) return current;
      const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
      return { ...current, [sheetId]: next };
    });
  }

  async function onUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = form.elements.namedItem("file") as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) {
      setError("Choose an Excel file.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const created = await api<ImportDraft>(`/api/v1/scholarship-exams/${examId}/imports`, {
        method: "POST",
        body,
      });
      notify(
        `Uploaded ${created.sheets?.length || 1} sheet${(created.sheets?.length || 1) === 1 ? "" : "s"} · ${created.raw_row_count} rows.`,
      );
      navigate(`/scholarship/${examId}/imports/${created.id}`, { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Upload failed.");
    } finally {
      setPending(false);
    }
  }

  async function onSaveSetup() {
    if (!draft) return;
    const active = (draft.sheets || []).filter((sheet) => sheetForms[sheet.id]?.included !== false);
    if (!active.length) {
      setError("Include at least one sheet.");
      return;
    }
    for (const sheet of active) {
      const form = sheetForms[sheet.id];
      if (!form.defaults.school_name.trim()) {
        setActiveSheetId(sheet.id);
        setError(`Choose a school for “${sheet.name}”.`);
        return;
      }
      if (!mappingReady(form.mapping)) {
        setActiveSheetId(sheet.id);
        setError(`Map Name and Subject Marks or Total/Mark for “${sheet.name}”.`);
        return;
      }
    }
    setPending(true);
    setError("");
    try {
      const sheets = (draft.sheets || []).map((sheet) => {
        const form = sheetForms[sheet.id];
        const column_mapping: Record<string, number | null> = {};
        for (const field of FIELD_OPTIONS) {
          column_mapping[field.key] = form.mapping[field.key] === "" ? null : Number(form.mapping[field.key]);
        }
        return {
          id: sheet.id,
          included: form.included,
          defaults: form.defaults,
          column_mapping,
        };
      });
      const next = await api<ImportDraft>(`/api/v1/scholarship-imports/${draft.id}`, {
        method: "PATCH",
        body: JSON.stringify({ sheets }),
      });
      remember(next);
      for (const sheet of sheets) {
        const school = sheet.defaults.school_name.trim();
        if (school && !schools.includes(school)) {
          setSchools((current) => [...current, school].sort());
        }
      }
      notify("Sheet setup saved.");
      setStep(2);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save setup.");
    } finally {
      setPending(false);
    }
  }

  async function onSaveRows() {
    if (!draft) return;
    setPending(true);
    setError("");
    try {
      const payload = {
        rows: draft.rows.map((row) => {
          const local = rows[row.id];
          return {
            id: row.id,
            included: local.included,
            name: local.name,
            roll_number: local.roll_number,
            phone: local.phone,
            stream: local.stream,
            class_label: local.class_label,
            subject_marks: local.subject_marks,
            gk_marks: local.gk_marks,
            moderation: local.moderation,
          };
        }),
      };
      const next = await api<ImportDraft>(`/api/v1/scholarship-imports/${draft.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      remember(next);
      notify("Import draft saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save.");
    } finally {
      setPending(false);
    }
  }

  async function onDiscard() {
    if (!draft) return;
    const ok = await askConfirm({
      title: "Discard import?",
      message: "Discard this import draft? Your review changes will be lost.",
      confirmLabel: "Discard",
      destructive: true,
    });
    if (!ok) return;
    setPending(true);
    try {
      await api(`/api/v1/scholarship-imports/${draft.id}/discard`, { method: "POST" });
      notify("Import discarded.");
      navigate(`/scholarship/${examId}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not discard.");
      setPending(false);
    }
  }

  async function onCommit() {
    if (!draft) return;
    if (dirtyRows || !saved) {
      setError("Save your changes before creating the draft.");
      return;
    }
    if (includedInvalid) {
      setError(`Fix ${includedInvalid} included row${includedInvalid === 1 ? "" : "s"} before creating the draft.`);
      return;
    }
    if (!includedCount) {
      setError("Include at least one student row.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const outcome = await api<{ created: number; updated: number }>(
        `/api/v1/scholarship-imports/${draft.id}/commit`,
        { method: "POST" },
      );
      setResult(outcome);
      setStep(3);
      setDraft((current) => (current ? { ...current, state: "committed" } : current));
      notify(
        `Draft ready · ${outcome.created} added${outcome.updated ? `, ${outcome.updated} updated` : ""}.`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the draft.");
    } finally {
      setPending(false);
    }
  }

  const canCreate =
    Boolean(draft) &&
    draft?.state === "needs_review" &&
    !dirtyRows &&
    saved &&
    !includedInvalid &&
    includedCount > 0;

  const activeSheet = draft?.sheets?.find((sheet) => sheet.id === activeSheetId) || draft?.sheets?.[0];
  const activeForm = activeSheet ? sheetForms[activeSheet.id] : undefined;

  return (
    <WizardPage
      eyebrow="Scholarship"
      title="Import results"
      lead={(
        <p className="page-lead">
          {exam ? `${exam.title} · ` : ""}
          Configure each sheet, map columns, review rows, then create drafts.
        </p>
      )}
      actions={(
        <Link className="button secondary" to={`/scholarship/${examId}`}>
          Back to exam
        </Link>
      )}
    >
      <ImportStageNav
        step={step}
        canGoTo={(index) => index === 0 || Boolean(draft) || Boolean(importId)}
        onStep={(index) => {
          if (index === 0 && draft && draft.state !== "committed") {
            navigate(`/scholarship/${examId}/import`);
            return;
          }
          if (index === 1 && draft) setStep(1);
          if (index === 2 && draft?.mapping_ready) setStep(2);
          if (index === 3 && (draft?.state === "committed" || canCreate)) setStep(3);
        }}
      />

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      {step === 0 ? (
        <div className="import-start">
          <div className="import-file">
            <h2>Upload Excel</h2>
            <p className="page-lead">
              Multi-sheet workbooks are supported. For each sheet you will set school, date, mapping, and see sample
              rows.
            </p>
            <form className="form-grid import-file-form" onSubmit={onUpload}>
              <label className="span-2">
                Workbook
                <input
                  name="file"
                  type="file"
                  accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  aria-label="Workbook"
                  onChange={(event) => setFileName(event.target.files?.[0]?.name || "")}
                />
                {fileName ? <span className="meta">{fileName}</span> : <span className="meta">Excel workbook (.xlsx)</span>}
              </label>
              <div className="dialog-actions span-2">
                <a className="button secondary" href="/api/v1/scholarship-exams/import-template">
                  Sample sheet
                </a>
                <button type="submit" className="button" disabled={pending || !fileName}>
                  {pending ? "Uploading…" : "Continue"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {step === 1 && draft && activeSheet && activeForm ? (
        <div className="stack">
          <div className="page-title" style={{ marginTop: 0 }}>
            <div>
              <h2>Match columns by sheet</h2>
              <p className="page-lead">
                {draft.filename} · {draft.sheets.length} sheet{draft.sheets.length === 1 ? "" : "s"} ·{" "}
                {draft.raw_row_count} rows
              </p>
            </div>
            <div className="actions">
              <button type="button" className="button destructive" disabled={pending} onClick={onDiscard}>
                Discard
              </button>
              <button type="button" className="button" disabled={pending} onClick={onSaveSetup}>
                {pending ? "Saving…" : "Save & continue"}
              </button>
            </div>
          </div>

          <div className="actions" style={{ flexWrap: "wrap" }}>
            {draft.sheets.map((sheet) => {
              const form = sheetForms[sheet.id];
              const ready = form?.included && form.defaults.school_name && mappingReady(form.mapping);
              return (
                <button
                  key={sheet.id}
                  type="button"
                  className={sheet.id === activeSheet.id ? "button" : "button secondary"}
                  onClick={() => setActiveSheetId(sheet.id)}
                >
                  {sheet.name}
                  {!form?.included ? " (skip)" : ready ? " ✓" : ""}
                </button>
              );
            })}
          </div>

          <label>
            <input
              type="checkbox"
              checked={activeForm.included}
              onChange={(event) => updateSheetForm(activeSheet.id, { included: event.target.checked })}
            />{" "}
            Include sheet “{activeSheet.name}” ({activeSheet.raw_row_count} rows)
          </label>

          {activeForm.included ? (
            <>
              <div className="form-grid">
                <label>
                  School
                  {activeForm.newSchool || schools.length === 0 ? (
                    <input
                      value={activeForm.defaults.school_name}
                      onChange={(event) =>
                        updateSheetForm(activeSheet.id, (current) => ({
                          ...current,
                          defaults: { ...current.defaults, school_name: event.target.value },
                        }))
                      }
                      placeholder="School name"
                      required
                    />
                  ) : (
                    <select
                      value={activeForm.defaults.school_name}
                      onChange={(event) => {
                        if (event.target.value === "__new__") {
                          updateSheetForm(activeSheet.id, (current) => ({
                            ...current,
                            newSchool: true,
                            defaults: { ...current.defaults, school_name: "" },
                          }));
                          return;
                        }
                        updateSheetForm(activeSheet.id, (current) => ({
                          ...current,
                          defaults: { ...current.defaults, school_name: event.target.value },
                        }));
                      }}
                    >
                      <option value="">Choose a school</option>
                      {schools.map((school) => (
                        <option key={school} value={school}>
                          {school}
                        </option>
                      ))}
                      <option value="__new__">Add a new school…</option>
                    </select>
                  )}
                </label>
                <label>
                  Exam date
                  <input
                    type="date"
                    value={activeForm.defaults.exam_date}
                    onChange={(event) =>
                      updateSheetForm(activeSheet.id, (current) => ({
                        ...current,
                        defaults: { ...current.defaults, exam_date: event.target.value },
                      }))
                    }
                  />
                </label>
                <label>
                  Default class (optional)
                  <input
                    value={activeForm.defaults.class_label}
                    onChange={(event) =>
                      updateSheetForm(activeSheet.id, (current) => ({
                        ...current,
                        defaults: { ...current.defaults, class_label: event.target.value },
                      }))
                    }
                  />
                </label>
                <label>
                  Default stream (optional)
                  <select
                    value={activeForm.defaults.stream}
                    onChange={(event) =>
                      updateSheetForm(activeSheet.id, (current) => ({
                        ...current,
                        defaults: { ...current.defaults, stream: event.target.value },
                      }))
                    }
                  >
                    <option value="">None</option>
                    <option value="commerce">Commerce</option>
                    <option value="science">Science</option>
                  </select>
                </label>
              </div>

              <h3>Column mapping</h3>
              <p className="page-lead">
                Suggested from “{activeSheet.name}” headers
                {activeSheet.header_row ? ` (row ${activeSheet.header_row})` : ""}.
              </p>
              <div className="form-grid">
                {FIELD_OPTIONS.map((field) => (
                  <label key={field.key}>
                    {field.label}
                    {field.required ? " *" : ""}
                    <select
                      value={activeForm.mapping[field.key] || ""}
                      onChange={(event) =>
                        updateSheetForm(activeSheet.id, (current) => ({
                          ...current,
                          mapping: { ...current.mapping, [field.key]: event.target.value },
                        }))
                      }
                    >
                      <option value="">Not mapped</option>
                      {activeSheet.headers.map((header) => (
                        <option key={header.index} value={String(header.index)}>
                          {header.label}
                        </option>
                      ))}
                    </select>
                    {field.hint ? <span className="meta">{field.hint}</span> : null}
                  </label>
                ))}
              </div>

              <h3>Sample data</h3>
              <div className="table-wrap">
                <table className="people-table">
                  <caption className="sr-only">Sample rows for {activeSheet.name}</caption>
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Name</th>
                      <th>Subject</th>
                      <th>GK</th>
                      <th>Mod</th>
                      <th>Total</th>
                      <th>Include</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activeSheet.sample_rows || []).map((sample) => (
                      <tr key={sample.source_row}>
                        <td>{sample.source_row}</td>
                        <td>{mappedSampleValue(activeForm, sample, "name")}</td>
                        <td>{mappedSampleValue(activeForm, sample, "subject_marks")}</td>
                        <td>{mappedSampleValue(activeForm, sample, "gk_marks")}</td>
                        <td>{mappedSampleValue(activeForm, sample, "moderation")}</td>
                        <td>
                          {mappedSampleValue(activeForm, sample, "total_marks") !== "—"
                            ? mappedSampleValue(activeForm, sample, "total_marks")
                            : "—"}
                        </td>
                        <td>{sample.included ? "Yes" : "No"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="page-lead">This sheet will be skipped.</p>
          )}

          {setupDirty ? <p className="page-lead">Unsaved sheet setup changes.</p> : null}
        </div>
      ) : null}

      {step === 2 && draft ? (
        <div className="stack">
          <div className="page-title" style={{ marginTop: 0 }}>
            <div>
              <h2>{draft.filename}</h2>
              <p className="page-lead">
                {draft.included_count} included · {draft.invalid_count} with issues. Untick Include to ignore a row.
                {" "}Moderation is split into Adj Subj / Adj GK by marks per question
                ({exam?.subject_mark_per_question ?? 4}:{exam?.gk_mark_per_question ?? 2}).
                {dirtyRows ? " · unsaved changes" : saved ? " · saved" : ""}
              </p>
            </div>
            <div className="actions">
              <button type="button" className="button secondary" onClick={() => setStep(1)}>
                Back
              </button>
              <button type="button" className="button destructive" disabled={pending} onClick={onDiscard}>
                Discard
              </button>
              <button type="button" className="button secondary" disabled={pending || !dirtyRows} onClick={onSaveRows}>
                {pending && dirtyRows ? "Saving…" : "Save"}
              </button>
              <button type="button" className="button" disabled={pending || !canCreate} onClick={() => setStep(3)}>
                Create draft
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="people-table scholarship-import-review">
              <caption className="sr-only">Import review</caption>
              <thead>
                <tr>
                  <th className="col-check" scope="col">
                    <span className="sr-only">Include</span>
                  </th>
                  <th className="col-num">#</th>
                  {showSheetColumn ? <th>Sheet</th> : null}
                  <th>Name</th>
                  {showRollColumn ? <th>Roll</th> : null}
                  {showPhoneColumn ? <th>Mobile</th> : null}
                  <th className="col-class">Class</th>
                  <th className="col-stream">Stream</th>
                  <th className="col-mark" title="Imported subject marks">Subj</th>
                  <th className="col-mark" title="Imported GK marks">GK</th>
                  <th className="col-mark" title="Moderation from sheet">Mod</th>
                  <th className="col-mark" title="Moderation added to subject">+S</th>
                  <th className="col-mark" title="Moderation added to GK">+G</th>
                  <th className="col-mark" title="Subject after moderation split">Adj S</th>
                  <th className="col-mark" title="GK after moderation split">Adj G</th>
                  <th className="col-mark" title="Adjusted subject + GK">Total</th>
                  {showIssuesColumn ? <th>Issues</th> : null}
                </tr>
              </thead>
              <tbody>
                {draft.rows.map((row) => {
                  const local = rows[row.id] || rowFromServer(row);
                  const issues: Record<string, string> = dirtyRows ? {} : issueMap(serverById[row.id]);
                  const issueText = dirtyRows
                    ? ""
                    : (serverById[row.id]?.issues || []).map((item) => item.message).join("; ");
                  const scored = moderatedMarksForRow(row, local, exam);
                  return (
                    <tr key={row.id} className={local.included && issueText ? "has-issue" : undefined}>
                      <td className="col-check">
                        <input
                          type="checkbox"
                          aria-label={`Include ${local.name || `row ${row.source_row}`}`}
                          checked={local.included}
                          onChange={(event) => updateRow(row.id, { included: event.target.checked })}
                        />
                      </td>
                      <td className="col-num" title={`Excel row ${row.source_row}`}>
                        {local.included ? row.rank ?? "—" : "—"}
                      </td>
                      {showSheetColumn ? <td className="meta">{row.sheet_name || "—"}</td> : null}
                      <td className="col-name">
                        <input
                          value={local.name}
                          onChange={(event) => updateRow(row.id, { name: event.target.value })}
                          aria-invalid={Boolean(issues.name)}
                          aria-label={`Name row ${row.source_row}`}
                        />
                      </td>
                      {showRollColumn ? (
                        <td>
                          <input
                            value={local.roll_number}
                            onChange={(event) => updateRow(row.id, { roll_number: event.target.value })}
                            aria-label={`Roll row ${row.source_row}`}
                          />
                        </td>
                      ) : null}
                      {showPhoneColumn ? (
                        <td>
                          <input
                            value={local.phone}
                            onChange={(event) => updateRow(row.id, { phone: event.target.value })}
                            aria-invalid={Boolean(issues.phone)}
                            aria-label={`Mobile row ${row.source_row}`}
                          />
                        </td>
                      ) : null}
                      <td className="col-class">
                        <input
                          value={local.class_label}
                          onChange={(event) => updateRow(row.id, { class_label: event.target.value })}
                          aria-label={`Class row ${row.source_row}`}
                        />
                      </td>
                      <td className="col-stream">
                        <select
                          value={local.stream}
                          onChange={(event) => updateRow(row.id, { stream: event.target.value })}
                          aria-invalid={Boolean(issues.stream)}
                          aria-label={`Stream row ${row.source_row}`}
                          title={local.stream === "commerce" ? "Commerce" : local.stream === "science" ? "Science" : "Stream"}
                        >
                          <option value="">—</option>
                          <option value="commerce">Com</option>
                          <option value="science">Sci</option>
                        </select>
                      </td>
                      <td className="col-mark">
                        <input
                          inputMode="numeric"
                          value={local.subject_marks}
                          onChange={(event) => updateRow(row.id, { subject_marks: event.target.value })}
                          aria-invalid={Boolean(issues.subject_marks)}
                          aria-label={`Imported subject marks row ${row.source_row}`}
                        />
                      </td>
                      <td className="col-mark">
                        <input
                          inputMode="numeric"
                          value={local.gk_marks}
                          onChange={(event) => updateRow(row.id, { gk_marks: event.target.value })}
                          aria-invalid={Boolean(issues.gk_marks)}
                          aria-label={`Imported GK marks row ${row.source_row}`}
                        />
                      </td>
                      <td className="col-mark">
                        <input
                          inputMode="numeric"
                          value={local.moderation}
                          onChange={(event) => updateRow(row.id, { moderation: event.target.value })}
                          aria-invalid={Boolean(issues.moderation)}
                          aria-label={`Moderation row ${row.source_row}`}
                        />
                      </td>
                      <td className="col-mark col-split" title={`+${scored.subjectShare} to subject`}>
                        {scored.subjectShare ? `+${scored.subjectShare}` : "—"}
                      </td>
                      <td className="col-mark col-split" title={`+${scored.gkShare} to GK`}>
                        {scored.gkShare ? `+${scored.gkShare}` : "—"}
                      </td>
                      <td className="col-mark col-adjusted">{scored.moderatedSubject ?? "—"}</td>
                      <td className="col-mark col-adjusted">{scored.moderatedGk ?? "—"}</td>
                      <td className="col-mark col-total">{scored.total ?? "—"}</td>
                      {showIssuesColumn ? (
                        <td className="col-issues">{local.included && issueText ? issueText : ""}</td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {step === 2 && !draft && pending ? <p>Loading import draft…</p> : null}

      {step === 3 && draft ? (
        <div className="stack">
          <h2>Review before creating drafts</h2>
          {impact && !result ? (
            <ImportImpactPanel
              title="Scholarship import impact"
              people={{ created: impact.created, updated: impact.updated }}
            >
              <p className="page-lead">
                {impact.included} included row{impact.included === 1 ? "" : "s"} become draft exam entries on this scholarship.
                Existing matches are updated; new students are added.
              </p>
            </ImportImpactPanel>
          ) : null}
          {result ? (
            <>
              <p>
                Created {result.created} student{result.created === 1 ? "" : "s"}
                {result.updated ? `, updated ${result.updated}` : ""}. Publish them on the exam page before sending on
                WhatsApp.
              </p>
              <div className="actions">
                <Link className="button" to={`/scholarship/${examId}`}>
                  Open exam
                </Link>
              </div>
            </>
          ) : (
            <>
              <p className="page-lead">
                {includedCount} included student{includedCount === 1 ? "" : "s"} will be saved as drafts.
              </p>
              <div className="actions">
                <button type="button" className="button secondary" onClick={() => setStep(2)}>
                  Back to review
                </button>
                <button type="button" className="button" disabled={pending || !canCreate} onClick={onCommit}>
                  {pending ? "Creating…" : "Create draft"}
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </WizardPage>
  );
}
