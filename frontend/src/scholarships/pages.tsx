import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { notify } from "../notify";
import { useRecordLabel } from "../orientation";
import { StudentDialog } from "../ui";

type Exam = {
  id: string;
  title: string;
  exam_date: string;
  notes: string;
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
  total_marks: number;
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
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState("");
  const [qrOpen, setQrOpen] = useState(false);
  const [qrData, setQrData] = useState<string | null>(null);
  const [qrMessage, setQrMessage] = useState("");
  const [waConnected, setWaConnected] = useState(false);
  const [waBusy, setWaBusy] = useState(false);
  const pendingSend = useRef<{ entryId: string; phone: string } | null>(null);
  const previewUrl = useRef<string | null>(null);
  const sawQr = useRef(false);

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

  async function refreshWhatsappStatus() {
    try {
      const status = await api<{ connected: boolean }>("/api/v1/whatsapp/status");
      setWaConnected(Boolean(status.connected));
      return Boolean(status.connected);
    } catch {
      setWaConnected(false);
      return false;
    }
  }

  useEffect(() => {
    load().catch((reason: Error) => setError(reason.message));
    refreshWhatsappStatus().catch(() => undefined);
    const timer = window.setInterval(() => {
      refreshWhatsappStatus().catch(() => undefined);
    }, 15000);
    return () => {
      window.clearInterval(timer);
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, [examId]);

  useEffect(() => {
    if (!qrOpen) return;
    let cancelled = false;
    let ticks = 0;
    let finishingTicks = 0;
    sawQr.current = false;
    async function finishConnected(source: { connected?: boolean; lastEvent?: string } = {}) {
      const event = source.lastEvent || "";
      const done = Boolean(source.connected) || event === "ready" || event.startsWith("ready:");
      if (!done) return false;
      setWaConnected(true);
      setQrOpen(false);
      setQrData(null);
      setQrMessage("");
      notify("WhatsApp connected. You can send marksheets without scanning again today.");
      const pending = pendingSend.current;
      pendingSend.current = null;
      if (pending) {
        try {
          await performSend(pending.entryId, pending.phone);
        } catch (reason) {
          notify(reason instanceof Error ? reason.message : "WhatsApp connected, but the send failed.");
        }
      }
      return true;
    }
    async function poll() {
      try {
        const status = await api<{
          connected: boolean;
          hasQr?: boolean;
          initializing?: boolean;
          lastEvent?: string;
          error?: string;
        }>("/api/v1/whatsapp/status");
        if (cancelled) return;
        if (await finishConnected(status)) return;
        setWaConnected(Boolean(status.connected));
        const qr = await api<{
          connected: boolean;
          qr: string | null;
          initializing?: boolean;
          lastEvent?: string;
          error?: string;
        }>("/api/v1/whatsapp/qr");
        if (cancelled) return;
        if (await finishConnected(qr)) return;
        if (qr.qr) sawQr.current = true;
        setQrData(qr.qr);
        ticks += 1;
        const event = qr.lastEvent || status.lastEvent || "";
        const finishing =
          event.startsWith("loading") ||
          event === "authenticated" ||
          event.startsWith("state:") ||
          (sawQr.current && !qr.qr);
        if (finishing) finishingTicks += 1;
        if (finishing && finishingTicks >= 20) {
          // Phone already linked; avoid an endless spinner if the ready flag is delayed.
          setQrMessage(
            "Phone is linked. Close this window and try Send — or use Refresh QR if sending still fails.",
          );
          setQrData(null);
        } else if (finishing) {
          setQrMessage("Phone linked — finishing connection. Keep this window open.");
          setQrData(null);
        } else if (qr.qr) {
          setQrMessage(
            qr.error ||
              "On your phone: WhatsApp → Linked devices → Link a device, then scan this code. One link covers all sends today.",
          );
        } else if (qr.error || status.error) {
          setQrMessage(qr.error || status.error || "WhatsApp could not start.");
        } else if (qr.initializing || status.initializing || ticks < 8) {
          setQrMessage("Starting WhatsApp… the QR code usually appears within a minute.");
        } else {
          setQrMessage("Still waiting for a QR code. Use Refresh QR if this stays blank.");
        }
      } catch (reason) {
        if (!cancelled) setQrMessage(reason instanceof Error ? reason.message : "WhatsApp is unavailable.");
      }
    }
    poll();
    const timer = window.setInterval(poll, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [qrOpen]);

  async function refreshWhatsappQr() {
    setQrData(null);
    sawQr.current = false;
    setQrMessage("Refreshing WhatsApp session…");
    try {
      await api("/api/v1/whatsapp/logout", { method: "POST" });
      setWaConnected(false);
      setQrMessage("Starting WhatsApp… the QR code usually appears within a minute.");
    } catch (reason) {
      setQrMessage(reason instanceof Error ? reason.message : "Could not refresh WhatsApp.");
    }
  }

  async function openWhatsappConnect() {
    setWaBusy(true);
    try {
      const connected = await refreshWhatsappStatus();
      if (connected) {
        notify("WhatsApp is already connected for today.");
        return;
      }
      pendingSend.current = null;
      setQrOpen(true);
    } finally {
      setWaBusy(false);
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
      setEntries((current) => (current || []).map((item) => (item.id === updated.id ? updated : item)));
      setPhones((current) => ({ ...current, [updated.id]: updated.phone || "" }));
      setEditing(null);
      notify("Student updated.");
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

  async function ensureWhatsappConnected() {
    return refreshWhatsappStatus();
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
        setQrOpen(true);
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
      const connected = await ensureWhatsappConnected();
      if (!connected) {
        pendingSend.current = { entryId: entry.id, phone };
        setQrOpen(true);
        return;
      }
      await performSend(entry.id, phone);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "whatsapp.unavailable") {
        const caption =
          `Congratulations ${entry.name}! You are eligible for the Talent Search Scholarship (EXAM 2026-27). ` +
          "For more details, contact IAM TIRUR office: 9747 48 6666.";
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
            {exam.notes || "Import results, preview marksheets, and send one student at a time on WhatsApp."}
          </p>
        </div>
        <div className="actions">
          <a className="button ghost" href="/api/v1/scholarship-exams/import-template">
            Sample sheet
          </a>
          {canSend ? (
            waConnected ? (
              <button type="button" className="button ghost" disabled title="Linked for today — sends will use this connection">
                WhatsApp connected
              </button>
            ) : (
              <button type="button" className="button secondary" disabled={waBusy} onClick={openWhatsappConnect}>
                {waBusy ? "Checking…" : "Connect WhatsApp"}
              </button>
            )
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
                  <td>{entry.subject_marks}</td>
                  <td>{entry.gk_marks}</td>
                  <td>{entry.total_marks}</td>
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
              Subject marks
              <input
                value={editForm.subject_marks}
                onChange={(event) => setEditForm((current) => ({ ...current, subject_marks: event.target.value }))}
                required
              />
            </label>
            <label>
              GK marks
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

      {preview ? (
        <StudentDialog title={`Marksheet · ${preview.entry.name}`} onClose={() => setPreview(null)}>
          <div className="stack">
            <img src={preview.url} alt={`Marksheet for ${preview.entry.name}`} style={{ width: "100%", maxWidth: "28rem" }} />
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

      {qrOpen ? (
        <StudentDialog title="Connect WhatsApp" onClose={() => { setQrOpen(false); pendingSend.current = null; }}>
          <div className="stack">
            <p>{qrMessage || "Scan this QR code with WhatsApp on your phone."}</p>
            {qrData ? (
              <img src={qrData} alt="WhatsApp QR code" style={{ width: "16rem", height: "16rem" }} />
            ) : (
              <p className="page-lead">
                {sawQr.current ? "Finishing connection…" : "Waiting for QR…"}
              </p>
            )}
            <p className="page-lead">
              Connect once for the day. After this window closes, every Send uses the same link until you restart or
              disconnect.
            </p>
            <div className="actions">
              <button type="button" className="button ghost" onClick={() => { setQrOpen(false); pendingSend.current = null; }}>
                Cancel
              </button>
              <button type="button" className="button secondary" onClick={refreshWhatsappQr}>
                Refresh QR
              </button>
            </div>
          </div>
        </StudentDialog>
      ) : null}
    </section>
  );
}
