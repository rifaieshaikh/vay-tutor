import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import {
  WhatsappConnectDialog,
  WhatsappStatusBadge,
  useWhatsappSession,
} from "../integrations/whatsapp";
import { notify } from "../notify";
import { useRecordLabel } from "../orientation";
import { StudentDialog } from "../ui";

type Exam = {
  id: string;
  title: string;
  exam_date: string;
  notes: string;
  subject_max: number;
  gk_max: number;
  subject_moderation: number;
  gk_moderation: number;
  qualification_percent: number;
  entry_count: number;
  created_at?: string | null;
};

type Entry = {
  id: string;
  exam_id: string;
  name: string;
  roll_number: string;
  school_name: string;
  stream: string;
  class_label: string;
  subject_marks: number;
  gk_marks: number;
  moderated_subject?: number | null;
  moderated_gk?: number | null;
  total_marks: number;
  percentage?: number | null;
  qualified?: boolean | null;
  marks_mode?: string;
  rank?: number | null;
  phone: string;
  status?: string;
  send_status: string;
  last_sent_at?: string | null;
  last_error?: string;
  marksheet_file_id?: string | null;
};

type ImportSummary = {
  id: string;
  filename: string;
  state: string;
  row_count: number;
  included_count: number;
  invalid_count: number;
  created_at?: string | null;
};

function streamLabel(stream: string) {
  if (stream === "science") return "Science";
  if (stream === "commerce") return "Commerce";
  return stream || "—";
}

function sendStatusLabel(status: string) {
  if (status === "sent") return "Sent";
  if (status === "failed") return "Failed";
  return "Not sent";
}

function entryStatusLabel(status: string | undefined) {
  if (status === "published") return "Published";
  return "Draft";
}

function waMeLink(phone: string, caption: string) {
  const digits = phone.replace(/\D/g, "");
  const international = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${international}?text=${encodeURIComponent(caption)}`;
}

function scholarshipCaption(name: string, qualified: boolean, examTitle = "EXAM 2026-27") {
  const who = (name || "Student").trim() || "Student";
  if (qualified) {
    return (
      `Congratulations ${who}! You are eligible for the Talent Search Scholarship (${examTitle}). ` +
      "For more details, contact IAM TIRUR office: 9747 48 6666."
    );
  }
  return (
    `Keep going, ${who}! You haven't qualified for the Talent Search Scholarship (${examTitle}) this time. ` +
    "Keep learning, improve your preparation, and try again. For more details, contact IAM TIRUR office: 9747 48 6666."
  );
}

function resultLabel(qualified: boolean | null | undefined) {
  if (qualified === true) return "Qualified";
  if (qualified === false) return "Not qualified";
  return "—";
}

