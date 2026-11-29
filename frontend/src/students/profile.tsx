import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ApiError, api } from "../api";
import { notify } from "../notify";
import { Option, optionFits } from "../filters";
import { BandMark } from "../bands";
import { AcademicRecord, BLOOD_GROUPS, EMPTY_RECORD, GENDERS } from "../records";
import { QuestionControl } from "../admissions/questions";
import { useUnsaved } from "../guard";
import { useRecordLabel } from "../orientation";
import { confirmDiscard, moveTab, StudentDialog as Dialog } from "../ui";
import { StudentEnrollment, recordedDate, recordedName, safeBatchWorkspace, safeStudentList } from "./links";
type CourseProfile = { course_id: string; course_name: string; answers: { question_id: string; label?: string; value: string; answer_type?: string; choices?: string[] }[] };
type BusinessAnswer = { question_id: string; label?: string; value: string };
type FormQuestion = { id: string; label: string; answer_type: string; choices: string[]; required: boolean; on_profile?: boolean };
type Alias = { id: string; display_name: string };
type StudentActions = { edit: boolean; card: boolean; enroll: boolean; archive?: boolean; contact?: boolean };
type SourceAdmission = { id: string; enquiry_id: string | null; course_name: string; status: string };
type PublishedAssessment = { id: string; title: string; status: string; batch_id: string; score: number | null; maximum: number | null };
type StudentDetail = {
  id: string;
  student_code: string;
  display_name: string;
  archived: boolean;
  merged_into?: string | null;
  edit_version: number;
  photo_id: string | null;
  date_of_birth: string | null;
  gender: string | null;
  blood_group: string | null;
  phone: string | null;
  email: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  notes: string | null;
  street: string | null;
  address_line_2: string | null;
  place: string | null;
  district: string | null;
  state: string | null;
  pin: string | null;
  qualification: string | null;
  institution: string | null;
  board: string | null;
  passing_year: string | null;
  academic_records: AcademicRecord[];
  course_profiles: CourseProfile[];
  business_answers?: BusinessAnswer[];
  enrollments: StudentEnrollment[];
  admissions?: SourceAdmission[];
  assessments?: PublishedAssessment[];
  aliases: Alias[];
  actions: StudentActions;
};
type ProfileValues = {
  display_name: string;
  date_of_birth: string;
  gender: string;
  blood_group: string;
  phone: string;
  email: string;
  guardian_name: string;
  guardian_phone: string;
  notes: string;
  street: string;
  address_line_2: string;
  place: string;
  district: string;
  state: string;
  pin: string;
  qualification: string;
  institution: string;
  board: string;
  passing_year: string;
};
type StudentTab = "overview" | "personal" | "education" | "enrollments" | "progress" | "admissions" | "history";
const RECORD_TABS: StudentTab[] = ["overview", "personal", "education", "enrollments", "progress", "admissions", "history"];
const EDIT_TABS = new Set<StudentTab>(["personal", "education", "admissions"]);
type Conflict = { proposed: ProfileValues; current: ProfileValues; version: number };
type Performance = { percentage: number | null; band: string | null; band_name?: string | null; band_place?: string | null; band_color?: string | null };
type ProgressCard = { empty_reason: string | null; performance: Performance };
type HistorySide = {
  display_name?: string;
  photo?: string;
  alias?: string;
  batch_name?: string;
  started_on?: string;
  ended_on?: string;
  date_of_birth?: string;
  gender?: string;
  blood_group?: string;
  phone?: string;
  email?: string;
  guardian_name?: string;
  guardian_phone?: string;
  notes?: string;
  street?: string;
  address_line_2?: string;
  place?: string;
  district?: string;
  state?: string;
  pin?: string;
  qualification?: string;
  institution?: string;
  board?: string;
  passing_year?: string;
};
type HistoryEvent = { id: string; action: string; at: string; actor_name: string; before: HistorySide | null; after: HistorySide | null };
type StudentOptions = { branches: Option[]; courses: Option[]; batches: Option[] };

const EMPTY_REASONS: Record<string, string> = {
  enrollment: "This student is not enrolled in the selected branch, course, or batch.",
  filters: "No published results match these filters.",
  unpublished: "No published results yet.",
  restricted: "No authorized results are available for this student.",
};
const PROFILE_FIELDS = [
  ["date_of_birth", "Date of birth"],
  ["gender", "Gender"],
  ["blood_group", "Blood group"],
  ["phone", "Contact number"],
  ["email", "Email"],
  ["guardian_phone", "Parent or guardian phone"],
  ["guardian_name", "Parent or guardian"],
  ["notes", "Notes"],
  ["street", "Address line 1"],
  ["address_line_2", "Address line 2"],
  ["place", "City"],
  ["district", "District"],
  ["state", "State"],
  ["pin", "PIN"],
  ["qualification", "Qualification"],
  ["passing_year", "Year of passing"],
  ["institution", "Institution"],
  ["board", "Board or university"],
] as const;
const CONTACT_ORDER = ["date_of_birth", "gender", "blood_group", "phone", "email", "guardian_phone", "guardian_name", "notes"] as const;
const ADDRESS_ORDER = ["street", "address_line_2", "place", "district", "state", "pin"] as const;
const ACADEMIC_ORDER = ["qualification", "passing_year", "institution", "board"] as const;
const WIDE_FACTS = new Set<string>(["guardian_name", "notes", "street", "address_line_2", "email", "institution", "board"]);
const EMPTY_PROFILE: ProfileValues = {
  display_name: "",
  date_of_birth: "",
  gender: "",
  blood_group: "",
  phone: "",
  email: "",
  guardian_name: "",
  guardian_phone: "",
  notes: "",
  street: "",
  address_line_2: "",
  place: "",
  district: "",
  state: "",
  pin: "",
  qualification: "",
  institution: "",
  board: "",
  passing_year: "",
};

