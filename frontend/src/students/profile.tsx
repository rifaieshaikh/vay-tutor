import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError, api } from "../api";
import { formatDisplayDate } from "../format";
import { notify } from "../notify";
import { optionFits } from "../filters";
import { AcademicRecord, EMPTY_RECORD } from "../records";
import { useUnsaved } from "../guard";
import { useRecordLabel } from "../orientation";
import { Icon, Menu, moveTab, requestDiscard, StudentDialog } from "../ui";
import { EDIT_SECTION_TITLE, StudentProfileEdit } from "./profileEdit";
import { StudentEnrollment, recordedDate, safeBatchWorkspace, safeStudentList } from "./links";
import { AddEnrollmentDialog, ArchiveDialog, EnrollmentDatesDialog, TransferDialog } from "./profileDialogs";
import {
  businessRows,
  enrollmentLine,
  enrollmentStateLabel,
  FactGrid,
  historyText,
  isCurrentEnrollment,
  Portrait,
  progressEnrollment,
  progressEnrollmentOptions,
  readSection,
} from "./profileHelpers";
import {
  ACADEMIC_ORDER,
  ADDRESS_ORDER,
  BusinessAnswer,
  CONTACT_ORDER,
  Conflict,
  CourseProfile,
  EMPTY_PROFILE,
  FormQuestion,
  HistoryEvent,
  PROFILE_FIELDS,
  ProfileValues,
  ProgressCard,
  RECORD_TABS,
  StudentDetail,
  StudentOptions,
  StudentTab,
  profileFrom,
} from "./profileTypes";
import { StudentProgressResults } from "./progressResults";
const EMPTY_REASONS: Record<string, string> = {
  enrollment: "This student is not enrolled in the selected branch, course, or batch.",
  filters: "No published results match these filters.",
  unpublished: "No published results yet.",
  restricted: "No authorized results are available for this student.",
};
const CHANGES: Record<string, string> = {
  "student.update": "Details",
  "student.photo": "Photo",
  "student.alias": "Previous name",
  "student.merge": "Merge",
  "enrollment.update": "Enrollment dates",
  "enrollment.create": "Enrollment",
  "enrollment.transfer": "Transfer",
  "student.archive": "Archive",
  "student.reactivate": "Reactivate",
  "catalog.correct": "Correction",
};

/** Deep links land on the list with the detail popup open. */
export function StudentPage() {
  const { studentId = "" } = useParams();
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  if (studentId) next.set("student", studentId);
  const search = next.toString();
  return <Navigate to={search ? `/students?${search}` : "/students"} replace />;
}