export function ScholarshipsPage({ canAdd }: { canAdd: boolean }) {
  const navigate = useNavigate();
  const [items, setItems] = useState<Exam[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [examDate, setExamDate] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const page = await api<{ items: Exam[] }>("/api/v1/scholarship-exams");
    setItems(page.items);
  }

  useEffect(() => {
    load().catch((reason: Error) => setError(reason.message));
  }, []);

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await api<Exam>("/api/v1/scholarship-exams", {
        method: "POST",
        body: JSON.stringify({ title, exam_date: examDate, notes }),
      });
      notify("Scholarship exam created.");
      setCreating(false);
      setTitle("");
      setExamDate("");
      setNotes("");
      navigate(`/scholarship/${created.id}`);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Could not create the exam.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel wide">
      <div className="page-title">
        <div>
          <p className="eyebrow">Assessments</p>
          <h1>Scholarship</h1>
          <p className="page-lead">
            Record talent-search scholarship exams from school visits, generate marksheets, and send them on WhatsApp.
          </p>
        </div>
        {canAdd ? (
          <div className="actions">
            <button type="button" className="button" onClick={() => setCreating(true)}>
              New exam
            </button>
          </div>
        ) : null}
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {items === null ? (
        <p>Loading scholarship exams…</p>
      ) : items.length === 0 ? (
        <p>No scholarship exams yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="people-table">
            <caption className="sr-only">Scholarship exams</caption>
            <thead>
              <tr>
                <th>Title</th>
                <th>Date</th>
                <th>Students</th>
              </tr>
            </thead>
            <tbody>
              {items.map((exam) => (
                <tr key={exam.id}>
                  <td>
                    <Link to={`/scholarship/${exam.id}`}>{exam.title}</Link>
                  </td>
                  <td>{exam.exam_date || "—"}</td>
                  <td>{exam.entry_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating ? (
        <StudentDialog title="New scholarship exam" dirty={Boolean(title || examDate || notes)} onClose={() => setCreating(false)}>
          <form className="form-grid" onSubmit={onCreate}>
            <label>
              Title
              <input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={120} />
            </label>
            <label>
              Exam date
              <input value={examDate} onChange={(event) => setExamDate(event.target.value)} placeholder="2026-04-12" />
            </label>
            <label className="full">
              Notes
              <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} />
            </label>
            <div className="actions">
              <button type="button" className="button ghost" onClick={() => setCreating(false)}>
                Cancel
              </button>
              <button type="submit" className="button" disabled={busy || !title.trim()}>
                Create
              </button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
    </section>
  );
}

export function ScholarshipExamPage({
  canUpload,
  canSend,
}: {
  canUpload: boolean;
  canSend: boolean;
}) {
  const { examId = "" } = useParams();
  const navigate = useNavigate();
  const [exam, setExam] = useState<Exam | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [imports, setImports] = useState<ImportSummary[]>([]);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ entry: Entry; url: string } | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    roll_number: "",
    phone: "",
    school_name: "",
    stream: "",
    class_label: "",
    subject_marks: "",
    gk_marks: "",
  });
  const [editBusy, setEditBusy] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    subject_max: "80",
    gk_max: "20",
    subject_moderation: "0",
    gk_moderation: "0",
    qualification_percent: "60",
  });
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState("");
  const pendingSend = useRef<{ entryId: string; phone: string } | null>(null);
  const previewUrl = useRef<string | null>(null);
  const whatsapp = useWhatsappSession({ enabled: canSend });

  useRecordLabel(exam?.title || "");

  async function load() {
    const [nextExam, nextEntries, nextImports] = await Promise.all([
      api<Exam>(`/api/v1/scholarship-exams/${examId}`),
      api<{ items: Entry[] }>(`/api/v1/scholarship-exams/${examId}/entries`),
      api<{ items: ImportSummary[] }>(`/api/v1/scholarship-exams/${examId}/imports`).catch(() => ({ items: [] as ImportSummary[] })),
    ]);
    setExam(nextExam);
    setEntries(nextEntries.items);
    setImports(nextImports.items.filter((item) => item.state === "needs_review" || item.state === "needs_setup"));
    setPhones((current) => {
      const next = { ...current };
      for (const entry of nextEntries.items) {
        if (next[entry.id] === undefined) next[entry.id] = entry.phone || "";
      }
      return next;
    });
  }

  useEffect(() => {
    load().catch((reason: Error) => setError(reason.message));
    return () => {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, [examId]);

  function onWhatsappConnected() {
    whatsapp.handleConnected();
    const pending = pendingSend.current;
    pendingSend.current = null;
    if (pending) {
      performSend(pending.entryId, pending.phone).catch((reason) => {
        notify(reason instanceof Error ? reason.message : "WhatsApp connected, but the send failed.");
      });
    }
  }

  function openEdit(entry: Entry) {
    setEditing(entry);
    setEditForm({
      name: entry.name,
      roll_number: entry.roll_number || "",
      phone: phones[entry.id] || entry.phone || "",
      school_name: entry.school_name,
      stream: entry.stream || "",
      class_label: entry.class_label,
      subject_marks: String(entry.subject_marks ?? ""),
      gk_marks: String(entry.gk_marks ?? ""),
    });
  }

  function openSettings() {
    if (!exam) return;
    setSettingsForm({
      subject_max: String(exam.subject_max ?? 80),
      gk_max: String(exam.gk_max ?? 20),
      subject_moderation: String(exam.subject_moderation ?? 0),
      gk_moderation: String(exam.gk_moderation ?? 0),
      qualification_percent: String(exam.qualification_percent ?? 60),
    });
    setSettingsOpen(true);
  }

  async function onSaveSettings(event: FormEvent) {
    event.preventDefault();
    setSettingsBusy(true);
    try {
      const updated = await api<Exam>(`/api/v1/scholarship-exams/${examId}`, {
        method: "PATCH",
        body: JSON.stringify({
          subject_max: Number(settingsForm.subject_max),
          gk_max: Number(settingsForm.gk_max),
          subject_moderation: Number(settingsForm.subject_moderation),
          gk_moderation: Number(settingsForm.gk_moderation),
          qualification_percent: Number(settingsForm.qualification_percent),
        }),
      });
      setExam(updated);
      setSettingsOpen(false);
      notify("Exam settings saved. Results recomputed.");
      await load();
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Could not save settings.");
    } finally {
      setSettingsBusy(false);
    }
  }

  async function onSaveEntry(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setEditBusy(true);
    try {
      const updated = await api<Entry>(`/api/v1/scholarship-entries/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editForm.name,
          roll_number: editForm.roll_number,
          phone: editForm.phone,
          school_name: editForm.school_name,
          stream: editForm.stream,
          class_label: editForm.class_label,
          subject_marks: Number(editForm.subject_marks),
          gk_marks: Number(editForm.gk_marks),
        }),
      });
      setEditing(null);
      notify("Student updated.");
      await load();
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Could not save.");
    } finally {
      setEditBusy(false);
    }
  }

  async function onDiscardImport(item: ImportSummary) {
    if (!window.confirm(`Discard import “${item.filename}”?`)) return;
    try {
      await api(`/api/v1/scholarship-imports/${item.id}/discard`, { method: "POST" });
      notify("Import discarded.");
      await load();
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Could not discard.");
    }
  }

  async function onPublishDrafts() {
    const draftIds = (entries || []).filter((item) => (item.status || "draft") === "draft").map((item) => item.id);
    if (!draftIds.length) {
      notify("No draft results to publish.");
      return;
    }
    if (!window.confirm(`Publish ${draftIds.length} draft result${draftIds.length === 1 ? "" : "s"}?`)) return;
    setPublishBusy(true);
    try {
      const result = await api<{ published: number; items: Entry[] }>(`/api/v1/scholarship-exams/${examId}/publish`, {
        method: "POST",
        body: JSON.stringify({ entry_ids: draftIds }),
      });
      setEntries(result.items);
      notify(`Published ${result.published} result${result.published === 1 ? "" : "s"}.`);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Could not publish.");
    } finally {
      setPublishBusy(false);
    }
  }

  async function openPreview(entry: Entry) {
    try {
      const response = await fetch(`/api/v1/scholarship-entries/${entry.id}/marksheet`, {
        credentials: "include",
        headers: { "X-Client-Version": "1.0.0" },
      });
      if (!response.ok) throw new Error("Could not generate the marksheet.");
      const blob = await response.blob();
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      const url = URL.createObjectURL(blob);
      previewUrl.current = url;
      setPreview({ entry, url });
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Preview failed.");
    }
  }

  async function performSend(entryId: string, phone: string) {
    setSendingId(entryId);
    try {
      const result = await api<{ entry: Entry; caption: string }>(`/api/v1/scholarship-entries/${entryId}/send`, {
        method: "POST",
        body: JSON.stringify({ phone }),
      });
      setEntries((current) => (current || []).map((item) => (item.id === entryId ? result.entry : item)));
      setPhones((current) => ({ ...current, [entryId]: result.entry.phone }));
      notify("Marksheet sent on WhatsApp.");
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "whatsapp.not_connected") {
        pendingSend.current = { entryId, phone };
        whatsapp.openConnectDialog();
        return;
      }
      notify(reason instanceof Error ? reason.message : "Send failed.");
      await load().catch(() => undefined);
    } finally {
      setSendingId("");
    }
  }

  async function onSend(entry: Entry) {
    if ((entry.status || "draft") !== "published") {
      notify("Publish this result before sending on WhatsApp.");
      return;
    }
    const phone = (phones[entry.id] || "").trim();
    if (!phone) {
      notify("Enter a phone number first.");
      return;
    }
    try {
      const connected = await whatsapp.refresh();
      if (!connected) {
        pendingSend.current = { entryId: entry.id, phone };
        whatsapp.openConnectDialog();
        return;
      }
      await performSend(entry.id, phone);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "whatsapp.unavailable") {
        const caption = scholarshipCaption(entry.name, entry.qualified !== false, exam?.title || "EXAM 2026-27");
        notify("WhatsApp service is offline. Download the marksheet and open the chat link.");
        window.open(waMeLink(phone, caption), "_blank", "noopener,noreferrer");
        return;
      }
      notify(reason instanceof Error ? reason.message : "Send failed.");
    }
  }

  if (error) {
    return (
      <section className="panel">
        <p className="error" role="alert">
          {error}
        </p>
      </section>
    );
  }
  if (!exam || entries === null) {
    return (
      <section className="panel">
        <p>Loading scholarship exam…</p>
      </section>
    );
  }

  return (
    <section className="panel wide">
      <div className="page-title">
        <div>
          <p className="eyebrow">Scholarship</p>
          <h1>{exam.title}</h1>
          <p className="page-lead">
            {exam.exam_date ? `Exam date ${exam.exam_date}. ` : ""}
            Qualify at {exam.qualification_percent}%
            {(exam.subject_moderation || exam.gk_moderation)
              ? ` · moderation +${exam.subject_moderation}/${exam.gk_moderation}`
              : ""}
            . {exam.notes || "Import results, preview marksheets, and send one student at a time on WhatsApp."}
          </p>
        </div>
        <div className="actions">
          {canUpload ? (
            <button type="button" className="button ghost" onClick={openSettings}>
              Settings
            </button>
          ) : null}
          <a className="button ghost" href="/api/v1/scholarship-exams/import-template">
            Sample sheet
          </a>
          {canSend ? (
            <WhatsappStatusBadge
              compact
              connected={whatsapp.connected}
              unavailable={whatsapp.unavailable}
              busy={whatsapp.busy}
              error={whatsapp.error}
              onConnect={() => {
                pendingSend.current = null;
                whatsapp.connect();
              }}
            />
          ) : null}
          {canUpload && (entries || []).some((item) => (item.status || "draft") === "draft") ? (
            <button type="button" className="button secondary" disabled={publishBusy} onClick={onPublishDrafts}>
              {publishBusy ? "Publishing…" : "Publish drafts"}
            </button>
          ) : null}
          {canUpload ? (
            <button type="button" className="button" onClick={() => navigate(`/scholarship/${examId}/import`)}>
              Import
            </button>
          ) : null}
        </div>
      </div>

      {canUpload && imports.length ? (
        <div className="stack" style={{ marginBottom: "1.25rem" }}>
          <h2>Open imports</h2>
          <div className="table-wrap">
            <table className="people-table">
              <caption className="sr-only">Open import drafts</caption>
              <thead>
                <tr>
                  <th>File</th>
                  <th>Rows</th>
                  <th>Issues</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {imports.map((item) => (
                  <tr key={item.id}>
                    <td>{item.filename}</td>
                    <td>
                      {item.included_count}/{item.row_count}
                    </td>
                    <td>{item.invalid_count || "—"}</td>
                    <td>
                      <div className="actions">
                        <Link className="button ghost" to={`/scholarship/${examId}/imports/${item.id}`}>
                          Continue
                        </Link>
                        <button type="button" className="button ghost" onClick={() => onDiscardImport(item)}>
                          Discard
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {entries.length === 0 ? (
        <p>No students imported yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="people-table">
            <caption className="sr-only">Scholarship results</caption>
            <thead>
              <tr>
                <th>Rank</th>
                <th>Name</th>
                <th>Roll</th>
                <th>School</th>
                <th>Stream</th>
                <th>Class</th>
                <th>Subject</th>
                <th>GK</th>
                <th>Total</th>
                <th>%</th>
                <th>Result</th>
                <th>Phone</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td>{entry.rank ?? "—"}</td>
                  <td>{entry.name}</td>
                  <td>{entry.roll_number || "—"}</td>
                  <td>{entry.school_name}</td>
                  <td>{streamLabel(entry.stream)}</td>
                  <td>{entry.class_label || "—"}</td>
                  <td>{entry.moderated_subject ?? entry.subject_marks}</td>
                  <td>{entry.moderated_gk ?? entry.gk_marks}</td>
                  <td>{entry.total_marks}</td>
                  <td>{entry.percentage != null ? `${entry.percentage}%` : "—"}</td>
                  <td>{resultLabel(entry.qualified)}</td>
                  <td>
                    <input
                      aria-label={`Phone for ${entry.name}`}
                      value={phones[entry.id] || ""}
                      onChange={(event) => setPhones((current) => ({ ...current, [entry.id]: event.target.value }))}
                      placeholder="Phone"
                      style={{ minWidth: "9rem" }}
                    />
                  </td>
                  <td>
                    {entryStatusLabel(entry.status)}
                    {" · "}
                    {sendStatusLabel(entry.send_status)}
                    {entry.send_status === "failed" && entry.last_error ? (
                      <span> — {entry.last_error}</span>
                    ) : null}
                  </td>
                  <td>
                    <div className="actions">
                      {canUpload ? (
                        <button type="button" className="button ghost" onClick={() => openEdit(entry)}>
                          Edit
                        </button>
                      ) : null}
                      <button type="button" className="button ghost" onClick={() => openPreview(entry)}>
                        Preview
                      </button>
                      {canSend ? (
                        <button
                          type="button"
                          className="button"
                          disabled={sendingId === entry.id || (entry.status || "draft") !== "published"}
                          title={(entry.status || "draft") !== "published" ? "Publish before sending" : undefined}
                          onClick={() => onSend(entry)}
                        >
                          {sendingId === entry.id ? "Sending…" : entry.send_status === "sent" ? "Resend" : "Send"}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing ? (
        <StudentDialog title={`Edit · ${editing.name}`} dirty onClose={() => setEditing(null)}>
          <form className="form-grid" onSubmit={onSaveEntry}>
            <label>
              Name
              <input
                value={editForm.name}
                onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))}
                required
                maxLength={120}
              />
            </label>
            <label>
              Roll number
              <input
                value={editForm.roll_number}
                onChange={(event) => setEditForm((current) => ({ ...current, roll_number: event.target.value }))}
                maxLength={60}
              />
            </label>
            <label>
              Mobile number
              <input
                value={editForm.phone}
                onChange={(event) => setEditForm((current) => ({ ...current, phone: event.target.value }))}
                inputMode="tel"
                maxLength={30}
                placeholder="10-digit mobile"
              />
            </label>
            <label className="full">
              School
              <input
                value={editForm.school_name}
                onChange={(event) => setEditForm((current) => ({ ...current, school_name: event.target.value }))}
                required
                maxLength={160}
              />
            </label>
            <label>
              Stream
              <select
                value={editForm.stream}
                onChange={(event) => setEditForm((current) => ({ ...current, stream: event.target.value }))}
              >
                <option value="">—</option>
                <option value="commerce">Commerce</option>
                <option value="science">Science</option>
              </select>
            </label>
            <label>
              Class
              <input
                value={editForm.class_label}
                onChange={(event) => setEditForm((current) => ({ ...current, class_label: event.target.value }))}
                maxLength={40}
              />
            </label>
            <label>
              {exam.subject_moderation ? "Subject marks (raw)" : "Subject marks"}
              <input
                value={editForm.subject_marks}
                onChange={(event) => setEditForm((current) => ({ ...current, subject_marks: event.target.value }))}
                required
              />
            </label>
            <label>
              {exam.gk_moderation ? "GK marks (raw)" : "GK marks"}
              <input
                value={editForm.gk_marks}
                onChange={(event) => setEditForm((current) => ({ ...current, gk_marks: event.target.value }))}
                required
              />
            </label>
            <div className="actions">
              <button type="button" className="button ghost" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button type="submit" className="button" disabled={editBusy}>
                {editBusy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </StudentDialog>
      ) : null}

      {settingsOpen ? (
        <StudentDialog title="Exam settings" dirty onClose={() => setSettingsOpen(false)}>
          <form className="form-grid" onSubmit={onSaveSettings}>
            <p className="meta full">
              Table and marksheets show moderated marks. Qualification uses moderated total ÷ (subject max + GK max).
            </p>
            <label>
              Subject max
              <input
                type="number"
                min={1}
                value={settingsForm.subject_max}
                onChange={(event) => setSettingsForm((current) => ({ ...current, subject_max: event.target.value }))}
                required
              />
            </label>
            <label>
              GK max
              <input
                type="number"
                min={1}
                value={settingsForm.gk_max}
                onChange={(event) => setSettingsForm((current) => ({ ...current, gk_max: event.target.value }))}
                required
              />
            </label>
            <label>
              Subject moderation
              <input
                type="number"
                min={0}
                value={settingsForm.subject_moderation}
                onChange={(event) =>
                  setSettingsForm((current) => ({ ...current, subject_moderation: event.target.value }))
                }
                required
              />
            </label>
            <label>
              GK moderation
              <input
                type="number"
                min={0}
                value={settingsForm.gk_moderation}
                onChange={(event) => setSettingsForm((current) => ({ ...current, gk_moderation: event.target.value }))}
                required
              />
            </label>
            <label>
              Qualification %
              <input
                type="number"
                min={0}
                max={100}
                value={settingsForm.qualification_percent}
                onChange={(event) =>
                  setSettingsForm((current) => ({ ...current, qualification_percent: event.target.value }))
                }
                required
              />
            </label>
            <div className="actions">
              <button type="button" className="button ghost" onClick={() => setSettingsOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="button" disabled={settingsBusy}>
                {settingsBusy ? "Saving…" : "Save settings"}
              </button>
            </div>
          </form>
        </StudentDialog>
      ) : null}

      {preview ? (
        <StudentDialog title={`Marksheet · ${preview.entry.name}`} onClose={() => setPreview(null)}>
          <div className="stack">
            <img src={preview.url} alt={`Marksheet for ${preview.entry.name}`} style={{ width: "100%", maxWidth: "28rem" }} />
            <div>
              <p className="meta">WhatsApp message</p>
              <p style={{ whiteSpace: "pre-wrap" }}>
                {scholarshipCaption(
                  preview.entry.name,
                  preview.entry.qualified !== false,
                  exam?.title || "EXAM 2026-27",
                )}
              </p>
            </div>
            <div className="actions">
              <a className="button ghost" href={preview.url} download={`scholarship-${preview.entry.roll_number || preview.entry.id}.jpg`}>
                Download
              </a>
              <button type="button" className="button" onClick={() => setPreview(null)}>
                Close
              </button>
            </div>
          </div>
        </StudentDialog>
      ) : null}

      <WhatsappConnectDialog
        open={whatsapp.dialogOpen}
        canRefresh
        paths={whatsapp.paths}
        onClose={() => {
          pendingSend.current = null;
          whatsapp.closeDialog();
        }}
        onConnected={onWhatsappConnected}
      />
    </section>
  );
}
