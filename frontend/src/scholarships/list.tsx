import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { notify } from "../notify";
import { formatDisplayDate, formatExamDate, isIsoDate } from "../format";
import { Button, StudentDialog } from "../ui";
import { RegisterPage } from "../layouts/PageShells";
import { Exam } from "./labels";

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
    <RegisterPage
      eyebrow="Assessments"
      title="Scholarship"
      actions={canAdd ? (
        <Button onClick={() => setCreating(true)}>
          New exam
        </Button>
      ) : null}
    >
      <p className="page-lead">
        Record talent-search scholarship exams from school visits, generate marksheets, and send them on WhatsApp.
      </p>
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
                <th>Exam</th>
                <th>Date</th>
                <th>Qualifying</th>
              </tr>
            </thead>
            <tbody>
              {items.map((exam) => {
                const dateLabel = exam.exam_date
                  ? (isIsoDate(exam.exam_date) ? formatDisplayDate(exam.exam_date) : formatExamDate(exam.exam_date))
                  : "No date";
                return (
                  <tr key={exam.id}>
                    <td><Link to={`/scholarship/${exam.id}`}>{exam.title}</Link></td>
                    <td className="nowrap">{dateLabel}</td>
                    <td>{exam.qualification_percent}%</td>
                  </tr>
                );
              })}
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
              <input type="date" value={examDate} onChange={(event) => setExamDate(event.target.value)} />
            </label>
            <label className="full">
              Notes
              <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} />
            </label>
            <div className="actions">
              <Button variant="secondary" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !title.trim()}>
                Create
              </Button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
    </RegisterPage>
  );
}