function profileFrom(record: StudentDetail): ProfileValues {
  const next = { ...EMPTY_PROFILE, display_name: record.display_name || "" };
  for (const [key] of PROFILE_FIELDS) next[key] = record[key] || "";
  return next;
}

function FactGrid({ order, values }: { order: readonly string[]; values: StudentDetail }) {
  return (
    <dl className="facts">
      {order.map((key) => {
        const value = values[key as keyof StudentDetail];
        const text = typeof value === "string" ? value : "";
        return (
          <div key={key} className={WIDE_FACTS.has(key) ? "span-2" : undefined}>
            <dt>{PROFILE_FIELDS.find(([field]) => field === key)?.[1]}</dt>
            <dd className={text ? undefined : "is-empty"}>{text || "Not recorded"}</dd>
          </div>
        );
      })}
    </dl>
  );
}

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

function readSection(value: string | null): StudentTab {
  return RECORD_TABS.includes(value as StudentTab) ? value as StudentTab : "overview";
}

function isCurrentEnrollment(item: StudentEnrollment) {
  return !item.ended_on && item.status !== "historical";
}

function matchingEnrollments(rows: StudentEnrollment[], branch: string, course: string, batch: string) {
  return rows.filter((item) => {
    if (branch && item.branch_id !== branch) return false;
    if (course && item.course_id !== course) return false;
    if (batch && item.batch_id !== batch) return false;
    return true;
  });
}

function progressEnrollment(rows: StudentEnrollment[], branch: string, course: string, batch: string, scope: string) {
  const matching = matchingEnrollments(rows, branch, course, batch);
  if (scope) return matching.find((item) => item.id === scope) || null;
  if (batch) return matching.find((item) => item.batch_id === batch) || null;
  if (matching.length === 1) return matching[0];
  return null;
}

function enrollmentLine(item: StudentEnrollment) {
  return [recordedName(item.branch_name), recordedName(item.course_name), recordedName(item.batch_name)].join(" · ");
}

function enrollmentStateLabel(item: StudentEnrollment) {
  if (isCurrentEnrollment(item)) return "Current";
  if (item.status === "historical" || item.ended_on) return "Historical";
  return "Not recorded";
}

function initials(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("");
}

function historyText(value: HistorySide | null) {
  if (!value) return "Not recorded";
  const parts: string[] = [];
  if (value.display_name) parts.push(value.display_name);
  if (value.photo) parts.push(value.photo);
  if (value.alias) parts.push(value.alias);
  for (const [key, label] of PROFILE_FIELDS) {
    if (value[key]) parts.push(`${label}: ${value[key]}`);
  }
  const when = [value.started_on, value.ended_on].filter(Boolean).join(" – ");
  const enrollment = [value.batch_name, when].filter(Boolean).join(", ");
  if (enrollment) parts.push(enrollment);
  return parts.join("; ") || "Not recorded";
}

function Portrait({ name, studentId, photoId }: { name: string; studentId: string; photoId: string | null }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [studentId, photoId]);
  const shown = Boolean(photoId) && !failed;
  return (
    <div className="student-photo" role="img" aria-label={shown ? `Photo of ${name}` : `Photo space for ${name}`}>
      {shown && photoId ? <img src={`/api/v1/students/${studentId}/photo?v=${photoId}`} alt="" onError={() => setFailed(true)} /> : initials(name)}
    </div>
  );
}

function businessRows(stored: BusinessAnswer[], questions: FormQuestion[]): BusinessAnswer[] {
  const rows: BusinessAnswer[] = questions.map((item) => ({
    question_id: item.id,
    label: item.label,
    value: stored.find((answer) => answer.question_id === item.id)?.value || "",
  }));
  for (const answer of stored) {
    if (!questions.some((item) => item.id === answer.question_id)) rows.push(answer);
  }
  return rows;
}

