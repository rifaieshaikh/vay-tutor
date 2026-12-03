import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { compareText, pageOf, Pager, PAGE_SIZE } from "../academics/lists";
import { useExamTypes } from "../academics/kinds";
import { ApiError, api } from "../api";
import { Band, BandFields, BandMark, bandsPayload, bandsReady, draftsFrom } from "../bands";
import { Option } from "../filters";
import { useUnsaved } from "../guard";
import { RecordPage } from "../layouts/PageShells";
import { notify } from "../notify";
import { assessmentStatus, Icon, Menu, moveTab, StudentDialog } from "../ui";
import { Detail, Draft, Result, cardReturn, draftStatus, formatDate, resultStatusLabel, scoreProblem, sheetStatusLabel, storedScore } from "./marksheetHelpers";
import { ExamMetadataEditForm } from "./examMetadata";

const RESULT_SORT = [
  ["rank", "Rank"],
  ["name", "Name A–Z"],
  ["name_desc", "Name Z–A"],
  ["score_desc", "Highest score"],
  ["score", "Lowest score"],
  ["status", "Status"],
  ["row", "Import row"],
] as const;

export function MarksheetPage({
  canSetBands = false,
  canEditDraft = false,
  canSubmit = false,
  canCorrect = false,
  canPublish = false,
  canWithdraw = false,
}: {
  canSetBands?: boolean;
  canEditDraft?: boolean;
  canSubmit?: boolean;
  canCorrect?: boolean;
  canPublish?: boolean;
  canWithdraw?: boolean;
}) {
  const { marksheetId = "" } = useParams();
  const [params] = useSearchParams();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [options, setOptions] = useState<Record<string, Option[]>>({});
  const [studentId, setStudentId] = useState("");
  const [rowStatus, setRowStatus] = useState("scored");
  const [rowScore, setRowScore] = useState("");
  const [panel, setPanel] = useState<"student" | "withdraw" | "metadata" | null>(null);
  const [tab, setTab] = useState<"results" | "details">("results");
  const [bandEditor, setBandEditor] = useState(false);
  const [defaults, setDefaults] = useState<Band[] | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [resultQuery, setResultQuery] = useState("");
  const [resultSort, setResultSort] = useState<string>("rank");
  const [resultSortOpen, setResultSortOpen] = useState(false);
  const [resultPage, setResultPage] = useState(1);
  const examTypes = useExamTypes();
  const versionRef = useRef(0);
  const savingRef = useRef(false);
  const returned = cardReturn(params.get("returnTo"));
  const listParams = new URLSearchParams(params);
  listParams.delete("returnTo");
  const listQuery = listParams.toString();
  const back = returned || `/marksheets${listQuery ? `?${listQuery}` : ""}`;
  const backLabel = returned?.startsWith("/batches/") ? "← Batch" : returned?.startsWith("/views") ? "← Academic view" : returned ? "← Progress card" : "← Marksheets";

  async function reload() {
    const fresh = await api<Detail>(`/api/v1/marksheets/${marksheetId}`);
    versionRef.current = fresh.edit_version;
    setDetail(fresh);
    return fresh;
  }

  useEffect(() => {
    let active = true;
    setDetail(null);
    setEditing(false);
    setDrafts({});
    setReason("");
    setError("");
    setSaveState("idle");
    setTab("results");
    setResultQuery("");
    setResultSort("rank");
    setResultPage(1);
    api<Detail>(`/api/v1/marksheets/${marksheetId}`).then((fresh) => {
      if (!active) return;
      versionRef.current = fresh.edit_version;
      setDetail(fresh);
    }).catch((reasonText: Error) => {
      if (active) setError(reasonText.message);
    });
    return () => {
      active = false;
    };
  }, [marksheetId]);

  useEffect(() => {
    api<{ bands?: Band[] }>("/api/v1/policies/active")
      .then((policy) => setDefaults(policy.bands || null))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    Promise.all(
      ["branch", "course", "batch", "subject", "paper", "exam_type"].map(async (dimension) => {
        const page = await api<{ items: Option[] }>(`/api/v1/context/options?dimension=${dimension}`);
        return [dimension, page.items] as const;
      }),
    ).then((pairs) => setOptions(Object.fromEntries(pairs))).catch(() => undefined);
  }, []);

  useUnsaved(editing);

  function startEdit() {
    if (!detail) return;
    setDrafts(Object.fromEntries(detail.results.map((result) => [result.id, {
      score: result.score == null ? "" : String(result.score),
      status: draftStatus(result.status),
    }])));
    setReason(detail.awaiting_approval ? (detail.correction_reason || "") : "");
    setError("");
    setSaveState("idle");
    setTab("results");
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setDrafts({});
    setReason("");
    setSaveState("idle");
  }

  function updateDraft(result: Result, next: Partial<Draft>) {
    setDrafts((current) => {
      const prior = current[result.id] || { score: result.score == null ? "" : String(result.score), status: result.status };
      const status = next.status ?? prior.status;
      const score = next.score !== undefined ? next.score : prior.score;
      return { ...current, [result.id]: { status, score: status === "scored" ? score : "" } };
    });
    setSaveState("idle");
  }

  async function saveEdits() {
    if (!detail || savingRef.current) return;
    setError("");
    const problems = detail.results.flatMap((result) => {
      const problem = scoreProblem(drafts[result.id], detail.maximum);
      return problem ? [`${result.display_name || "A student"}: ${problem}`] : [];
    });
    if (problems.length) {
      setSaveState("error");
      setError(problems.join(" "));
      return;
    }
    const changes = detail.results.flatMap((result) => {
      const draft = drafts[result.id];
      if (!draft) return [];
      const score = storedScore(draft.score);
      if (score === result.score && draft.status === result.status) return [];
      return [{ result, score, status: draft.status }];
    });
    if (changes.length === 0) {
      cancelEdit();
      return;
    }
    if (detail.status === "published" && !reason.trim()) {
      setSaveState("error");
      setError("A published correction needs a reason.");
      return;
    }
    const label = (id: string) => changes.find((change) => change.result.id === id)?.result.display_name || detail.results.find((result) => result.id === id)?.display_name || "A student";
    savingRef.current = true;
    setSaveState("saving");
    try {
      if (detail.status === "published") {
        try {
          await api(`/api/v1/marksheets/${detail.id}/correct`, {
            method: "POST",
            body: JSON.stringify({
              reason,
              edit_version: versionRef.current,
              changes: changes.map((change) => ({ result_id: change.result.id, score: change.score, status: change.status })),
            }),
          });
        } catch (reasonText) {
          if (reasonText instanceof ApiError && reasonText.code === "marksheet.conflict") {
            const fresh = await reload();
            versionRef.current = fresh.edit_version;
          }
          const why = reasonText instanceof Error ? reasonText.message : "Could not save.";
          setSaveState("error");
          setError(`Nothing in this save was stored. Your edits are still on this page. ${why} This page is on the latest version, so you can save again.`);
          return;
        }
        notify("Saved. The update awaits approval. Progress cards still show the published scores.");
        setSaveState("saved");
        setEditing(false);
        setDrafts({});
        await reload();
        return;
      }
      const committed: string[] = [];
      let version = versionRef.current;
      for (const change of changes) {
        try {
          const saved = await api<{ edit_version: number }>(`/api/v1/marksheets/${detail.id}/results/${change.result.id}`, {
            method: "PATCH",
            body: JSON.stringify({ score: change.score, status: change.status, edit_version: version }),
          });
          version = saved.edit_version;
          versionRef.current = version;
          committed.push(change.result.id);
          setDrafts((current) => ({
            ...current,
            [change.result.id]: { score: change.score == null ? "" : String(change.score), status: change.status },
          }));
        } catch (reasonText) {
          const fresh = await reload();
          versionRef.current = fresh.edit_version;
          const pending = changes.filter((item) => !committed.includes(item.result.id));
          const stored = committed.length ? `Saved ${committed.map(label).join(", ")}.` : "Nothing in this save was stored.";
          const waiting = pending.length ? ` Still unsaved: ${pending.map((item) => label(item.result.id)).join(", ")}.` : "";
          const why = reasonText instanceof Error ? reasonText.message : "Could not save.";
          setSaveState("error");
          setError(`${stored}${waiting} ${why} This page is on the latest version, so you can save the remaining edits.`);
          return;
        }
      }
      notify("Saved.");
      setSaveState("saved");
      setEditing(false);
      setDrafts({});
      await reload();
    } finally {
      savingRef.current = false;
    }
  }

  async function publish(sheet: Detail) {
    setError("");
    try {
      await api(`/api/v1/marksheets/${sheet.id}/publish`, { method: "POST" });
      notify(sheet.awaiting_approval ? `${sheet.title} is published. Progress cards now use this update.` : `${sheet.title} is published.`);
      await reload();
    } catch (reasonText) {
      setError(reasonText instanceof Error ? reasonText.message : "Could not publish.");
    }
  }

  async function submit(sheet: Detail) {
    setError("");
    try {
      await api(`/api/v1/marksheets/${sheet.id}/submit`, { method: "POST" });
      notify(`${sheet.title} was submitted for approval.`);
      await reload();
    } catch (reasonText) {
      setError(reasonText instanceof Error ? reasonText.message : "Could not submit.");
    }
  }

  async function reject(sheet: Detail) {
    setError("");
    try {
      await api(`/api/v1/marksheets/${sheet.id}/reject`, { method: "POST" });
      notify(sheet.awaiting_approval ? "The update was rejected. The published scores stay live." : "Returned to draft.");
      await reload();
    } catch (reasonText) {
      setError(reasonText instanceof Error ? reasonText.message : "Could not reject.");
    }
  }

  async function withdraw(event: FormEvent<HTMLFormElement>, sheet: Detail) {
    event.preventDefault();
    setError("");
    try {
      await api(`/api/v1/marksheets/${sheet.id}/withdraw`, {
        method: "POST",
        body: JSON.stringify({ reason: new FormData(event.currentTarget).get("reason"), edit_version: sheet.edit_version }),
      });
      notify("The published revision was withdrawn.");
      await reload();
      return true;
    } catch (reasonText) {
      setError(reasonText instanceof Error ? reasonText.message : "Could not withdraw.");
      return false;
    }
  }

  async function addStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return false;
    setError("");
    const score = rowStatus === "scored" ? Number(rowScore) : null;
    try {
      if (detail.status === "published") {
        const why = reason.trim();
        if (!why) {
          setError("A published correction needs a reason.");
          return false;
        }
        await api(`/api/v1/marksheets/${detail.id}/correct`, {
          method: "POST",
          body: JSON.stringify({
            reason: why,
            edit_version: detail.edit_version,
            changes: [],
            inserts: [{ student_id: studentId, status: rowStatus, score }],
          }),
        });
        setStudentId("");
        setRowScore("");
        setReason("");
        notify("Student added. The update awaits approval.");
        await reload();
        return true;
      }
      await api(`/api/v1/marksheets/${detail.id}/results`, {
        method: "POST",
        body: JSON.stringify({
          student_id: studentId,
          status: rowStatus,
          score,
        }),
      });
      setStudentId("");
      setRowScore("");
      notify(detail.awaiting_approval ? "Student added to the pending update." : "Student added to this draft.");
      await reload();
      return true;
    } catch (reasonText) {
      setError(reasonText instanceof Error ? reasonText.message : "Could not add the student.");
      return false;
    }
  }

  function optionLabel(dimension: string, id?: string | null) {
    if (!id) return "";
    return options[dimension]?.find((option) => option.id === id)?.label || "";
  }

  const changed = detail?.results.filter((result) => {
    const draft = drafts[result.id];
    return draft && (draft.score !== (result.score == null ? "" : String(result.score)) || draft.status !== draftStatus(result.status));
  }) || [];
  const statusLabel = detail ? sheetStatusLabel(detail) : "";
  const viewStatus = (result: Result) => (editing && drafts[result.id] ? drafts[result.id].status : result.status);
  const counts = {
    scored: detail?.results.filter((result) => viewStatus(result) === "scored").length || 0,
    missing: 0,
    absent: detail?.results.filter((result) => {
      const status = viewStatus(result);
      return status === "absent" || status === "missing";
    }).length || 0,
    exempt: detail?.results.filter((result) => viewStatus(result) === "exempt").length || 0,
  };
  const needle = resultQuery.trim().toLowerCase();
  const filteredResults = !detail ? [] : !needle
    ? detail.results
    : detail.results.filter((result) => {
      const haystack = `${result.display_name || ""} ${result.student_code || ""}`.toLowerCase();
      return haystack.includes(needle);
    });
  const visibleResults = [...filteredResults].sort((left, right) => {
    const byName = () => compareText(left.display_name || "", right.display_name || "", "asc");
    const byNumber = (a: number | null | undefined, b: number | null | undefined, direction: "asc" | "desc") => {
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      const value = a - b;
      return direction === "desc" ? -value : value;
    };
    if (resultSort === "name") return byName();
    if (resultSort === "name_desc") return compareText(left.display_name || "", right.display_name || "", "desc");
    if (resultSort === "score") return byNumber(left.score, right.score, "asc") || byName();
    if (resultSort === "score_desc") return byNumber(left.score, right.score, "desc") || byName();
    if (resultSort === "status") return compareText(viewStatus(left), viewStatus(right), "asc") || byName();
    if (resultSort === "row") return byNumber(left.source?.row, right.source?.row, "asc") || byName();
    return byNumber(left.rank, right.rank, "asc") || byName();
  });
  const pagedResults = pageOf(visibleResults, resultPage, editing ? Math.max(PAGE_SIZE, visibleResults.length || PAGE_SIZE) : PAGE_SIZE);
  useEffect(() => {
    if (resultPage !== pagedResults.page) setResultPage(pagedResults.page);
  }, [resultPage, pagedResults.page]);
  if (!detail) {
    return (
      <section className="panel wide">
        <p className="eyebrow">Marksheet</p>
        <p role="status">{error || "Loading this marksheet…"}</p>
      </section>
    );
  }

  const canAddStudent = (detail.status === "draft" && canEditDraft)
    || (detail.awaiting_approval && canEditDraft)
    || (detail.status === "published" && canCorrect);
  const canEditScores = (detail.status === "draft" && canEditDraft)
    || (detail.awaiting_approval && canEditDraft)
    || (detail.status === "published" && canCorrect);
  const pageLead = detail.awaiting_approval
    ? "This update awaits approval. Progress cards still show the published scores."
    : detail.status === "draft"
      ? "Enter the scores, then submit or publish. A draft stays off progress cards."
      : detail.status === "submitted"
        ? "Publish when the scores are ready, or reject to return it to draft."
        : detail.status === "published"
          ? "These scores are on progress cards. Edit to propose an update for approval, or withdraw."
          : "Correct the scores before publishing again.";
  const syllabusIds = detail.syllabus_item_ids || [];
  const syllabusNames = (detail.syllabus_item_names || []).filter(Boolean);
  const legacyCoverage = (detail.scope_item_names || []).filter(Boolean).join(", ")
    || (detail.paper_id ? optionLabel("paper", detail.paper_id) : "")
    || (detail.scope?.kind === "subject" ? "Whole subject" : "");
  const syllabusCoverage = detail.coverage_label
    || (syllabusNames.length ? `Syllabus: ${syllabusNames.join(", ")}` : "")
    || (syllabusIds.length ? `Syllabus: ${syllabusIds.length} ${syllabusIds.length === 1 ? "item" : "items"}` : "")
    || legacyCoverage
    || "—";
  const examTypeLabel = examTypes.find((item) => item.key === detail.exam_kind)?.label
    || (detail.exam_kind ? detail.exam_kind.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : "—");
  const canEditMaximum = !detail.results.some((result) => result.status === "scored");
  const detailRows = [
    ["Branch", optionLabel("branch", detail.branch_id) || "—"],
    ["Course", optionLabel("course", detail.course_id) || "—"],
    ["Batch", (detail.batch_ids || []).map((id) => optionLabel("batch", id)).filter(Boolean).join(", ") || "—"],
    ["Subject", optionLabel("subject", detail.subject_id) || "—"],
    ["Coverage", syllabusCoverage],
    ["Source", detail.source_file || detail.source_sheet || "Entered here"],
  ] as const;
  const bandRows = detail.bands?.length
    ? detail.bands
    : (detail.course_bands?.length ? detail.course_bands : defaults) || [];
  const bandSource = detail.bands?.length
    ? "Custom bands for this marksheet"
    : detail.course_bands?.length
      ? "Uses the bands for this course"
      : "Uses the bands in Settings";
  const bandScale = (() => {
    let previous = 0;
    return bandRows.map((item, index) => {
      const end = index === bandRows.length - 1 || item.through == null ? 100 : Number(item.through);
      const width = Math.max(end - previous, 1);
      previous = end;
      return { item, width };
    });
  })();
  const sheetStatus = assessmentStatus(detail.status);
  const lifecycle = !editing && detail.status === "draft" && canSubmit
    ? { label: "Submit", run: () => submit(detail) }
    : !editing && detail.status === "submitted" && canPublish
      ? { label: detail.awaiting_approval ? "Approve & publish" : "Publish", run: () => publish(detail) }
      : !editing && detail.status === "draft" && canPublish
        ? { label: "Publish", run: () => publish(detail) }
        : null;

  return (
    <RecordPage
      eyebrow="Marksheet"
      title={detail.title}
      status={sheetStatus}
      lead={<p className="meta">{pageLead}</p>}
      back={<Link className="quiet back-link" to={back}>{backLabel}</Link>}
      actions={(
        <>
          {!editing && canEditScores ? <button type="button" onClick={startEdit}>Edit scores</button> : null}
          {editing ? <button type="button" onClick={saveEdits} disabled={saveState === "saving"}>{saveState === "saving" ? "Saving…" : "Save"}</button> : null}
          {editing ? <button type="button" className="secondary" onClick={cancelEdit}>Cancel</button> : null}
          {lifecycle ? <button type="button" onClick={lifecycle.run}>{lifecycle.label}</button> : null}
        </>
      )}
      menu={(
        <Menu open={actionsOpen} onOpenChange={setActionsOpen} label="Actions" variant="actions" align="end" actions>
          {!editing && detail.exam_id ? (
            <Link
              role="menuitem"
              to={`/ecr/import?branch_id=${detail.branch_id || ""}&course_id=${detail.course_id || ""}&batch_id=${detail.batch_ids?.[0] || ""}`}
              onClick={() => setActionsOpen(false)}
            >
              <Icon name="import" />
              <span className="register-bar-action-copy">
                <strong>Import</strong>
                <span>Bring marks onto this exam</span>
              </span>
            </Link>
          ) : null}
          {!editing && canAddStudent ? (
            <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setReason(""); setPanel("student"); }}>
              <Icon name="add" />
              <span className="register-bar-action-copy">
                <strong>Add a student</strong>
                <span>Add a result row</span>
              </span>
            </button>
          ) : null}
          {!editing && detail.status === "submitted" && canPublish ? (
            <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); reject(detail); }}>
              <Icon name="clear" />
              <span className="register-bar-action-copy">
                <strong>Reject</strong>
                <span>Return this marksheet to draft</span>
              </span>
            </button>
          ) : null}
          {!editing && detail.status === "published" && canWithdraw ? (
            <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setPanel("withdraw"); }}>
              <Icon name="clear" />
              <span className="register-bar-action-copy">
                <strong>Withdraw</strong>
                <span>Take scores off progress cards</span>
              </span>
            </button>
          ) : null}
          {!editing ? (
            <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setPanel("metadata"); }}>
              <Icon name="edit" />
              <span className="register-bar-action-copy">
                <strong>Edit exam details</strong>
                <span>Title, date, and coverage</span>
              </span>
            </button>
          ) : null}
        </Menu>
      )}
      tabs={(
        <div className="page-tabs" role="tablist" aria-label="Marksheet sections" onKeyDown={(event) => moveTab(event, ["results", "details"] as const, tab, setTab)}>
          <button type="button" role="tab" aria-selected={tab === "results"} onClick={() => setTab("results")}>Results</button>
          <button type="button" role="tab" aria-selected={tab === "details"} onClick={() => setTab("details")}>Details</button>
        </div>
      )}
    >
      {error ? <p className="error" role="alert">{error}</p> : null}
      {tab === "details" ? (
      <div className="marksheet-details">
        <div className="title-row">
          <h2>Exam details</h2>
          <button type="button" className="quiet" onClick={() => setPanel("metadata")}>Edit</button>
        </div>
        <ul className="overview-metric-grid marksheet-detail-summary" aria-label="Exam summary">
          <li>
            <div className="overview-metric-card">
              <span className="overview-metric-label">Status</span>
              <strong className="overview-metric-count">{statusLabel}</strong>
              <span className="overview-metric-hint">Revision {detail.revision ?? "—"}</span>
            </div>
          </li>
          <li>
            <div className="overview-metric-card">
              <span className="overview-metric-label">Exam date</span>
              <strong className="overview-metric-count">{formatDate(detail.exam_date)}</strong>
              <span className="overview-metric-hint">{detail.attempt_kind === "retest" ? "Retest" : "Original attempt"}</span>
            </div>
          </li>
          <li>
            <div className="overview-metric-card">
              <span className="overview-metric-label">Total mark</span>
              <strong className="overview-metric-count">{detail.maximum ?? "—"}</strong>
              <span className="overview-metric-hint">{examTypeLabel}</span>
            </div>
          </li>
        </ul>
        <dl className="marksheet-kv" aria-label="Exam placement and source">
          {detailRows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {label === "Source" && detail.file_id ? <a href={`/api/v1/files/${detail.file_id}`}>{value}</a> : value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="title-row">
          <h2>Performance bands</h2>
          {canSetBands ? (
            <button type="button" className="quiet" onClick={() => setBandEditor(true)}>Edit bands</button>
          ) : null}
        </div>
        <p className="meta marksheet-band-note">{bandSource}</p>
        {bandRows.length ? (
          <>
            <div className="marksheet-band-scale" aria-hidden="true">
              {bandScale.map(({ item, width }) => (
                <span
                  key={item.key || item.name}
                  className="marksheet-band-scale-part"
                  style={{ flexGrow: width, background: item.color || "var(--muted)" }}
                  title={`${item.name}: ${item.phrase || ""}`}
                />
              ))}
            </div>
            <ul className="overview-metric-grid course-band-cards marksheet-band-cards">
              {bandRows.map((item) => (
                <li key={item.key || item.name}>
                  <div className="overview-metric-card course-band-card">
                    <span className="overview-metric-label">
                      {item.color ? <span className="band-swatch" style={{ background: item.color }} aria-hidden="true" /> : null}
                      {item.name}
                    </span>
                    <span className="overview-metric-hint">{item.phrase}</span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="meta">No performance bands are set yet.</p>
        )}
      </div>
      ) : (
      <>
      <ul className="overview-metric-grid marksheet-result-cards" aria-label="Result summary">
        <li>
          <div className="overview-metric-card">
            <span className="overview-metric-label">Students</span>
            <strong className="overview-metric-count">{detail.results.length}</strong>
            <span className="overview-metric-hint">On this sheet</span>
          </div>
        </li>
        <li>
          <div className="overview-metric-card">
            <span className="overview-metric-label">Scored</span>
            <strong className="overview-metric-count">{counts.scored}</strong>
            <span className="overview-metric-hint">With a mark</span>
          </div>
        </li>
        <li>
          <div className={`overview-metric-card${counts.absent ? " is-attention" : ""}`}>
            <span className="overview-metric-label">Absent</span>
            <strong className="overview-metric-count">{counts.absent}</strong>
            <span className="overview-metric-hint">Missing or absent</span>
          </div>
        </li>
        <li>
          <div className="overview-metric-card">
            <span className="overview-metric-label">Joined after</span>
            <strong className="overview-metric-count">{counts.exempt}</strong>
            <span className="overview-metric-hint">Exempt from this exam</span>
          </div>
        </li>
      </ul>
      <div className="marksheet-result-toolbar">
        <label className="result-search">Search students
          <input
            aria-label="Search students"
            value={resultQuery}
            placeholder="Name or ID"
            onChange={(event) => {
              setResultQuery(event.target.value);
              setResultPage(1);
            }}
          />
        </label>
        <Menu open={resultSortOpen} onOpenChange={setResultSortOpen} label="Sort" icon={<Icon name="sort" />}>
          {RESULT_SORT.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={resultSort === value}
              className={resultSort === value ? "is-active" : undefined}
              onClick={() => {
                setResultSort(value);
                setResultPage(1);
                setResultSortOpen(false);
              }}
            >
              {label}
            </button>
          ))}
        </Menu>
        <p className="meta marksheet-result-range" role="status">
          {visibleResults.length === 0
            ? (detail.results.length ? "No matches" : "No students")
            : `${pagedResults.from}–${pagedResults.to} of ${pagedResults.total}`}
        </p>
      </div>
      {editing && detail.status === "published" ? (
        <label>Reason for this revision<input value={reason} onChange={(event) => setReason(event.target.value)} required /></label>
      ) : null}
      {editing && changed.length ? (
        <div className="table-wrap">
          <table>
            <caption>Before and after</caption>
            <thead><tr><th>Student</th><th>Before</th><th>After</th></tr></thead>
            <tbody>
              {changed.map((result) => (
                <tr key={result.id}>
                  <td>{result.display_name || "Student"}</td>
                  <td>{result.score ?? "—"} · {resultStatusLabel(result.status)}</td>
                  <td>{drafts[result.id].status === "scored" ? drafts[result.id].score || "—" : "—"} · {resultStatusLabel(drafts[result.id].status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {detail.results.length === 0 ? <p>No students are on this marksheet yet.</p> : null}
      {detail.results.length > 0 && visibleResults.length === 0 ? <p>No students match this search.</p> : null}
      {pagedResults.items.length > 0 ? (
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Results on {detail.title}. Maximum {detail.maximum ?? "—"}, revision {detail.revision}.</caption>
            <thead><tr><th>Student</th><th>ID</th><th>Row</th><th>Status</th><th>Score</th><th>Previous</th><th>%</th><th>Band</th><th>Rank</th></tr></thead>
            <tbody>
              {pagedResults.items.map((result) => (
                <tr key={result.id}>
                  <td>{result.display_name || "Student"}</td>
                  <td>{result.student_code || "—"}</td>
                  <td>{result.source?.row ?? "—"}</td>
                  <td>
                    {editing ? (
                      <select aria-label={`Status for ${result.display_name || "student"}`} value={draftStatus(drafts[result.id]?.status || result.status)} onChange={(event) => updateDraft(result, { status: event.target.value })}>
                        <option value="scored">Scored</option>
                        <option value="absent">Absent</option>
                        <option value="exempt">Joined after exam</option>
                      </select>
                    ) : resultStatusLabel(result.status)}
                  </td>
                  <td>
                    {editing && draftStatus(drafts[result.id]?.status || result.status) === "scored" ? (
                      <input
                        aria-label={`Score for ${result.display_name || "student"}`}
                        aria-invalid={Boolean(scoreProblem(drafts[result.id], detail.maximum))}
                        className={scoreProblem(drafts[result.id], detail.maximum) ? "invalid" : undefined}
                        value={drafts[result.id]?.score ?? ""}
                        onChange={(event) => updateDraft(result, { score: event.target.value, status: event.target.value.trim() === "" ? "absent" : "scored" })}
                      />
                    ) : (editing ? "—" : result.score ?? "—")}
                    {editing && scoreProblem(drafts[result.id], detail.maximum) ? <span className="field-error">{scoreProblem(drafts[result.id], detail.maximum)}</span> : null}
                  </td>
                  <td>{result.previous_score ?? "—"}</td>
                  <td>{result.percentage == null ? "—" : result.percentage.toFixed(2)}</td>
                  <td>{result.band ? <BandMark band={result.band} name={result.band_name} place={result.band_place} color={result.band_color} /> : "—"}</td>
                  <td>{result.rank ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {!editing && pagedResults.total > 0 ? (
        <Pager
          from={pagedResults.from}
          to={pagedResults.to}
          total={pagedResults.total}
          page={pagedResults.page}
          pages={pagedResults.pages}
          onPage={(nextPage) => setResultPage(nextPage)}
        />
      ) : null}
      </>
      )}
      {panel === "metadata" ? (
        <StudentDialog title="Edit exam details" onClose={() => setPanel(null)}>
          <ExamMetadataEditForm
            examId={detail.exam_id || undefined}
            marksheetId={detail.id}
            courseId={detail.course_id || undefined}
            subjectId={detail.subject_id || undefined}
            initial={{
              title: detail.title || "",
              examDate: detail.exam_date || "",
              maximum: detail.maximum == null ? "" : String(detail.maximum),
              examKind: detail.exam_kind || "",
              syllabusItemIds: syllabusIds,
            }}
            locked={{
              branch: optionLabel("branch", detail.branch_id) || undefined,
              course: optionLabel("course", detail.course_id) || undefined,
              batch: (detail.batch_ids || []).map((id) => optionLabel("batch", id)).filter(Boolean).join(", ") || undefined,
              subject: optionLabel("subject", detail.subject_id) || undefined,
            }}
            canEditMaximum={canEditMaximum}
            onClose={() => setPanel(null)}
            onSaved={async () => {
              setPanel(null);
              notify("Exam details saved.");
              await reload();
            }}
          />
        </StudentDialog>
      ) : null}
      {panel === "student" ? (
        <StudentDialog title="Add a student" onClose={() => setPanel(null)}>
          <form onSubmit={async (event) => { if (await addStudent(event)) setPanel(null); }}>
            {(detail.available_students || []).length === 0 ? <p>Every enrolled student in this batch is already on the sheet.</p> : (
              <div className="form-grid">
                <label className="span-2">
                  Student
                  <select required value={studentId} autoFocus onChange={(event) => setStudentId(event.target.value)}>
                    <option value="">Choose</option>
                    {(detail.available_students || []).map((person) => (
                      <option key={person.id} value={person.id}>{person.student_code} · {person.display_name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Status
                  <select value={rowStatus} onChange={(event) => setRowStatus(event.target.value)}>
                    <option value="scored">Scored</option>
                    <option value="absent">Absent</option>
                    <option value="exempt">Joined after exam</option>
                  </select>
                </label>
                {rowStatus === "scored" ? <label>Score<input value={rowScore} onChange={(event) => setRowScore(event.target.value)} type="number" min="0" max={detail.maximum ?? undefined} step="0.01" required /></label> : null}
                {detail.status === "published" ? (
                  <label className="span-2">Reason for this revision<input value={reason} onChange={(event) => setReason(event.target.value)} required /></label>
                ) : null}
              </div>
            )}
            {error ? <p className="error" role="alert">{error}</p> : null}
            <div className="dialog-actions">
              <button type="button" className="text-button" onClick={() => setPanel(null)}>Cancel</button>
              {(detail.available_students || []).length ? (
                <button type="submit">Add to marksheet</button>
              ) : null}
            </div>
          </form>
        </StudentDialog>
      ) : null}
      {panel === "withdraw" ? (
        <StudentDialog title="Withdraw this marksheet" onClose={() => setPanel(null)}>
          <form onSubmit={async (event) => { if (await withdraw(event, detail)) setPanel(null); }}>
            <label>Reason<input name="reason" required autoFocus /></label>
            {error ? <p className="error" role="alert">{error}</p> : null}
            <div className="dialog-actions">
              <button type="button" className="text-button" onClick={() => setPanel(null)}>Cancel</button>
              <button type="submit" className="destructive">Withdraw</button>
            </div>
          </form>
        </StudentDialog>
      ) : null}
      {bandEditor ? (
        <SheetBands
          bands={detail.bands}
          fallback={detail.course_bands?.length ? detail.course_bands : defaults}
          onClose={() => setBandEditor(false)}
          onSaved={async (messageText) => {
            setBandEditor(false);
            notify(messageText);
            await reload();
          }}
        />
      ) : null}
    </RecordPage>
  );
}

function SheetBands({ bands, fallback, onClose, onSaved }: { bands?: Band[] | null; fallback: Band[] | null; onClose: () => void; onSaved: (message: string) => Promise<void> }) {
  const { marksheetId = "" } = useParams();
  const [rows, setRows] = useState(draftsFrom(bands?.length ? bands : fallback));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const ready = bandsReady(rows);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/marksheets/${marksheetId}`, { method: "PATCH", body: JSON.stringify({ bands: bandsPayload(rows) }) });
      await onSaved("These bands apply to this marksheet.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the bands.");
      setSaving(false);
    }
  }

  async function useSettings() {
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/marksheets/${marksheetId}`, { method: "PATCH", body: JSON.stringify({ bands: null }) });
      await onSaved("This marksheet follows the course bands when set, otherwise Settings.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the bands.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Bands for this marksheet" onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <p className="meta span-2">Scores on this marksheet use these bands. Leave them clear to follow the course bands when set, otherwise Settings. Totals that mix courses still use Settings.</p>
        <BandFields rows={rows} onChange={setRows} />
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="button" className="quiet" disabled={saving || !bands?.length} onClick={() => void useSettings()}>Use course or settings</button>
          <button type="submit" disabled={saving || !ready}>Save</button>
        </div>
      </form>
    </StudentDialog>
  );
}