export function StudentDetailDialog({
  studentId,
  onClose,
  onMutated,
}: {
  studentId: string;
  onClose: () => void;
  onMutated?: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const branch = params.get("branch_id") || "";
  const course = params.get("course_id") || "";
  const batch = params.get("batch_id") || "";
  const scope = params.get("scope") || "";
  const tab = readSection(params.get("section"));
  const batchBack = safeBatchWorkspace(params.get("returnTo"));
  const listReturn = (() => {
    const next = new URLSearchParams(params);
    next.delete("student");
    next.delete("section");
    next.delete("edit");
    next.delete("scope");
    next.delete("returnTo");
    const search = next.toString();
    return search ? `/students?${search}` : "/students";
  })();
  const back = batchBack || safeStudentList(params.get("returnTo")) || listReturn;
  const [record, setRecord] = useState<StudentDetail | null>(null);
  const [loadedFor, setLoadedFor] = useState("");
  const [phase, setPhase] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [editSection, setEditSection] = useState<"personal" | "education" | "admissions">("personal");
  const [draft, setDraft] = useState<ProfileValues>(EMPTY_PROFILE);
  const [records, setRecords] = useState<AcademicRecord[]>([]);
  const [profiles, setProfiles] = useState<CourseProfile[]>([]);
  const [businessAnswers, setBusinessAnswers] = useState<BusinessAnswer[]>([]);
  const [businessQuestions, setBusinessQuestions] = useState<FormQuestion[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [aliasName, setAliasName] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [progress, setProgress] = useState<ProgressCard | null>(null);
  const [progressState, setProgressState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [progressError, setProgressError] = useState("");
  const [progressAttempt, setProgressAttempt] = useState(0);
  const [history, setHistory] = useState<HistoryEvent[]>([]);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [historyPermitted, setHistoryPermitted] = useState<boolean | null>(null);
  const [historyState, setHistoryState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [historyError, setHistoryError] = useState("");
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [dateTarget, setDateTarget] = useState<StudentEnrollment | null>(null);
  const [startedOn, setStartedOn] = useState("");
  const [endedOn, setEndedOn] = useState("");
  const [dateError, setDateError] = useState("");
  const [dateSaving, setDateSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [transferFrom, setTransferFrom] = useState<StudentEnrollment | null>(null);
  const [transferReason, setTransferReason] = useState("");
  const [transferPreview, setTransferPreview] = useState<{ source_batch: string; target_batch: string; source_ends_on: string; target_starts_on: string; overlap: string; results: string } | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveReason, setArchiveReason] = useState("");
  const [archiveError, setArchiveError] = useState("");
  const [archiveSaving, setArchiveSaving] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const transferKey = useRef("");
  const [options, setOptions] = useState<StudentOptions>({ branches: [], courses: [], batches: [] });
  const [addBranch, setAddBranch] = useState("");
  const [addCourse, setAddCourse] = useState("");
  const [addBatch, setAddBatch] = useState("");
  const [addStarted, setAddStarted] = useState("");
  const [addError, setAddError] = useState("");
  const [addSaving, setAddSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);
  const openedEdit = useRef("");

  if (loadedFor !== studentId) {
    setLoadedFor(studentId);
    setRecord(null);
    setPhase("loading");
    setLoadError("");
    setEditing(false);
    setDraft(EMPTY_PROFILE);
    setDirty(false);
    setSaveState("idle");
    setError("");
    setConflict(null);
    setAliasName("");
    setPhotoError("");
    setProgress(null);
    setProgressState("idle");
    setProgressError("");
    setProgressAttempt(0);
    setHistory([]);
    setHistoryPermitted(null);
    setHistoryState("idle");
    setHistoryError("");
    setHistoryAttempt(0);
    setDateTarget(null);
    setAdding(false);
    setTransferFrom(null);
    setTransferPreview(null);
    setArchiveOpen(false);
    setActionsOpen(false);
    openedEdit.current = "";
  }

  useEffect(() => {
    let active = true;
    setPhase("loading");
    api<StudentDetail>(`/api/v1/students/${studentId}/enrollments`)
      .then((result) => {
        if (!active) return;
        setRecord(result);
        setPhase("ready");
      })
      .catch((reason: ApiError) => {
        if (!active) return;
        setRecord(null);
        setPhase(reason.status === 403 || reason.status === 404 ? "unavailable" : "error");
        setLoadError(reason.message || "Could not load this student.");
      });
    return () => {
      active = false;
    };
  }, [studentId, attempt]);

  useEffect(() => {
    api<{ items: FormQuestion[] }>("/api/v1/form-questions?form=admission")
      .then((result) => setBusinessQuestions(result.items))
      .catch(() => setBusinessQuestions([]));
  }, [studentId]);

  useEffect(() => {
    if (params.get("edit") !== "1" || !record?.actions.edit || record.id !== studentId) return;
    if (openedEdit.current === studentId) return;
    openedEdit.current = studentId;
    const section = readSection(params.get("section"));
    const next = section === "education" || section === "admissions" ? section : "personal";
    setEditSection(next);
    setEditing(true);
    setDraft(profileFrom(record));
    setDirty(false);
    setConflict(null);
  }, [params, record, studentId]);

  useEffect(() => {
    if (!record || record.id !== studentId || !record.actions.card) return;
    const chosen = progressEnrollment(record.enrollments, branch, course, batch, scope);
    if (!chosen && record.enrollments.length === 0) {
      setProgress(null);
      setProgressState("ready");
      setProgressError("");
      return;
    }
    let active = true;
    setProgress(null);
    setProgressState("loading");
    setProgressError("");
    const search = new URLSearchParams();
    const scopedBranch = chosen?.branch_id || branch;
    const scopedCourse = chosen?.course_id || course;
    const scopedBatch = chosen?.batch_id || batch;
    if (scopedBranch) search.set("branch_id", scopedBranch);
    if (scopedCourse) search.set("course_id", scopedCourse);
    if (scopedBatch) search.set("batch_id", scopedBatch);
    const query = search.toString();
    api<ProgressCard>(`/api/v1/students/${studentId}/card${query ? `?${query}` : ""}`)
      .then((result) => {
        if (!active) return;
        setProgress(result);
        setProgressState("ready");
      })
      .catch((reason: Error) => {
        if (!active) return;
        setProgress(null);
        setProgressState("error");
        setProgressError(reason.message || "Could not load progress.");
      });
    return () => {
      active = false;
    };
  }, [studentId, record, branch, course, batch, scope, progressAttempt]);

  useEffect(() => {
    if (phase !== "ready" || !record || record.id !== studentId) return;
    let active = true;
    setHistory([]);
    setHistoryPermitted(null);
    setHistoryState("loading");
    setHistoryError("");
    api<{ permitted: boolean; truncated?: boolean; items: HistoryEvent[] }>(`/api/v1/students/${studentId}/history`)
      .then((result) => {
        if (!active) return;
        setHistoryPermitted(result.permitted);
        setHistory(result.permitted ? result.items : []);
        setHistoryTruncated(Boolean(result.permitted && result.truncated));
        setHistoryState("ready");
      })
      .catch((reason: Error) => {
        if (!active) return;
        setHistoryState("error");
        setHistoryError(reason.message || "Could not load history.");
      });
    return () => {
      active = false;
    };
  }, [studentId, phase, record, historyAttempt]);

  useUnsaved(editing && dirty);
  useRecordLabel(record && record.id === studentId ? record.display_name : "");

  useEffect(() => {
    if (editing) nameRef.current?.focus();
  }, [editing]);

  function discardPrompt() {
    return requestDiscard(editing && dirty);
  }

  function closeEditor() {
    setEditing(false);
    setDirty(false);
    setConflict(null);
    setError("");
    setSaveState("idle");
    setAliasName("");
    setPhotoError("");
    if (params.get("edit") === "1") {
      const query = new URLSearchParams(params);
      query.delete("edit");
      setParams(query, { replace: true });
    }
  }

  function chooseTab(next: StudentTab) {
    void selectTab(next);
  }

  async function selectTab(next: StudentTab) {
    if (next === tab) return;
    if (!(await discardPrompt())) return;
    if (editing) closeEditor();
    const query = new URLSearchParams(params);
    if (next === "personal") query.delete("section");
    else query.set("section", next);
    setParams(query);
  }

  function chooseScope(id: string) {
    const query = new URLSearchParams(params);
    if (id) query.set("scope", id);
    else query.delete("scope");
    setParams(query);
  }

  function change(key: keyof ProfileValues) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      const value = event.target.value;
      setDraft((current) => ({ ...current, [key]: value }));
      setDirty(true);
      setSaveState("idle");
    };
  }

  function markDirty() {
    setDirty(true);
    setSaveState("idle");
  }

  function startEdit(section: "personal" | "education" | "admissions" = "personal") {
    if (!record?.actions.edit) return;
    openedEdit.current = studentId;
    setEditSection(section);
    setDraft(profileFrom(record));
    setRecords(record.academic_records?.length ? record.academic_records.map((item) => ({ ...item })) : [{ ...EMPTY_RECORD }]);
    setProfiles((record.course_profiles || []).map((item) => ({ ...item, answers: item.answers.map((answer) => ({ ...answer })) })));
    setBusinessAnswers((record.business_answers || []).map((item) => ({ ...item })));
    setDirty(false);
    setConflict(null);
    setError("");
    setSaveState("idle");
    setPhotoError("");
    setEditing(true);
  }

  function cancelEdit() {
    void (async () => {
      if (!(await discardPrompt())) return;
      closeEditor();
    })();
  }

  async function reload() {
    const refreshed = await api<StudentDetail>(`/api/v1/students/${studentId}/enrollments`);
    setRecord(refreshed);
    setPhase("ready");
    onMutated?.();
    return refreshed;
  }

  function savedProfile(details: Record<string, string>, fallback: ProfileValues): ProfileValues {
    const next = { ...fallback, display_name: details.current_display_name ?? fallback.display_name };
    for (const [key] of PROFILE_FIELDS) {
      const value = details[`current_${key}`];
      if (value !== undefined) next[key] = value;
    }
    return next;
  }

  function applySaved(current: ProfileValues, version: number) {
    if (!record) return;
    const next = { ...record, display_name: current.display_name || record.display_name, edit_version: version };
    for (const [key] of PROFILE_FIELDS) next[key] = current[key] || null;
    setRecord(next);
  }

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || savingRef.current) return;
    const displayName = draft.display_name.trim();
    if (!displayName) {
      setError("Enter the student's name.");
      setSaveState("error");
      return;
    }
    savingRef.current = true;
    setSaveState("saving");
    setError("");
    const fields = tab === "personal" ? [...CONTACT_ORDER, ...ADDRESS_ORDER] : [];
    const body: Record<string, unknown> = { display_name: displayName, edit_version: record.edit_version };
    for (const key of fields) body[key] = draft[key];
    if (tab === "education" || tab === "admissions") {
      body.academic_records = records;
      body.course_profiles = profiles.map((item) => ({
        course_id: item.course_id,
        answers: item.answers.map((answer) => ({ question_id: answer.question_id, value: answer.value })),
      }));
      body.business_answers = businessQuestions.map((item) => ({
        question_id: item.id,
        value: businessAnswers.find((answer) => answer.question_id === item.id)?.value || "",
      })).concat(businessAnswers.filter((answer) => !businessQuestions.some((item) => item.id === answer.question_id)));
    }
    try {
      await api(`/api/v1/students/${record.id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setDirty(false);
      setConflict(null);
      setSaveState("saved");
      notify(`Saved ${displayName}.`);
      closeEditor();
      await reload();
    } catch (reason) {
      setSaveState("error");
      if (reason instanceof ApiError && reason.status === 409 && reason.code === "student.conflict") {
        const version = Number(reason.details.edit_version);
        const current = savedProfile(reason.details, draft);
        const nextVersion = Number.isFinite(version) ? version : record.edit_version;
        setConflict({ proposed: { ...draft, display_name: displayName }, current, version: nextVersion });
        applySaved(current, nextVersion);
        setDirty(true);
        setError("Someone else saved this student. Your details are still here.");
        return;
      }
      setError(reason instanceof Error ? reason.message : "Could not save the student.");
    } finally {
      savingRef.current = false;
    }
  }

  function useSavedDetails() {
    if (!conflict) return;
    setDraft(conflict.current);
    setDirty(false);
    setConflict(null);
    setError("");
    setSaveState("idle");
  }

  async function uploadPhoto(file: File) {
    if (!record) return;
    setPhotoError("");
    const body = new FormData();
    body.append("photo", file);
    try {
      await api(`/api/v1/students/${record.id}/photo`, { method: "POST", body });
      await reload();
    } catch (reason) {
      setPhotoError(reason instanceof Error ? reason.message : "Could not save the photo.");
    }
  }

  async function removePhoto() {
    if (!record) return;
    setPhotoError("");
    try {
      await api(`/api/v1/students/${record.id}/photo`, { method: "DELETE" });
      await reload();
    } catch (reason) {
      setPhotoError(reason instanceof Error ? reason.message : "Could not remove the photo.");
    }
  }

  async function addAlias(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || !aliasName.trim()) return;
    setPhotoError("");
    setError("");
    try {
      await api(`/api/v1/students/${record.id}/aliases`, {
        method: "POST",
        body: JSON.stringify({ display_name: aliasName.trim() }),
      });
      setAliasName("");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add that name.");
    }
  }

  async function removeAlias(aliasId: string) {
    if (!record) return;
    setError("");
    try {
      await api(`/api/v1/students/${record.id}/aliases/${aliasId}`, { method: "DELETE" });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove that name.");
    }
  }

  function openDates(item: StudentEnrollment) {
    setDateTarget(item);
    setStartedOn(item.started_on || "");
    setEndedOn(item.ended_on || "");
    setDateError("");
  }

  async function saveDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || !dateTarget?.id || dateSaving) return;
    setDateSaving(true);
    setDateError("");
    try {
      await api(`/api/v1/students/${record.id}/enrollments/${dateTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ started_on: startedOn, ended_on: endedOn }),
      });
      setDateTarget(null);
      await reload();
    } catch (reason) {
      setDateError(reason instanceof Error ? reason.message : "Could not save these dates.");
    } finally {
      setDateSaving(false);
    }
  }

  function openAdd() {
    setAdding(true);
    setAddBranch("");
    setAddCourse("");
    setAddBatch("");
    setAddStarted("");
    setAddError("");
    api<StudentOptions>("/api/v1/students/options?manage=true").then(setOptions).catch((reason: Error) => setAddError(reason.message));
  }

  function chooseAdd(field: "branch_id" | "course_id" | "batch_id", value: string) {
    setTransferPreview(null);
    if (field === "branch_id") {
      setAddBranch(value);
      setAddCourse("");
      setAddBatch("");
    } else if (field === "course_id") {
      setAddCourse(value);
      setAddBatch("");
    } else {
      setAddBatch(value);
    }
  }

  async function saveEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || addSaving) return;
    if (!addBranch || !addCourse || !addBatch) {
      setAddError("Choose a branch, course, and batch.");
      return;
    }
    setAddSaving(true);
    setAddError("");
    try {
      await api(`/api/v1/students/${record.id}/enrollments`, {
        method: "POST",
        body: JSON.stringify({ branch_id: addBranch, course_id: addCourse, batch_id: addBatch, started_on: addStarted }),
      });
      setAdding(false);
      await reload();
    } catch (reason) {
      setAddError(reason instanceof Error ? reason.message : "Could not add this enrollment.");
    } finally {
      setAddSaving(false);
    }
  }

  function openTransfer(item: StudentEnrollment) {
    setTransferFrom(item);
    setAddBranch("");
    setAddCourse("");
    setAddBatch("");
    setAddStarted("");
    setTransferReason("");
    setTransferPreview(null);
    setAddError("");
    transferKey.current = crypto.randomUUID();
    api<StudentOptions>("/api/v1/students/options?manage=true").then(setOptions).catch((reason: Error) => setAddError(reason.message));
  }

  function transferBody() {
    return {
      from_enrollment_id: transferFrom?.id,
      branch_id: addBranch,
      course_id: addCourse,
      batch_id: addBatch,
      on: addStarted,
      reason: transferReason.trim(),
    };
  }

  async function previewTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || !transferFrom?.id || addSaving) return;
    if (!addBranch || !addCourse || !addBatch) {
      setAddError("Choose a branch, course, and batch.");
      return;
    }
    if (!transferReason.trim()) {
      setAddError("Enter a reason for the transfer.");
      return;
    }
    setAddSaving(true);
    setAddError("");
    try {
      const result = await api<NonNullable<typeof transferPreview>>(`/api/v1/students/${record.id}/transfers/preview`, {
        method: "POST",
        body: JSON.stringify(transferBody()),
      });
      setTransferPreview(result);
    } catch (reason) {
      setTransferPreview(null);
      setAddError(reason instanceof Error ? reason.message : "Could not preview this transfer.");
    } finally {
      setAddSaving(false);
    }
  }

  async function saveTransfer() {
    if (!record || !transferFrom?.id || !transferPreview || addSaving) return;
    setAddSaving(true);
    setAddError("");
    try {
      await api(`/api/v1/students/${record.id}/transfers`, {
        method: "POST",
        body: JSON.stringify(transferBody()),
        headers: { "Idempotency-Key": transferKey.current },
      });
      setTransferFrom(null);
      setTransferPreview(null);
      notify("Transferred. Results stay on the previous batch.");
      await reload();
    } catch (reason) {
      setAddError(reason instanceof Error ? reason.message : "Could not transfer this enrollment.");
    } finally {
      setAddSaving(false);
    }
  }

  async function saveArchive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || archiveSaving) return;
    if (!archiveReason.trim()) {
      setArchiveError("Enter a reason.");
      return;
    }
    setArchiveSaving(true);
    setArchiveError("");
    try {
      await api(`/api/v1/students/${record.id}/archive`, {
        method: "POST",
        body: JSON.stringify({ archived: !record.archived, reason: archiveReason.trim() }),
      });
      setArchiveOpen(false);
      notify(record.archived ? "Reactivated. Enrollments were left as they were." : "Archived. Enrollments and results were left as they were.");
      await reload();
    } catch (reason) {
      setArchiveError(reason instanceof Error ? reason.message : "Could not update this student.");
    } finally {
      setArchiveSaving(false);
    }
  }

  function contextHref(path: string, enrollment?: StudentEnrollment) {
    const next = new URLSearchParams();
    const branchId = enrollment?.branch_id || branch;
    const courseId = enrollment?.course_id || course;
    const batchId = enrollment?.batch_id || batch;
    if (branchId) next.set("branch_id", branchId);
    if (courseId) next.set("course_id", courseId);
    if (batchId) next.set("batch_id", batchId);
    next.set("returnTo", back);
    const search = next.toString();
    return search ? `${path}?${search}` : path;
  }

  function cardHref(enrollment?: StudentEnrollment) {
    const next = new URLSearchParams();
    next.set("student", studentId);
    const branchId = enrollment?.branch_id || branch;
    const courseId = enrollment?.course_id || course;
    const batchId = enrollment?.batch_id || batch;
    if (branchId) next.set("branch_id", branchId);
    if (courseId) next.set("course_id", courseId);
    if (batchId) next.set("batch_id", batchId);
    next.set("returnTo", back);
    return `/cards?${next.toString()}`;
  }

  const shown = record && record.id === studentId ? record : null;
  const storedBusiness = shown ? businessRows(shown.business_answers || [], businessQuestions) : [];
  const profileBusiness = storedBusiness.filter((answer) => businessQuestions.some((item) => item.id === answer.question_id && item.on_profile));
  const admissionBusiness = storedBusiness.filter((answer) => !profileBusiness.some((item) => item.question_id === answer.question_id));
  const chips = shown ? [
    branch ? shown.enrollments.find((item) => item.branch_id === branch)?.branch_name || "" : "",
    course ? shown.enrollments.find((item) => item.course_id === course)?.course_name || "" : "",
    batch ? shown.enrollments.find((item) => item.batch_id === batch)?.batch_name || "" : "",
  ].filter(Boolean) : [];
  const addFilters = { branch_id: addBranch, course_id: addCourse, batch_id: addBatch };
  const addCourses = options.courses.filter((item) => optionFits(item, addFilters));
  const enrolledBatches = new Set(shown?.enrollments.map((item) => item.batch_id) || []);
  const addBatches = options.batches.filter((item) => optionFits(item, addFilters) && !enrolledBatches.has(item.id));
  const visibleTab = (!params.get("section") || tab === "overview" || (tab === "history" && historyPermitted === false))
    ? "personal"
    : tab;
  const editedFields = editSection === "personal" ? [...CONTACT_ORDER, ...ADDRESS_ORDER] : ACADEMIC_ORDER;
  const recordTabs: StudentTab[] = RECORD_TABS.filter((item) => {
    if (item === "overview") return false;
    if (item === "history") return Boolean(historyPermitted);
    if (item === "progress") return Boolean(shown?.actions.card);
    return true;
  });
  const progressOptions = shown ? progressEnrollmentOptions(shown.enrollments) : [];
  const progressChoice = shown ? progressEnrollment(shown.enrollments, branch, course, batch, scope) : null;
  const currentRows = shown ? shown.enrollments.filter(isCurrentEnrollment) : [];
  const historicalRows = shown ? shown.enrollments.filter((item) => !isCurrentEnrollment(item)) : [];

  const title = shown?.display_name || (phase === "loading" ? "Student" : "Student not found");
  const showActions = Boolean(shown && (
    shown.actions.edit
    || shown.actions.enroll
    || shown.actions.card
    || shown.actions.archive
  ));
  const sortedHistory = [...history].sort((left, right) => {
    const byDate = (right.at || "").slice(0, 10).localeCompare((left.at || "").slice(0, 10));
    return byDate || (right.id || "").localeCompare(left.id || "");
  });

  return (
    <StudentDialog title={title} onClose={onClose}>
      <div className="student-detail-dialog" aria-busy={phase === "loading"}>
        {phase === "loading" ? <p role="status">Loading this student…</p> : null}
        {phase === "unavailable" ? (
          <>
            <p role="alert">{loadError || "This student is not available."}</p>
            <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
          </>
        ) : null}
        {phase === "error" ? (
          <>
            <p className="error" role="alert">{loadError || "Could not load this student."}</p>
            <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
          </>
        ) : null}
        {shown ? (
          <>
            <div className="student-detail-top">
              <div className="student-detail-identity">
                <Portrait name={shown.display_name} studentId={shown.id} photoId={shown.photo_id} />
                <div className="student-detail-lead">
                  <p className="student-detail-code">
                    <span>{shown.student_code || "No student ID"}</span>
                    <span className={shown.archived ? "status-pill is-archived" : "status-pill is-active"}>
                      {shown.archived ? "Archived" : "Active"}
                    </span>
                  </p>
                  <p className="student-detail-enrollment">
                    {currentRows.length ? enrollmentLine(currentRows[0]) : "No current enrollment"}
                    {currentRows.length > 1 ? ` · +${currentRows.length - 1} more` : ""}
                  </p>
                  {shown.aliases.length ? (
                    <p className="meta">Also known as {shown.aliases.map((item) => item.display_name).join(", ")}</p>
                  ) : null}
                  {chips.length ? <p className="context-chips">{chips.map((label) => <span key={label} className="chip">{label}</span>)}</p> : null}
                </div>
              </div>
              {showActions ? (
                <div className="enquiry-detail-toolbar">
                  <Menu
                    open={actionsOpen}
                    onOpenChange={setActionsOpen}
                    label="Actions"
                    variant="actions"
                    align="end"
                    actions
                  >
                    {shown.actions.edit ? (
                      <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); startEdit("personal"); }}>
                        <Icon name="edit" />
                        <span className="register-bar-action-copy">
                          <strong>Edit personal details</strong>
                          <span>Name, contact, and address</span>
                        </span>
                      </button>
                    ) : null}
                    {shown.actions.edit ? (
                      <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); startEdit("education"); }}>
                        <Icon name="edit" />
                        <span className="register-bar-action-copy">
                          <strong>Edit education</strong>
                          <span>Previous qualifications</span>
                        </span>
                      </button>
                    ) : null}
                    {shown.actions.edit ? (
                      <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); startEdit("admissions"); }}>
                        <Icon name="edit" />
                        <span className="register-bar-action-copy">
                          <strong>Edit admission answers</strong>
                          <span>Business and course answers</span>
                        </span>
                      </button>
                    ) : null}
                    {shown.actions.enroll ? (
                      <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); openAdd(); }}>
                        <Icon name="add" />
                        <span className="register-bar-action-copy">
                          <strong>Add enrollment</strong>
                          <span>Place the student in a batch</span>
                        </span>
                      </button>
                    ) : null}
                    {shown.actions.card ? (
                      <Link role="menuitem" to={cardHref()} onClick={() => { setActionsOpen(false); onClose(); }}>
                        <Icon name="view" />
                        <span className="register-bar-action-copy">
                          <strong>Progress card</strong>
                          <span>Open published results card</span>
                        </span>
                      </Link>
                    ) : null}
                    {shown.actions.archive ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setActionsOpen(false); setArchiveReason(""); setArchiveError(""); setArchiveOpen(true); }}
                      >
                        <Icon name={shown.archived ? "add" : "clear"} />
                        <span className="register-bar-action-copy">
                          <strong>{shown.archived ? "Reactivate student" : "Archive student"}</strong>
                          <span>{shown.archived ? "Restore to the active register" : "Hide from the active register"}</span>
                        </span>
                      </button>
                    ) : null}
                  </Menu>
                </div>
              ) : null}
            </div>
            <>
                <div className="page-tabs" role="tablist" aria-label="Student sections" onKeyDown={(event) => moveTab(event, recordTabs, visibleTab, chooseTab)}>
                  <button type="button" role="tab" id="student-tab-personal" aria-controls="student-panel-personal" aria-selected={visibleTab === "personal"} onClick={() => chooseTab("personal")}>Personal</button>
                  <button type="button" role="tab" id="student-tab-education" aria-controls="student-panel-education" aria-selected={visibleTab === "education"} onClick={() => chooseTab("education")}>Education</button>
                  <button type="button" role="tab" id="student-tab-enrollments" aria-controls="student-panel-enrollments" aria-selected={visibleTab === "enrollments"} onClick={() => chooseTab("enrollments")}>Enrollments</button>
                  {shown.actions.card ? <button type="button" role="tab" id="student-tab-progress" aria-controls="student-panel-progress" aria-selected={visibleTab === "progress"} onClick={() => chooseTab("progress")}>Progress</button> : null}
                  <button type="button" role="tab" id="student-tab-admissions" aria-controls="student-panel-admissions" aria-selected={visibleTab === "admissions"} onClick={() => chooseTab("admissions")}>Admissions</button>
                  {historyPermitted ? <button type="button" role="tab" id="student-tab-history" aria-controls="student-panel-history" aria-selected={visibleTab === "history"} onClick={() => chooseTab("history")}>Activity</button> : null}
                </div>
                <div className="student-detail-body">
                  {visibleTab === "personal" ? (
                    <div role="tabpanel" id="student-panel-personal" aria-labelledby="student-tab-personal">
                      <div className="student-section-head">
                        <h2>Personal</h2>
                        {shown.actions.edit ? <button type="button" className="quiet" onClick={() => startEdit("personal")}>Edit</button> : null}
                      </div>
                      {shown.actions.contact === false ? (
                        <p className="meta">Contact and address are available to staff who manage this student.</p>
                      ) : null}
                      <FactGrid
                        order={shown.actions.contact === false ? ["date_of_birth", "gender", "blood_group"] : ["phone", "email", "date_of_birth", "gender", "blood_group", "guardian_phone", "guardian_name", "notes"]}
                        values={shown}
                      />
                      {shown.actions.contact !== false ? (
                        <>
                          <h3 className="student-subhead">Address</h3>
                          <FactGrid order={ADDRESS_ORDER} values={shown} />
                        </>
                      ) : null}
                      {profileBusiness.length ? (
                        <>
                          <h3 className="student-subhead">Profile answers</h3>
                          <dl className="facts">
                            {profileBusiness.map((answer) => (
                              <div key={answer.question_id} className="span-2">
                                <dt>{answer.label || "Question"}</dt>
                                <dd className={answer.value ? undefined : "is-empty"}>{answer.value || "Not recorded"}</dd>
                              </div>
                            ))}
                          </dl>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                  {visibleTab === "education" ? (
                    <div role="tabpanel" id="student-panel-education" aria-labelledby="student-tab-education">
                      <div className="student-section-head">
                        <h2>Previous education</h2>
                        {shown.actions.edit ? <button type="button" className="quiet" onClick={() => startEdit("education")}>Edit</button> : null}
                      </div>
                      {(shown.academic_records || []).length === 0 ? <p className="meta">No academic records yet.</p> : (
                        <ul className="student-enrollment-list">
                          {shown.academic_records.map((item, index) => (
                            <li key={`${item.qualification}-${index}`}>
                              <div className="student-enrollment-copy">
                                <strong>{item.qualification || "Qualification not recorded"}</strong>
                                <span className="meta">
                                  {[item.stream, item.institution, item.mark ? `Mark ${item.mark}` : "", item.year_of_passing, item.board].filter(Boolean).join(" · ") || "Details not recorded"}
                                </span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}
                  {visibleTab === "enrollments" ? (
                    <div role="tabpanel" id="student-panel-enrollments" aria-labelledby="student-tab-enrollments">
                      <div className="student-section-head">
                        <h2>Enrollments</h2>
                        {shown.actions.enroll ? <button type="button" className="quiet" onClick={openAdd}>Add</button> : null}
                      </div>
                      <h3 className="student-subhead">Current</h3>
                      {currentRows.length === 0 ? <p className="meta">No current enrollment.</p> : (
                        <ul className="student-enrollment-list">
                          {currentRows.map((item) => (
                            <li key={item.id || `${item.branch_id}-${item.batch_id}`}>
                              <div className="student-enrollment-copy">
                                <strong>{enrollmentLine(item)}</strong>
                                <span className="meta">
                                  <span className="status-pill is-active">{enrollmentStateLabel(item)}</span>
                                  {` · ${recordedDate(item.started_on)} – ${recordedDate(item.ended_on)}`}
                                </span>
                              </div>
                              <div className="row-actions">
                                {item.manage ? <button type="button" className="quiet" onClick={() => openDates(item)}>Dates</button> : null}
                                {item.manage && item.status !== "historical" ? <button type="button" className="quiet" onClick={() => openTransfer(item)}>Transfer</button> : null}
                                {shown.actions.card ? <Link className="quiet" to={cardHref(item)} onClick={onClose}>Card</Link> : null}
                                <Link className="quiet" to={contextHref("/marksheets", item)} onClick={onClose}>Marksheets</Link>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                      <h3 className="student-subhead">History</h3>
                      {historicalRows.length === 0 ? <p className="meta">No historical enrollments.</p> : (
                        <ul className="student-enrollment-list">
                          {historicalRows.map((item) => (
                            <li key={item.id || `${item.branch_id}-${item.batch_id}`}>
                              <div className="student-enrollment-copy">
                                <strong>{enrollmentLine(item)}</strong>
                                <span className="meta">
                                  <span className="status-pill is-historical">{enrollmentStateLabel(item)}</span>
                                  {` · ${recordedDate(item.started_on)} – ${recordedDate(item.ended_on)}`}
                                </span>
                              </div>
                              <div className="row-actions">
                                {item.manage ? <button type="button" className="quiet" onClick={() => openDates(item)}>Dates</button> : null}
                                {shown.actions.card ? <Link className="quiet" to={cardHref(item)} onClick={onClose}>Card</Link> : null}
                                <Link className="quiet" to={contextHref("/marksheets", item)} onClick={onClose}>Marksheets</Link>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}
                  {visibleTab === "progress" && shown.actions.card ? (
                    <div role="tabpanel" id="student-panel-progress" aria-labelledby="student-tab-progress">
                      <div className="student-section-head">
                        <h2>Progress</h2>
                        {progressChoice ? (
                          <Link className="quiet" to={cardHref(progressChoice)} onClick={onClose}>Progress card</Link>
                        ) : null}
                      </div>
                      {progressOptions.length === 0 ? (
                        <p className="meta">No enrollments to report progress for.</p>
                      ) : (
                        <>
                          <label className="student-progress-enrollment">
                            Enrollment
                            {progressOptions.length > 1 ? (
                              <select
                                aria-label="Enrollment for progress"
                                value={progressChoice?.id || progressChoice?.batch_id || ""}
                                onChange={(event) => {
                                  const chosen = progressOptions.find((item) => item.id === event.target.value || item.batch_id === event.target.value);
                                  chooseScope(chosen?.id || "");
                                }}
                              >
                                {progressOptions.map((item) => (
                                  <option key={item.id || item.batch_id} value={item.id || item.batch_id}>
                                    {enrollmentLine(item)}{isCurrentEnrollment(item) ? " · Current" : ""}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="meta">{enrollmentLine(progressChoice || progressOptions[0])}</span>
                            )}
                          </label>
                          {progressState === "loading" ? <p role="status">Loading progress…</p> : null}
                          {progressState === "error" ? (
                            <>
                              <p className="error" role="alert">{progressError}</p>
                              <button type="button" className="quiet" onClick={() => setProgressAttempt((value) => value + 1)}>Retry</button>
                            </>
                          ) : null}
                          {progress && progressState === "ready" ? (
                            progress.empty_reason ? <p className="meta">{EMPTY_REASONS[progress.empty_reason] || "Nothing matches this report."}</p> : (
                              <StudentProgressResults
                                card={progress}
                                marksheetHref={(marksheetId) => contextHref(`/marksheets/${marksheetId}`, progressChoice || undefined)}
                                onNavigate={onClose}
                              />
                            )
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                  {visibleTab === "admissions" ? (
                    <div role="tabpanel" id="student-panel-admissions" aria-labelledby="student-tab-admissions">
                      <div className="student-section-head">
                        <h2>Admissions</h2>
                        {shown.actions.edit ? <button type="button" className="quiet" onClick={() => startEdit("admissions")}>Edit</button> : null}
                      </div>
                      {(shown.admissions || []).length === 0 && !admissionBusiness.length && !(shown.course_profiles || []).length ? (
                        <p className="meta">No linked admissions.</p>
                      ) : null}
                      {(shown.admissions || []).length ? (
                        <ul className="student-enrollment-list">
                          {(shown.admissions || []).map((item) => (
                            <li key={item.id}>
                              <div className="student-enrollment-copy">
                                <strong>
                                  <Link to={`/students/admissions?admission=${item.id}`} onClick={onClose}>{item.course_name || "Admission"}</Link>
                                </strong>
                                {item.enquiry_id ? (
                                  <span className="meta">
                                    <Link to={`/students/enquiries?enquiry=${item.enquiry_id}`} onClick={onClose}>Open enquiry</Link>
                                  </span>
                                ) : null}
                              </div>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {admissionBusiness.length ? (
                        <>
                          <h3 className="student-subhead">Admission answers</h3>
                          <dl className="facts">
                            {admissionBusiness.map((answer) => (
                              <div key={answer.question_id} className="span-2">
                                <dt>{answer.label || "Question"}</dt>
                                <dd className={answer.value ? undefined : "is-empty"}>{answer.value || "Not recorded"}</dd>
                              </div>
                            ))}
                          </dl>
                        </>
                      ) : null}
                      {(shown.course_profiles || []).map((profile) => (
                        <div key={profile.course_id}>
                          <h3 className="student-subhead">{profile.course_name || "Course"}</h3>
                          <dl className="facts">
                            {profile.answers.map((answer) => (
                              <div key={answer.question_id} className="span-2">
                                <dt>{answer.label || "Answer"}</dt>
                                <dd className={answer.value ? undefined : "is-empty"}>{answer.value || "Not recorded"}</dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {visibleTab === "history" ? (
                    <div role="tabpanel" id="student-panel-history" aria-labelledby="student-tab-history" className="enquiry-activity">
                      <h2 id="student-activity">
                        Activity
                        {sortedHistory.length ? <span className="meta">{sortedHistory.length}</span> : null}
                      </h2>
                      {historyState === "error" ? (
                        <>
                          <p className="error" role="alert">{historyError}</p>
                          <button type="button" className="quiet" onClick={() => setHistoryAttempt((value) => value + 1)}>Retry</button>
                        </>
                      ) : null}
                      {historyState === "loading" ? <p role="status">Loading activity…</p> : null}
                      {sortedHistory.length === 0 && historyState === "ready" ? <p className="meta">No recorded changes for this student.</p> : null}
                      {historyTruncated ? <p className="meta">Older changes are not listed here.</p> : null}
                      {sortedHistory.length > 0 ? (
                        <ol className="activity-feed">
                          {sortedHistory.map((item) => {
                            const before = item.before ? historyText(item.before) : "";
                            const after = item.after ? historyText(item.after) : "";
                            const detail = [before ? `Before: ${before}` : "", after ? `After: ${after}` : ""].filter(Boolean).join("\n");
                            return (
                              <li key={item.id} data-kind={item.action || "activity"}>
                                <span className="activity-feed-mark" aria-hidden="true" />
                                <div className="activity-feed-body">
                                  <div className="activity-feed-head">
                                    <span className="meta activity-feed-when">
                                      {formatDisplayDate(item.at)}
                                      {item.actor_name ? ` · ${item.actor_name}` : ""}
                                    </span>
                                    <strong>{CHANGES[item.action] || "Change"}</strong>
                                  </div>
                                  {detail ? <p className="activity-feed-note">{detail}</p> : null}
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </>
            {editing ? (
              <StudentDialog title={EDIT_SECTION_TITLE[editSection]} dirty={dirty} onClose={closeEditor}>
                <div className="student-edit-dialog">
                  <StudentProfileEdit
                    section={editSection}
                    hideHeading
                    student={shown}
                    draft={draft}
                    records={records}
                    profiles={profiles}
                    businessAnswers={businessAnswers}
                    businessQuestions={businessQuestions}
                    conflict={conflict}
                    error={error}
                    saveState={saveState}
                    photoError={photoError}
                    aliasName={aliasName}
                    editedFields={editedFields}
                    nameRef={nameRef}
                    photoRef={photoRef}
                    onChange={change}
                    onCancel={cancelEdit}
                    onSave={saveName}
                    onUseSavedDetails={useSavedDetails}
                    onUploadPhoto={uploadPhoto}
                    onRemovePhoto={removePhoto}
                    onAliasNameChange={setAliasName}
                    onAddAlias={addAlias}
                    onRemoveAlias={removeAlias}
                    setRecords={setRecords}
                    setProfiles={setProfiles}
                    setBusinessAnswers={setBusinessAnswers}
                    markDirty={markDirty}
                  />
                </div>
              </StudentDialog>
            ) : null}
            {dateTarget ? (
              <EnrollmentDatesDialog
                target={dateTarget}
                startedOn={startedOn}
                setStartedOn={setStartedOn}
                endedOn={endedOn}
                setEndedOn={setEndedOn}
                error={dateError}
                saving={dateSaving}
                onClose={() => setDateTarget(null)}
                onSubmit={saveDates}
              />
            ) : null}
            {transferFrom ? (
              <TransferDialog
                transferFrom={transferFrom}
                options={options}
                addBranch={addBranch}
                addCourses={addCourses}
                addBatches={addBatches}
                addCourse={addCourse}
                addBatch={addBatch}
                addStarted={addStarted}
                setAddStarted={setAddStarted}
                transferReason={transferReason}
                setTransferReason={setTransferReason}
                transferPreview={transferPreview}
                setTransferPreview={setTransferPreview}
                addError={addError}
                addSaving={addSaving}
                chooseAdd={chooseAdd}
                onClose={() => setTransferFrom(null)}
                onPreview={previewTransfer}
                onConfirm={saveTransfer}
              />
            ) : null}
            {archiveOpen ? (
              <ArchiveDialog
                shown={shown}
                archiveReason={archiveReason}
                setArchiveReason={setArchiveReason}
                archiveError={archiveError}
                archiveSaving={archiveSaving}
                onClose={() => setArchiveOpen(false)}
                onSubmit={saveArchive}
              />
            ) : null}
            {adding ? (
              <AddEnrollmentDialog
                options={options}
                addBranch={addBranch}
                addCourses={addCourses}
                addBatches={addBatches}
                addCourse={addCourse}
                addBatch={addBatch}
                addStarted={addStarted}
                setAddStarted={setAddStarted}
                addError={addError}
                addSaving={addSaving}
                chooseAdd={chooseAdd}
                onClose={() => setAdding(false)}
                onSubmit={saveEnrollment}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </StudentDialog>
  );
}

