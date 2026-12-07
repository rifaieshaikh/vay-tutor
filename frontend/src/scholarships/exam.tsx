import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { WhatsappConnectDialog, WhatsappStatusBadge, useWhatsappSession } from "../integrations/whatsapp";
import { notify } from "../notify";
import { formatExamDate } from "../format";
import { useRecordLabel } from "../orientation";
import { askConfirm, Button, Icon, Menu, moveTab, StudentDialog } from "../ui";
import { RecordPage } from "../layouts/PageShells";
import { Entry, Exam, ImportSummary, entryStatusLabel, resultLabel, scholarshipCaption, sendStatusLabel, streamLabel, waMeLink } from "./labels";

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
    moderation: "",
  });
  const [editBusy, setEditBusy] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    subject_max: "80",
    gk_max: "20",
    subject_mark_per_question: "4",
    gk_mark_per_question: "2",
    qualification_percent: "60",
  });
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState("");
  const [view, setView] = useState<"results" | "delivery">("results");
  const [selectedId, setSelectedId] = useState("");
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
    setSelectedId((current) => {
      if (current && nextEntries.items.some((item) => item.id === current)) return current;
      return nextEntries.items[0]?.id || "";
    });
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
      // Never auto-send after reconnecting: return to the preview so the sender reviews and confirms.
      const entry = (entries || []).find((item) => item.id === pending.entryId);
      if (entry) {
        notify("WhatsApp connected. Review the marksheet, then press Send.");
        void openPreview(entry);
      }
    }
  }

  function openEdit(entry: Entry) {
    setSelectedId(entry.id);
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
      moderation: String(entry.moderation ?? 0),
    });
  }

  function openSettings() {
    if (!exam) return;
    setSettingsForm({
      subject_max: String(exam.subject_max ?? 80),
      gk_max: String(exam.gk_max ?? 20),
      subject_mark_per_question: String(exam.subject_mark_per_question ?? 4),
      gk_mark_per_question: String(exam.gk_mark_per_question ?? 2),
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
          subject_mark_per_question: Number(settingsForm.subject_mark_per_question),
          gk_mark_per_question: Number(settingsForm.gk_mark_per_question),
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
      await api<Entry>(`/api/v1/scholarship-entries/${editing.id}`, {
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
          moderation: Number(editForm.moderation || 0),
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
    const ok = await askConfirm({
      title: "Discard import?",
      message: `Discard import “${item.filename}”?`,
      confirmLabel: "Discard",
      destructive: true,
    });
    if (!ok) return;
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
    const ok = await askConfirm({
      title: "Publish drafts?",
      message: `Publish ${draftIds.length} draft result${draftIds.length === 1 ? "" : "s"}?`,
      confirmLabel: "Publish",
      destructive: true,
    });
    if (!ok) return;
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

  // Send/Resend on a row always goes through the preview first.
  function requestSend(entry: Entry) {
    if ((entry.status || "draft") !== "published") {
      notify("Publish this result before sending on WhatsApp.");
      return;
    }
    if (!(phones[entry.id] || "").trim()) {
      notify("Enter a phone number first.");
      return;
    }
    void openPreview(entry);
  }

  // Called only from the preview dialog's confirm button.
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
    setPreview(null);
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
    <RecordPage
      eyebrow="Scholarship"
      title={exam.title}
      back={<Link className="quiet back-link" to="/scholarship">← Scholarship exams</Link>}
      lead={(
        <p className="meta">
          {[
            exam.exam_date ? `Exam date ${formatExamDate(exam.exam_date)}` : "",
            `Qualify at ${exam.qualification_percent}%`,
            `split +${exam.subject_mark_per_question}/${exam.gk_mark_per_question} per Q`,
          ].filter(Boolean).join(" · ")}
          {exam.notes ? `. ${exam.notes}` : ""}
        </p>
      )}
      tabs={(
        <nav className="page-tabs" role="tablist" aria-label="Scholarship exam" onKeyDown={(event) => moveTab(event, ["results", "delivery"] as const, view, setView)}>
          <button type="button" role="tab" aria-selected={view === "results"} onClick={() => setView("results")}>
            Results
          </button>
          <button type="button" role="tab" aria-selected={view === "delivery"} onClick={() => setView("delivery")}>
            Delivery
          </button>
        </nav>
      )}
      actions={(
        <>
          {canUpload && (entries || []).some((item) => (item.status || "draft") === "draft") ? (
            <Button variant="secondary" disabled={publishBusy} onClick={onPublishDrafts}>
              {publishBusy ? "Publishing…" : "Publish drafts"}
            </Button>
          ) : null}
          {canUpload ? (
            <Button onClick={() => navigate(`/scholarship/${examId}/import`)}>
              Import
            </Button>
          ) : null}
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
        </>
      )}
      menu={(
        <Menu open={actionsOpen} onOpenChange={setActionsOpen} label="Actions" variant="actions" align="end" actions>
          {canUpload ? (
            <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); openSettings(); }}>
              <Icon name="edit" />
              <span className="register-bar-action-copy">
                <strong>Settings</strong>
                <span>Max marks, per-question weight, qualify %</span>
              </span>
            </button>
          ) : null}
          <a role="menuitem" href="/api/v1/scholarship-exams/import-template" onClick={() => setActionsOpen(false)}>
            <Icon name="import" />
            <span className="register-bar-action-copy">
              <strong>Sample sheet</strong>
              <span>Download the import template</span>
            </span>
          </a>
          <Link role="menuitem" to="/scholarship" onClick={() => setActionsOpen(false)}>
            <Icon name="view" />
            <span className="register-bar-action-copy">
              <strong>All exams</strong>
              <span>Back to scholarship list</span>
            </span>
          </Link>
        </Menu>
      )}
    >

      {canUpload && view === "results" && imports.length ? (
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
                        <Link className="button secondary" to={`/scholarship/${examId}/imports/${item.id}`}>
                          Continue
                        </Link>
                        <Button variant="destructive" onClick={() => onDiscardImport(item)}>
                          Discard
                        </Button>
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
      ) : view === "results" ? (
        <div className="stack">
          {canUpload ? (
            <div className="title-row">
              <p className="meta">Select a student to edit marks and details.</p>
              <Button
                variant="secondary"
                disabled={!selectedId}
                onClick={() => {
                  const entry = entries.find((item) => item.id === selectedId);
                  if (entry) openEdit(entry);
                }}
              >
                Edit selected
              </Button>
            </div>
          ) : null}
          <div className="table-wrap">
            <table className="people-table">
              <caption className="sr-only">Scholarship results</caption>
              <thead>
                <tr>
                  {canUpload ? <th className="sr-only">Select</th> : null}
                  <th>Rank</th>
                  <th>Name</th>
                  <th>Roll</th>
                  <th>School</th>
                  <th>Stream</th>
                  <th>Class</th>
                  <th>Subject</th>
                  <th>GK</th>
                  <th>Mod</th>
                  <th>Total</th>
                  <th>%</th>
                  <th>Result</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr
                    key={entry.id}
                    className={selectedId === entry.id ? "row-selected" : undefined}
                    onClick={() => setSelectedId(entry.id)}
                    style={{ cursor: canUpload ? "pointer" : undefined }}
                  >
                    {canUpload ? (
                      <td onClick={(event) => event.stopPropagation()}>
                        <input
                          type="radio"
                          name="scholarship-result"
                          aria-label={`Select ${entry.name}`}
                          checked={selectedId === entry.id}
                          onChange={() => setSelectedId(entry.id)}
                        />
                      </td>
                    ) : null}
                    <td>{entry.rank ?? "—"}</td>
                    <td>{entry.name}</td>
                    <td>{entry.roll_number || "—"}</td>
                    <td>{entry.school_name}</td>
                    <td>{streamLabel(entry.stream)}</td>
                    <td>{entry.class_label || "—"}</td>
                    <td>{entry.moderated_subject ?? entry.subject_marks}</td>
                    <td>{entry.moderated_gk ?? entry.gk_marks}</td>
                    <td>{entry.moderation ?? 0}</td>
                    <td>{entry.total_marks}</td>
                    <td>{entry.percentage != null ? `${entry.percentage}%` : "—"}</td>
                    <td>{resultLabel(entry.qualified)}</td>
                    <td>{entryStatusLabel(entry.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="stack">
          <p className="meta">Published results can be previewed and sent one student at a time. Sending always opens the marksheet preview first.</p>
          <div className="table-wrap">
            <table className="people-table scholarship-delivery">
              <caption className="sr-only">Scholarship delivery</caption>
              <thead>
                <tr>
                  <th className="col-num">#</th>
                  <th>Name</th>
                  <th>Roll</th>
                  <th className="col-mark">Subj</th>
                  <th className="col-mark">GK</th>
                  <th className="col-mark">Total</th>
                  <th className="col-mark">%</th>
                  <th>Result</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="col-num">{entry.rank ?? "—"}</td>
                    <td>{entry.name}</td>
                    <td>{entry.roll_number || "—"}</td>
                    <td className="col-mark">{entry.moderated_subject ?? entry.subject_marks ?? "—"}</td>
                    <td className="col-mark">{entry.moderated_gk ?? entry.gk_marks ?? "—"}</td>
                    <td className="col-mark col-total">{entry.total_marks ?? "—"}</td>
                    <td className="col-mark">{entry.percentage != null ? `${entry.percentage}%` : "—"}</td>
                    <td>{resultLabel(entry.qualified)}</td>
                    <td>
                      <input
                        aria-label={`Phone for ${entry.name}`}
                        value={phones[entry.id] || ""}
                        onChange={(event) => setPhones((current) => ({ ...current, [entry.id]: event.target.value }))}
                        placeholder="Phone"
                        style={{ minWidth: "8rem" }}
                      />
                    </td>
                    <td>
                      <span className="meta">
                        {entryStatusLabel(entry.status)}
                        {" · "}
                        {sendStatusLabel(entry.send_status)}
                      </span>
                      {entry.send_status === "failed" && entry.last_error ? (
                        <span className="meta"> — {entry.last_error}</span>
                      ) : null}
                    </td>
                    <td>
                      <div className="actions">
                        <Button variant="secondary" onClick={() => openPreview(entry)}>
                          Preview
                        </Button>
                        {canSend ? (
                          <Button
                            disabled={sendingId === entry.id || (entry.status || "draft") !== "published"}
                            title={(entry.status || "draft") !== "published" ? "Publish before sending" : undefined}
                            onClick={() => requestSend(entry)}
                          >
                            {sendingId === entry.id ? "Sending…" : entry.send_status === "sent" ? "Resend" : "Send"}
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
              Subject marks (raw)
              <input
                value={editForm.subject_marks}
                onChange={(event) => setEditForm((current) => ({ ...current, subject_marks: event.target.value }))}
                required
              />
            </label>
            <label>
              GK marks (raw)
              <input
                value={editForm.gk_marks}
                onChange={(event) => setEditForm((current) => ({ ...current, gk_marks: event.target.value }))}
                required
              />
            </label>
            <label>
              Moderation
              <input
                type="number"
                min={0}
                value={editForm.moderation}
                onChange={(event) => setEditForm((current) => ({ ...current, moderation: event.target.value }))}
              />
            </label>
            <p className="meta full">
              Moderation is split across subject/GK by per-question marks
              ({exam.subject_mark_per_question}:{exam.gk_mark_per_question}).
            </p>
            <div className="actions">
              <Button variant="secondary" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={editBusy}>
                {editBusy ? "Saving…" : "Save"}
              </Button>
            </div>
          </form>
        </StudentDialog>
      ) : null}

      {settingsOpen ? (
        <StudentDialog title="Exam settings" dirty onClose={() => setSettingsOpen(false)}>
          <form className="form-grid" onSubmit={onSaveSettings}>
            <p className="meta full">
              Qualification uses moderated total ÷ (subject max + GK max). Moderation comes from each student row
              (import or edit) and is split by the per-question weights below.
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
              Subject marks / question
              <input
                type="number"
                min={1}
                value={settingsForm.subject_mark_per_question}
                onChange={(event) =>
                  setSettingsForm((current) => ({ ...current, subject_mark_per_question: event.target.value }))
                }
                required
              />
            </label>
            <label>
              GK marks / question
              <input
                type="number"
                min={1}
                value={settingsForm.gk_mark_per_question}
                onChange={(event) =>
                  setSettingsForm((current) => ({ ...current, gk_mark_per_question: event.target.value }))
                }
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
              <Button variant="secondary" onClick={() => setSettingsOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={settingsBusy}>
                {settingsBusy ? "Saving…" : "Save settings"}
              </Button>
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
            {canSend ? (
              <p className="meta">
                {(phones[preview.entry.id] || "").trim()
                  ? `Will be sent to ${(phones[preview.entry.id] || "").trim()}.`
                  : "Add a phone number on the row before sending."}
              </p>
            ) : null}
            <div className="actions">
              <a className="button secondary" href={preview.url} download={`scholarship-${preview.entry.roll_number || preview.entry.id}.jpg`}>
                Download
              </a>
              <Button variant={canSend ? "secondary" : undefined} onClick={() => setPreview(null)}>
                Close
              </Button>
              {canSend ? (
                <Button
                  disabled={sendingId === preview.entry.id || (preview.entry.status || "draft") !== "published" || !(phones[preview.entry.id] || "").trim()}
                  onClick={() => void onSend(preview.entry)}
                >
                  {sendingId === preview.entry.id ? "Sending…" : preview.entry.send_status === "sent" ? "Resend on WhatsApp" : "Send on WhatsApp"}
                </Button>
              ) : null}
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
    </RecordPage>
  );
}