export function StudentPage() {
  const { studentId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const branch = params.get("branch_id") || "";
  const course = params.get("course_id") || "";
  const batch = params.get("batch_id") || "";
  const scope = params.get("scope") || "";
  const tab = readSection(params.get("section"));
  const batchBack = safeBatchWorkspace(params.get("returnTo"));
  const back = batchBack || safeStudentList(params.get("returnTo")) || "/students";
  const [record, setRecord] = useState<StudentDetail | null>(null);
  const [loadedFor, setLoadedFor] = useState("");
  const [phase, setPhase] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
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
    if (!EDIT_TABS.has(readSection(params.get("section")))) {
      const query = new URLSearchParams(params);
      query.set("section", "personal");
      setParams(query, { replace: true });
    }
    setEditing(true);
    setDraft(profileFrom(record));
    setDirty(false);
    setConflict(null);
  }, [params, record, studentId, setParams]);

  useEffect(() => {
    if (!record || record.id !== studentId || !record.actions.card) return;
    const chosen = progressEnrollment(record.enrollments, branch, course, batch, scope);
    const matching = matchingEnrollments(record.enrollments, branch, course, batch);
    if (!chosen && matching.length > 1) {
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
    return confirmDiscard(editing && dirty);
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
    if (next === tab) return;
    if (!discardPrompt()) return;
    if (editing) closeEditor();
    const query = new URLSearchParams(params);
    if (next === "overview") query.delete("section");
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

  function startEdit(section: "personal" | "education" | "admissions" = "personal") {
    if (!record?.actions.edit) return;
    if (section !== tab) {
      const query = new URLSearchParams(params);
      query.set("section", section);
      setParams(query);
    }
    openedEdit.current = studentId;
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
    if (!discardPrompt()) return;
    closeEditor();
  }

  async function reload() {
    const refreshed = await api<StudentDetail>(`/api/v1/students/${studentId}/enrollments`);
    setRecord(refreshed);
    setPhase("ready");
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
  const visibleTab = tab === "history" && historyPermitted === false ? "overview" : tab;
  const editedFields = visibleTab === "personal" ? [...CONTACT_ORDER, ...ADDRESS_ORDER] : ACADEMIC_ORDER;
  const recordTabs: StudentTab[] = historyPermitted
    ? RECORD_TABS
    : RECORD_TABS.filter((item) => item !== "history");
  const progressMatches = shown ? matchingEnrollments(shown.enrollments, branch, course, batch) : [];
  const progressChoice = shown ? progressEnrollment(shown.enrollments, branch, course, batch, scope) : null;
  const progressNeedsChoice = Boolean(shown?.actions.card) && !progressChoice && progressMatches.length > 1;
  const scopedAssessments = (shown?.assessments || []).filter((item) => !progressChoice || item.batch_id === progressChoice.batch_id);
  const currentRows = shown ? shown.enrollments.filter(isCurrentEnrollment) : [];
  const historicalRows = shown ? shown.enrollments.filter((item) => !isCurrentEnrollment(item)) : [];

  function enrollmentTable(title: string, rows: StudentEnrollment[]) {
    if (!shown) return null;
    return (
      <>
        <h2>{title}</h2>
        {rows.length === 0 ? <p>None recorded.</p> : (
          <div className="table-wrap">
            <table className="people-table">
              <caption className="sr-only">{title} for {shown.display_name}.</caption>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Course</th>
                  <th>Batch</th>
                  <th>From</th>
                  <th>Until</th>
                  <th>Enrollment status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => (
                  <tr key={item.id || `${item.branch_id}-${item.batch_id}`}>
                    <td>{recordedName(item.branch_name)}</td>
                    <td>{recordedName(item.course_name)}</td>
                    <td>{recordedName(item.batch_name)}</td>
                    <td>{recordedDate(item.started_on)}</td>
                    <td>{recordedDate(item.ended_on)}</td>
                    <td>{enrollmentStateLabel(item)}</td>
                    <td>
                      <div className="row-actions">
                        {item.manage ? <button type="button" className="quiet" onClick={() => openDates(item)}>Edit dates</button> : null}
                        {item.manage && item.status !== "historical" ? <button type="button" className="quiet" onClick={() => openTransfer(item)}>Transfer</button> : null}
                        {shown.actions.card ? <Link to={cardHref(item)}>Progress card</Link> : null}
                        <Link to={contextHref("/marksheets", item)}>Marksheets</Link>
                        <Link to={contextHref("/views", item)}>Views</Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }

  return (
    <section className="panel wide student-record" aria-busy={phase === "loading"}>
      <Link className="quiet back-link" to={back}>{batchBack ? "← Batch" : "← Students"}</Link>
      {phase === "loading" ? <h1>Loading this student…</h1> : null}
      {phase === "unavailable" ? (
        <>
          <h1>Student unavailable</h1>
          <p role="alert">{loadError || "This student is not available."}</p>
          <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
        </>
      ) : null}
      {phase === "error" ? (
        <>
          <h1>Student</h1>
          <p className="error" role="alert">{loadError || "Could not load this student."}</p>
          <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
        </>
      ) : null}
      {shown ? (
        <>
          <div className="student-head">
            <div className="student-identity">
              <Portrait name={shown.display_name} studentId={shown.id} photoId={shown.photo_id} />
              <div>
                <p className="eyebrow">Student</p>
                <h1>{shown.display_name}</h1>
                <p className="meta">{shown.student_code}</p>
                <p className="meta">Person status: {shown.archived ? "Archived" : "Active"}</p>
                <p className="meta">{currentRows.length ? enrollmentLine(currentRows[0]) : "No current enrollment"}{currentRows.length > 1 ? ` · ${currentRows.length} current enrollments` : ""}</p>
                {chips.length ? <p className="context-chips">{chips.map((label) => <span key={label} className="chip">{label}</span>)}</p> : null}
                {shown.aliases.length ? <p className="meta">Previous names: {shown.aliases.map((item) => item.display_name).join(", ")}</p> : null}
              </div>
            </div>
            <div className="row-actions">
              {shown.actions.edit ? <button type="button" onClick={() => startEdit("personal")}>Edit profile</button> : null}
              {shown.actions.archive ? <button type="button" className="quiet" onClick={() => { setArchiveReason(""); setArchiveError(""); setArchiveOpen(true); }}>{shown.archived ? "Reactivate" : "Archive"}</button> : null}
              {shown.actions.card ? <Link to={cardHref()}>Progress card</Link> : null}
            </div>
          </div>
          <div className="page-tabs" role="tablist" aria-label="Student sections" onKeyDown={(event) => moveTab(event, recordTabs, visibleTab, chooseTab)}>
            <button type="button" role="tab" id="student-tab-overview" aria-controls="student-panel-overview" aria-selected={visibleTab === "overview"} onClick={() => chooseTab("overview")}>Overview</button>
            <button type="button" role="tab" id="student-tab-personal" aria-controls="student-panel-personal" aria-selected={visibleTab === "personal"} onClick={() => chooseTab("personal")}>Personal</button>
            <button type="button" role="tab" id="student-tab-education" aria-controls="student-panel-education" aria-selected={visibleTab === "education"} onClick={() => chooseTab("education")}>Previous education</button>
            <button type="button" role="tab" id="student-tab-enrollments" aria-controls="student-panel-enrollments" aria-selected={visibleTab === "enrollments"} onClick={() => chooseTab("enrollments")}>Enrollments</button>
            <button type="button" role="tab" id="student-tab-progress" aria-controls="student-panel-progress" aria-selected={visibleTab === "progress"} onClick={() => chooseTab("progress")}>Progress</button>
            <button type="button" role="tab" id="student-tab-admissions" aria-controls="student-panel-admissions" aria-selected={visibleTab === "admissions"} onClick={() => chooseTab("admissions")}>Admissions</button>
            {historyPermitted ? <button type="button" role="tab" id="student-tab-history" aria-controls="student-panel-history" aria-selected={visibleTab === "history"} onClick={() => chooseTab("history")}>Activity</button> : null}
          </div>
          {visibleTab === "overview" ? (
            <div role="tabpanel" id="student-panel-overview" aria-labelledby="student-tab-overview">
              <h2>Overview</h2>
              <dl className="facts">
                <div>
                  <dt>Person status</dt>
                  <dd>{shown.archived ? "Archived" : "Active"}</dd>
                </div>
                <div>
                  <dt>Student ID</dt>
                  <dd>{shown.student_code}</dd>
                </div>
                {shown.actions.contact === false ? null : (
                  <div>
                    <dt>Contact</dt>
                    <dd className={shown.phone ? undefined : "is-empty"}>{shown.phone || "Not recorded"}</dd>
                  </div>
                )}
              </dl>
              <h2>Current enrollments</h2>
              {currentRows.length === 0 ? <p>No current enrollment.</p> : (
                <ul className="people">
                  {currentRows.map((item) => (
                    <li key={item.id || `${item.branch_id}-${item.batch_id}`}>
                      <button type="button" className="quiet" onClick={() => chooseTab("enrollments")}>{enrollmentLine(item)}</button>
                      <span className="meta"> · {enrollmentStateLabel(item)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <h2>Next</h2>
              <div className="row-actions">
                {shown.actions.edit ? <button type="button" onClick={() => startEdit("personal")}>Edit profile</button> : null}
                {shown.actions.enroll ? <button type="button" onClick={openAdd}>Add enrollment</button> : null}
                <button type="button" className="quiet" onClick={() => chooseTab("admissions")}>Source admissions</button>
                {shown.actions.card ? <button type="button" className="quiet" onClick={() => chooseTab("progress")}>Published progress</button> : null}
              </div>
              {shown.actions.card ? (
                <>
                  <h2>Published progress</h2>
                  {progressNeedsChoice ? <p>Select an enrollment. Results from different courses are not combined.</p> : null}
                  {progressNeedsChoice ? (
                    <label>Enrollment
                      <select aria-label="Progress enrollment" value={scope} onChange={(event) => chooseScope(event.target.value)}>
                        <option value="">Choose an enrollment</option>
                        {progressMatches.map((item) => <option key={item.id || item.batch_id} value={item.id || ""}>{enrollmentLine(item)}</option>)}
                      </select>
                    </label>
                  ) : <p className="meta">{progressChoice ? enrollmentLine(progressChoice) : "Published results for this student."}</p>}
                  {progressState === "loading" ? <p role="status">Loading progress…</p> : null}
                  {progressState === "error" ? <p className="error" role="alert">{progressError}</p> : null}
                  {progress && !progressNeedsChoice ? (
                    progress.empty_reason ? <p role="status">{EMPTY_REASONS[progress.empty_reason] || "Nothing matches this report."}</p> : (
                      <p>
                        {progress.performance.percentage == null ? "No published percentage" : `${progress.performance.percentage.toFixed(2)}%`}
                        {progress.performance.band ? <BandMark band={progress.performance.band} name={progress.performance.band_name} place={progress.performance.band_place} color={progress.performance.band_color} /> : null}
                      </p>
                    )
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
          {visibleTab === "personal" ? (
            <div role="tabpanel" id="student-panel-personal" aria-labelledby="student-tab-personal">
              <FactGrid order={shown.actions.contact === false ? ["date_of_birth", "gender", "blood_group"] : CONTACT_ORDER} values={shown} />
              {shown.actions.contact === false ? <p>Contact and address are available to staff who manage this student.</p> : (
                <>
                  <h2>Address</h2>
                  <FactGrid order={ADDRESS_ORDER} values={shown} />
                </>
              )}
              {profileBusiness.length ? (
                <>
                  <h2>Profile answers</h2>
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
          {visibleTab === "education" || visibleTab === "admissions" || visibleTab === "enrollments" || visibleTab === "progress" ? (
            <>
              {visibleTab === "education" ? (
                <>
                  <div className="title-row">
                    <h2>Previous education</h2>
                    {shown.actions.edit ? <button type="button" onClick={() => startEdit("education")}>Edit previous education</button> : null}
                  </div>
                  {(shown.academic_records || []).length === 0 ? <p>No academic records yet.</p> : (
                    <div className="table-wrap">
                      <table className="people-table">
                        <caption className="sr-only">Academic records</caption>
                        <thead><tr><th>Qualification</th><th>Stream</th><th>Institution</th><th>Mark</th><th>Year</th><th>Board</th></tr></thead>
                        <tbody>
                          {shown.academic_records.map((item, index) => (
                            <tr key={`${item.qualification}-${index}`}>
                              <td>{item.qualification || "Not recorded"}</td>
                              <td>{item.stream || "Not recorded"}</td>
                              <td>{item.institution || "Not recorded"}</td>
                              <td>{item.mark || "Not recorded"}</td>
                              <td>{item.year_of_passing || "Not recorded"}</td>
                              <td>{item.board || "Not recorded"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              ) : null}
              {visibleTab === "admissions" && shown.actions.edit ? (
                <div className="title-row">
                  <h2>Admissions</h2>
                  <button type="button" onClick={() => startEdit("admissions")}>Edit admission answers</button>
                </div>
              ) : null}
              {visibleTab === "admissions" && admissionBusiness.length ? (
                <>
                  <h2>Admission answers</h2>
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
              {visibleTab === "admissions" ? (shown.course_profiles || []).map((profile) => (
                <div key={profile.course_id}>
                  <h2>{profile.course_name || "Course"} details</h2>
                  <dl className="facts">
                    {profile.answers.map((answer) => (
                      <div key={answer.question_id} className="span-2">
                        <dt>{answer.label || "Answer"}</dt>
                        <dd className={answer.value ? undefined : "is-empty"}>{answer.value || "Not recorded"}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )) : null}
              {visibleTab === "admissions" && (shown.admissions || []).length ? (
                <>
                  <h2>Admission</h2>
                  <ul className="people">
                    {shown.admissions?.map((item) => (
                      <li key={item.id}>
                        <Link to={`/students/admissions/${item.id}`}>{item.course_name || "Admission"}</Link>
                        {item.enquiry_id ? <> · <Link to={`/students/enquiries/${item.enquiry_id}`}>Enquiry</Link></> : null}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {visibleTab === "enrollments" ? (
              <>
              <div className="title-row">
                <h2>Enrollments</h2>
                {shown.actions.enroll ? (
                  <button type="button" onClick={openAdd}>Add enrollment</button>
                ) : null}
              </div>
              {enrollmentTable("Current enrollments", currentRows)}
              {enrollmentTable("Enrollment history", historicalRows)}
              </>
              ) : null}
              {visibleTab === "progress" && shown.actions.card ? (
                <>
                  <h2>Progress</h2>
                  {progressMatches.length > 1 ? (
                    <label>Enrollment
                      <select aria-label="Progress enrollment" value={progressChoice?.id || ""} onChange={(event) => chooseScope(event.target.value)}>
                        <option value="">Choose an enrollment</option>
                        {progressMatches.map((item) => <option key={item.id || item.batch_id} value={item.id || ""}>{enrollmentLine(item)}</option>)}
                      </select>
                    </label>
                  ) : <p className="meta">{progressChoice ? enrollmentLine(progressChoice) : "Published results for this student."}</p>}
                  {progressNeedsChoice ? <p>Select an enrollment. Results from different courses are not combined.</p> : null}
                  {progressState === "loading" ? <p role="status">Loading progress…</p> : null}
                  {progressState === "error" ? (
                    <>
                      <p className="error" role="alert">{progressError}</p>
                      <button type="button" onClick={() => setProgressAttempt((value) => value + 1)}>Retry</button>
                    </>
                  ) : null}
                  {progress ? (
                    progress.empty_reason ? <p role="status">{EMPTY_REASONS[progress.empty_reason] || "Nothing matches this report."}</p> : (
                      <p>
                        {progress.performance.percentage == null ? "—" : `${progress.performance.percentage.toFixed(2)}%`}
                        {progress.performance.band ? <BandMark band={progress.performance.band} name={progress.performance.band_name} place={progress.performance.band_place} color={progress.performance.band_color} /> : null}
                      </p>
                    )
                  ) : null}
                </>
              ) : null}
              {visibleTab === "progress" ? (
                <>
                  <h2>Published results</h2>
                  {/* Graded online sittings with a subject project into marksheets; no separate attempt list API here. */}
                  {progressNeedsChoice ? <p>Select an enrollment to see its published results.</p> : null}
                  {!progressNeedsChoice && scopedAssessments.length === 0 ? <p>No published results for this enrollment.</p> : null}
                  {!progressNeedsChoice && scopedAssessments.length > 0 ? (
                    <ul className="people">
                      {scopedAssessments.map((item) => (
                        <li key={`${item.id}-${item.batch_id}`}>
                          <Link to={contextHref(`/marksheets/${item.id}`, shown.enrollments.find((enrollment) => enrollment.batch_id === item.batch_id))}>{item.title}</Link>
                          {" · "}{item.status}
                          {item.score == null ? "" : ` · ${item.score}${item.maximum == null ? "" : ` / ${item.maximum}`}`}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {visibleTab === "history" ? (
            <>
              {historyState === "error" ? (
                <>
                  <p className="error" role="alert">{historyError}</p>
                  <button type="button" onClick={() => setHistoryAttempt((value) => value + 1)}>Retry</button>
                </>
              ) : null}
              {historyState === "loading" ? <p role="status">Loading history…</p> : null}
              {history.length === 0 && historyState === "ready" ? <p>No recorded changes for this student.</p> : null}
              {historyTruncated ? <p>Older changes are not listed here.</p> : null}
              {history.length > 0 ? (
                <div className="table-wrap">
                  <table className="people-table">
                    <caption className="sr-only">Recorded changes for {shown.display_name}.</caption>
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Who</th>
                        <th>Change</th>
                        <th>Before</th>
                        <th>After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((item) => (
                        <tr key={item.id}>
                          <td className="nowrap">{item.at ? new Date(item.at).toLocaleString() : "Not recorded"}</td>
                          <td>{item.actor_name || "Unknown"}</td>
                          <td>{CHANGES[item.action] || "Change"}</td>
                          <td>{historyText(item.before)}</td>
                          <td>{historyText(item.after)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          ) : null}
          {editing && visibleTab !== "history" ? (
            <Dialog title="Edit student" onClose={cancelEdit}>
              {visibleTab === "personal" ? (
                <form className="photo-field" onSubmit={(event) => event.preventDefault()}>
                  <div className="photo-row">
                    <Portrait name={shown.display_name} studentId={shown.id} photoId={shown.photo_id} />
                    <div className="photo-actions">
                      <input ref={photoRef} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Student photo" onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void uploadPhoto(file);
                      }} />
                      <button type="button" onClick={() => photoRef.current?.click()}>Replace</button>
                      {shown.photo_id ? <button type="button" className="quiet" onClick={() => void removePhoto()}>Remove photo</button> : null}
                    </div>
                  </div>
                  {photoError ? <p className="error" role="alert">{photoError}</p> : null}
                </form>
              ) : null}
              <form className="form-grid" onSubmit={saveName}>
                {visibleTab === "personal" ? (
                  <>
                    <label className="span-2">Name
                      <input ref={nameRef} value={draft.display_name} aria-label="Student name" onChange={change("display_name")} />
                    </label>
                    <label>Date of birth
                      <input type="date" value={draft.date_of_birth} aria-label="Date of birth" onChange={change("date_of_birth")} />
                    </label>
                    <label>Gender
                      <select value={draft.gender} aria-label="Gender" onChange={change("gender")}>
                        <option value="">Not recorded</option>
                        {GENDERS.map((item) => <option key={item}>{item}</option>)}
                      </select>
                    </label>
                    <label>Blood group
                      <select value={draft.blood_group} aria-label="Blood group" onChange={change("blood_group")}>
                        <option value="">Not recorded</option>
                        {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                      </select>
                    </label>
                    <label>Contact number
                      <input value={draft.phone} aria-label="Contact number" onChange={change("phone")} />
                    </label>
                    <label>Email
                      <input value={draft.email} aria-label="Email" onChange={change("email")} />
                    </label>
                    <label>Parent or guardian phone
                      <input value={draft.guardian_phone} aria-label="Parent or guardian phone" onChange={change("guardian_phone")} />
                    </label>
                    <label className="span-2">Parent or guardian
                      <input value={draft.guardian_name} aria-label="Parent or guardian" onChange={change("guardian_name")} />
                    </label>
                    <label className="span-2">Notes
                      <textarea value={draft.notes} rows={3} aria-label="Notes" onChange={change("notes")} />
                    </label>
                    <p className="span-2 section-label">Address</p>
                    <label className="span-2">Address line 1
                      <textarea value={draft.street} rows={2} aria-label="Address line 1" onChange={change("street")} />
                    </label>
                    <label className="span-2">Address line 2
                      <input value={draft.address_line_2} aria-label="Address line 2" onChange={change("address_line_2")} />
                    </label>
                    <label>City
                      <input value={draft.place} aria-label="City" onChange={change("place")} />
                    </label>
                    <label>District
                      <input value={draft.district} aria-label="District" onChange={change("district")} />
                    </label>
                    <label>State
                      <input value={draft.state} aria-label="State" onChange={change("state")} />
                    </label>
                    <label>PIN
                      <input value={draft.pin} inputMode="numeric" maxLength={6} aria-label="PIN" onChange={change("pin")} />
                    </label>
                  </>
                ) : visibleTab === "education" ? (
                  <>
                    {records.map((item, index) => (
                      <div className="span-2 form-grid" key={index}>
                        <label>Qualification
                          <input value={item.qualification} aria-label={`Qualification ${index + 1}`} onChange={(event) => {
                            const value = event.target.value;
                            setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, qualification: value } : recordItem));
                            setDirty(true);
                          }} />
                        </label>
                        <label>Stream or department
                          <input value={item.stream} aria-label={`Stream ${index + 1}`} onChange={(event) => {
                            const value = event.target.value;
                            setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, stream: value } : recordItem));
                            setDirty(true);
                          }} />
                        </label>
                        <label className="span-2">Institution
                          <input value={item.institution} aria-label={`Institution ${index + 1}`} onChange={(event) => {
                            const value = event.target.value;
                            setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, institution: value } : recordItem));
                            setDirty(true);
                          }} />
                        </label>
                        <label>Mark
                          <input value={item.mark} aria-label={`Mark ${index + 1}`} onChange={(event) => {
                            const value = event.target.value;
                            setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, mark: value } : recordItem));
                            setDirty(true);
                          }} />
                        </label>
                        <label>Year of passing
                          <input value={item.year_of_passing} inputMode="numeric" maxLength={4} aria-label={`Year of passing ${index + 1}`} onChange={(event) => {
                            const value = event.target.value;
                            setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, year_of_passing: value } : recordItem));
                            setDirty(true);
                          }} />
                        </label>
                        <label>Board or university
                          <input value={item.board} aria-label={`Board ${index + 1}`} onChange={(event) => {
                            const value = event.target.value;
                            setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, board: value } : recordItem));
                            setDirty(true);
                          }} />
                        </label>
                      </div>
                    ))}
                    <div className="span-2">
                      <button type="button" className="quiet" onClick={() => { setRecords((current) => [...current, { ...EMPTY_RECORD }]); setDirty(true); }}>Add academic record</button>
                    </div>
                  </>
                ) : visibleTab === "admissions" ? (
                  <>
                    {businessRows(businessAnswers, businessQuestions).map((answer) => {
                      const question = businessQuestions.find((item) => item.id === answer.question_id);
                      return (
                        <label key={answer.question_id} className={question?.answer_type === "boolean" ? "checkbox-row span-2" : "span-2"}>
                          {question?.answer_type === "boolean" ? (
                            <QuestionControl type="boolean" choices={[]} value={answer.value} label={answer.label || "Question"} onChange={(value) => {
                              setBusinessAnswers((current) => {
                                const next = current.filter((item) => item.question_id !== answer.question_id);
                                return [...next, { question_id: answer.question_id, label: answer.label, value }];
                              });
                              setDirty(true);
                            }} />
                          ) : null}
                          <span>{answer.label || "Question"}</span>
                          {question?.answer_type === "boolean" ? null : (
                            <QuestionControl type={question?.answer_type || "text"} choices={question?.choices || []} value={answer.value} label={answer.label || "Question"} onChange={(value) => {
                              setBusinessAnswers((current) => {
                                const next = current.filter((item) => item.question_id !== answer.question_id);
                                return [...next, { question_id: answer.question_id, label: answer.label, value }];
                              });
                              setDirty(true);
                            }} />
                          )}
                        </label>
                      );
                    })}
                    {profiles.map((profile) => (
                      <div className="span-2" key={profile.course_id}>
                        <p className="section-label">{profile.course_name || "Course"} details</p>
                        {profile.answers.map((answer) => (
                          <label key={answer.question_id} className={answer.answer_type === "boolean" ? "checkbox-row" : undefined}>
                            {answer.answer_type === "boolean" ? (
                              <QuestionControl type="boolean" choices={[]} value={answer.value} label={answer.label || "Course answer"} onChange={(value) => {
                                setProfiles((current) => current.map((item) => item.course_id === profile.course_id ? {
                                  ...item,
                                  answers: item.answers.map((entry) => entry.question_id === answer.question_id ? { ...entry, value } : entry),
                                } : item));
                                setDirty(true);
                              }} />
                            ) : null}
                            <span>{answer.label || "Answer"}</span>
                            {answer.answer_type === "boolean" ? null : (
                              <QuestionControl type={answer.answer_type || "text"} choices={answer.choices || []} value={answer.value} label={answer.label || "Course answer"} onChange={(value) => {
                                setProfiles((current) => current.map((item) => item.course_id === profile.course_id ? {
                                  ...item,
                                  answers: item.answers.map((entry) => entry.question_id === answer.question_id ? { ...entry, value } : entry),
                                } : item));
                                setDirty(true);
                              }} />
                            )}
                          </label>
                        ))}
                      </div>
                    ))}
                  </>
                ) : null}
                {conflict ? (
                  <div className="compare span-2">
                    {(["display_name", ...editedFields] as Array<keyof ProfileValues>).filter((key) => (conflict.proposed[key] || "") !== (conflict.current[key] || "")).map((key) => (
                      <p key={key}>
                        {key === "display_name" ? "Name" : PROFILE_FIELDS.find(([field]) => field === key)?.[1]}:
                        yours <strong>{conflict.proposed[key] || "Not recorded"}</strong>,
                        saved <strong>{conflict.current[key] || "Not recorded"}</strong>
                      </p>
                    ))}
                    <div className="row-actions">
                      <button type="submit" disabled={saveState === "saving"}>Save my details</button>
                      <button type="button" className="quiet" onClick={useSavedDetails}>Use the saved details</button>
                    </div>
                  </div>
                ) : null}
                {error ? <p className="error span-2" role="alert">{error}</p> : null}
                <div className="dialog-actions span-2">
                  <button type="button" className="quiet" onClick={cancelEdit}>Cancel</button>
                  <button type="submit" disabled={saveState === "saving" || !draft.display_name.trim()}>{saveState === "saving" ? "Saving…" : "Save"}</button>
                </div>
              </form>
              {visibleTab === "personal" ? (
                <form className="dialog-section" onSubmit={addAlias}>
                  <p>Previous names</p>
                  {shown.aliases.length === 0 ? <p className="meta">None recorded.</p> : (
                    <ul className="alias-list">
                      {shown.aliases.map((item) => (
                        <li key={item.id}>
                          <span>{item.display_name}</span>
                          <button type="button" className="quiet" onClick={() => void removeAlias(item.id)} aria-label={`Remove ${item.display_name}`}>Remove</button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <label>Add a previous name
                    <input value={aliasName} onChange={(event) => setAliasName(event.target.value)} aria-label="Previous name" />
                  </label>
                  <div className="dialog-actions">
                    <button type="submit" disabled={!aliasName.trim()}>Add name</button>
                  </div>
                </form>
              ) : null}
            </Dialog>
          ) : null}
          {dateTarget ? (
            <Dialog title="Enrollment dates" onClose={() => setDateTarget(null)}>
              <form onSubmit={saveDates}>
                <p className="meta">{recordedName(dateTarget.branch_name)} · {recordedName(dateTarget.course_name)} · {recordedName(dateTarget.batch_name)}</p>
                <div className="form-grid">
                  <label>From
                    <input type="date" value={startedOn} onChange={(event) => setStartedOn(event.target.value)} />
                  </label>
                  <label>Until
                    <input type="date" value={endedOn} onChange={(event) => setEndedOn(event.target.value)} />
                  </label>
                </div>
                {dateError ? <p className="error" role="alert">{dateError}</p> : null}
                <div className="dialog-actions">
                  <button type="button" className="quiet" onClick={() => setDateTarget(null)}>Cancel</button>
                  <button type="submit" disabled={dateSaving}>{dateSaving ? "Saving…" : "Save"}</button>
                </div>
              </form>
            </Dialog>
          ) : null}
          {transferFrom ? (
            <Dialog title="Transfer enrollment" onClose={() => setTransferFrom(null)}>
              <form className="form-grid" onSubmit={previewTransfer}>
                <p className="span-2">From {enrollmentLine(transferFrom)}. The current batch stays on record.</p>
                <label>Branch
                  <select value={addBranch} onChange={(event) => chooseAdd("branch_id", event.target.value)}>
                    <option value="">Choose</option>
                    {options.branches.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
                <label>Course
                  <select value={addCourse} onChange={(event) => chooseAdd("course_id", event.target.value)}>
                    <option value="">Choose</option>
                    {addCourses.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
                <label className="span-2">Batch
                  <select value={addBatch} onChange={(event) => chooseAdd("batch_id", event.target.value)}>
                    <option value="">Choose</option>
                    {addBatches.filter((item) => item.id !== transferFrom.batch_id).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
                <label>Effective date
                  <input type="date" value={addStarted} onChange={(event) => { setAddStarted(event.target.value); setTransferPreview(null); }} />
                </label>
                <label className="span-2">Reason
                  <input value={transferReason} aria-label="Transfer reason" onChange={(event) => { setTransferReason(event.target.value); setTransferPreview(null); }} />
                </label>
                {transferPreview ? (
                  <div className="span-2">
                    <p>{transferPreview.source_batch || "Current batch"} ends on {transferPreview.source_ends_on}. {transferPreview.target_batch || "New batch"} starts on {transferPreview.target_starts_on}.</p>
                    <p>{transferPreview.overlap}</p>
                    <p>{transferPreview.results}</p>
                  </div>
                ) : null}
                {addError ? <p className="error span-2" role="alert">{addError}</p> : null}
                <div className="dialog-actions span-2">
                  <button type="button" className="quiet" onClick={() => setTransferFrom(null)}>Cancel</button>
                  <button type="submit" disabled={addSaving}>{addSaving ? "Working…" : "Preview transfer"}</button>
                  <button type="button" disabled={addSaving || !transferPreview} onClick={() => void saveTransfer()}>{addSaving ? "Saving…" : "Confirm transfer"}</button>
                </div>
              </form>
            </Dialog>
          ) : null}
          {archiveOpen && shown ? (
            <Dialog title={shown.archived ? "Reactivate student" : "Archive student"} onClose={() => setArchiveOpen(false)}>
              <form onSubmit={saveArchive}>
                <p>{shown.archived
                  ? "This student returns to the default directory. Current enrollments and published results stay as they are."
                  : "This hides the student from the default directory. It does not end enrollments or remove published results."}</p>
                <label>Reason
                  <input value={archiveReason} aria-label="Archive reason" onChange={(event) => setArchiveReason(event.target.value)} />
                </label>
                {archiveError ? <p className="error" role="alert">{archiveError}</p> : null}
                <div className="dialog-actions">
                  <button type="button" className="quiet" onClick={() => setArchiveOpen(false)}>Cancel</button>
                  <button type="submit" disabled={archiveSaving}>{archiveSaving ? "Saving…" : shown.archived ? "Reactivate" : "Archive"}</button>
                </div>
              </form>
            </Dialog>
          ) : null}
          {adding ? (
            <Dialog title="Add enrollment" onClose={() => setAdding(false)}>
              <form className="form-grid" onSubmit={saveEnrollment}>
                <label>Branch
                  <select value={addBranch} onChange={(event) => chooseAdd("branch_id", event.target.value)}>
                    <option value="">Choose</option>
                    {options.branches.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
                <label>Course
                  <select value={addCourse} onChange={(event) => chooseAdd("course_id", event.target.value)}>
                    <option value="">Choose</option>
                    {addCourses.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
                <label className="span-2">Batch
                  <select value={addBatch} onChange={(event) => chooseAdd("batch_id", event.target.value)}>
                    <option value="">Choose</option>
                    {addBatches.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
                <label>From
                  <input type="date" value={addStarted} onChange={(event) => setAddStarted(event.target.value)} />
                </label>
                {addError ? <p className="error span-2" role="alert">{addError}</p> : null}
                <div className="dialog-actions span-2">
                  <button type="button" className="quiet" onClick={() => setAdding(false)}>Cancel</button>
                  <button type="submit" disabled={addSaving}>{addSaving ? "Saving…" : "Add enrollment"}</button>
                </div>
              </form>
            </Dialog>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
