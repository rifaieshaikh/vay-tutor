import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ListToolbar, Pager } from "../academics/lists";
import { EnquiriesPage, EnquiryPage } from "./enquiries";
import { EnquiryImportPage } from "./enquiryImport";
import { ApiError, api, Session } from "../api";
import { Option } from "../filters";
import { formatDisplayDate } from "../format";
import { useUnsaved } from "../guard";
import { notify } from "../notify";
import { useRecordLabel } from "../orientation";
import { AcademicRecord, BLOOD_GROUPS, EMPTY_RECORD, GENDERS } from "../records";
import { Choice, FilterActions, Icon, keepPlaceScope, Menu, moveTab, requestDiscard, scopedNewHref, StudentDialog } from "../ui";
import { AnswerFields, Question } from "./questions";
import { useViewportTablePageSize } from "./viewportPage";
import { RegisterPage } from "../layouts/PageShells";

type CourseOption = { id: string; name: string };
type Answer = { question_id: string; label?: string; value: string };
type Difference = { field: string; label: string; application: string; student: string };
type Match = { id: string; display_name: string; student_code: string; phone: string; email?: string; differences?: Difference[] };
type Repeat = { id: string; reference: string; name: string };
type Prospect = { id: string; name: string; whatsapp: string };
type BatchChoice = { id: string; branch_id: string; branch_name: string; name: string; started_on: string; ended_on: string; open: boolean };
type Requirement = { key: string; state: string; section: string; field: string; label: string; message: string };
type Activity = { id: string; kind: string; at: string; note: string; actor?: string };
type Admission = {
  id: string;
  reference?: string;
  course_id: string;
  course_name: string;
  name: string;
  phone: string;
  date_of_birth: string;
  gender: string;
  blood_group: string;
  email: string;
  street: string;
  address_line_2: string;
  place: string;
  district: string;
  state: string;
  pin: string;
  guardian_name: string;
  guardian_phone: string;
  academic_records: AcademicRecord[];
  course_answers: Answer[];
  business_answers?: Answer[];
  questions: Question[];
  status: string;
  lifecycle?: string;
  readiness?: string;
  requirements?: Requirement[];
  student_id: string | null;
  enrollment_id?: string | null;
  branch_id?: string | null;
  branch_name?: string;
  batch_id?: string | null;
  batch_name?: string;
  enquiry_id: string | null;
  stage?: string;
  next_action?: string;
  blockers?: string[];
  match_decision: string;
  match_student_id: string;
  matches: Match[];
  closure_reason?: string;
  activity?: Activity[];
  created_at?: string;
  updated_at?: string;
  episode_note?: string;
  prospect?: Prospect | null;
  repeats?: Repeat[];
  batches?: BatchChoice[];
};

const BLOOD = BLOOD_GROUPS;
const ADMISSION_CREATE_TABS = ["application", "personal", "education"] as const;
type AdmissionCreateTab = (typeof ADMISSION_CREATE_TABS)[number];

function admissionTabForField(field: string): AdmissionCreateTab {
  if (["note", "phone", "course_id", "episode_note", "name"].includes(field)) return "application";
  if (["date_of_birth", "gender", "blood_group", "email", "street", "address_line_2", "place", "district", "state", "pin", "guardian_name", "guardian_phone"].includes(field)) return "personal";
  if (field.startsWith("academic") || field === "qualification") return "education";
  return "application";
}
const CLOSURE_REASONS = ["Not interested", "Joined elsewhere", "Unable to contact", "Duplicate entry", "Created by mistake", "Other"];
const ADMISSION_SORTS = [
  { value: "created:desc", label: "Newest" },
  { value: "created:asc", label: "Oldest" },
  { value: "name:asc", label: "Name A to Z" },
  { value: "name:desc", label: "Name Z to A" },
  { value: "updated:desc", label: "Recently updated" },
  { value: "updated:asc", label: "Least recently updated" },
];

function readinessLabel(value = "") {
  if (value === "needs_information") return "Needs information";
  if (value === "needs_identity") return "Needs identity review";
  if (value === "needs_batch") return "Choose a batch";
  if (value === "ready") return "Ready for enrollment";
  if (value === "enrolled") return "Enrolled";
  if (value === "closed") return "Closed";
  if (value === "unavailable") return "Unavailable";
  return "Open";
}

function lifecycleLabel(item: Admission) {
  if (item.lifecycle === "enrolled" || item.status === "converted") return "Enrolled";
  if (item.lifecycle === "closed" || item.status === "closed") return "Closed";
  return "Open";
}

/** One stage label for the register — avoids Status + Readiness both saying Enrolled. */
function stageLabel(item: Admission) {
  if (item.lifecycle === "enrolled" || item.status === "converted") return "Enrolled";
  if (item.lifecycle === "closed" || item.status === "closed") return "Closed";
  return readinessLabel(item.readiness);
}

function admissionTone(item: Admission) {
  if (item.lifecycle === "enrolled" || item.status === "converted") return "enrolled";
  if (item.lifecycle === "closed" || item.status === "closed") return "closed";
  if (item.readiness === "ready") return "ready";
  if (item.readiness === "needs_information" || item.readiness === "needs_identity" || item.readiness === "needs_batch") return "needs";
  return "open";
}

function admissionPillClass(tone: string) {
  if (tone === "enrolled" || tone === "ready") return "is-active";
  if (tone === "closed") return "is-archived";
  if (tone === "needs") return "is-submitted";
  return "is-draft";
}

function sortToken(params: URLSearchParams) {
  const sort = params.get("sort") || "created";
  const direction = params.get("direction") || "desc";
  return `${sort}:${direction}`;
}

function withParam(params: URLSearchParams, key: string, value: string) {
  const next = new URLSearchParams(params);
  if (value) next.set(key, value);
  else next.delete(key);
  if (key !== "page") next.delete("page");
  return next;
}

function coursesOf(catalog: { courses: CourseOption[] } | null) {
  return [...(catalog?.courses || [])].sort((left, right) => left.name.localeCompare(right.name));
}

export function AdmissionsPage({ session }: { session: Session }) {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") || "";
  const courseId = params.get("course_id") || "";
  const readiness = params.get("readiness") || "";
  const createdFrom = params.get("created_from") || "";
  const createdTo = params.get("created_to") || "";
  const branchId = params.get("branch_id") || "";
  const batchId = params.get("batch_id") || "";
  const query = params.get("q") || "";
  const sort = params.get("sort") || "";
  const direction = params.get("direction") || "";
  const compose = params.get("new") === "1";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const canManage = session.actions.includes("student.manage");
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageSize = useViewportTablePageSize(viewportRef);
  const [items, setItems] = useState<Admission[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [draft, setDraft] = useState(query);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(compose);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [filterDraft, setFilterDraft] = useState({ status: "", readiness: "", createdFrom: "", createdTo: "" });
  const localFiltered = Boolean(query || status || readiness || createdFrom || createdTo);

  useEffect(() => { setDraft(query); }, [query]);
  useEffect(() => { if (compose) setAdding(true); }, [compose]);
  useEffect(() => {
    if (!adding) return;
    let cancelled = false;
    api<{ courses: CourseOption[] }>("/api/v1/catalog")
      .then((catalog) => { if (!cancelled) setCourses(coursesOf(catalog)); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [adding]);

  function closeCreate() {
    setAdding(false);
    if (!params.get("new")) return;
    const next = new URLSearchParams(params);
    next.delete("new");
    setParams(next, { replace: true });
  }

  useEffect(() => {
    const handle = window.setTimeout(() => {
      if (draft === query) return;
      setParams(withParam(params, "q", draft.trim()));
    }, 300);
    return () => window.clearTimeout(handle);
  }, [draft, query, params, setParams]);

  useEffect(() => {
    const searchParams = new URLSearchParams();
    if (query) searchParams.set("q", query);
    if (status) searchParams.set("status", status);
    if (courseId) searchParams.set("course_id", courseId);
    if (readiness) searchParams.set("readiness", readiness);
    if (createdFrom) searchParams.set("created_from", createdFrom);
    if (createdTo) searchParams.set("created_to", createdTo);
    if (branchId) searchParams.set("branch_id", branchId);
    if (batchId) searchParams.set("batch_id", batchId);
    if (sort) searchParams.set("sort", sort);
    if (direction) searchParams.set("direction", direction);
    searchParams.set("page", String(page));
    searchParams.set("page_size", String(pageSize));
    let cancelled = false;
    setLoading(true);
    api<{ items: Admission[]; total: number; pages: number }>(`/api/v1/admissions?${searchParams.toString()}`)
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.total);
        setPages(result.pages);
        setError("");
      })
      .catch((reason: Error) => { if (!cancelled) setError(reason.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [status, courseId, readiness, createdFrom, createdTo, branchId, batchId, sort, direction, query, page, pageSize, revision]);

  useEffect(() => {
    if (total === 0) return;
    if (page > pages && pages >= 1) setParams(withParam(params, "page", String(pages)));
  }, [page, pages, total, params, setParams]);

  function applySort(value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    const [field, way] = value.split(":");
    if (field === "created" && way === "desc") {
      next.delete("sort");
      next.delete("direction");
    } else {
      next.set("sort", field);
      next.set("direction", way);
    }
    setParams(next);
  }

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    const next = keepPlaceScope(params, new URLSearchParams());
    if (query) next.set("q", query);
    if (sort) next.set("sort", sort);
    if (direction) next.set("direction", direction);
    const write = (key: string, value: string) => { if (value) next.set(key, value); else next.delete(key); };
    write("status", filterDraft.status);
    write("readiness", filterDraft.readiness);
    write("created_from", filterDraft.createdFrom);
    write("created_to", filterDraft.createdTo);
    setParams(next);
    setFiltersOpen(false);
  }

  function openFilters() {
    setFilterDraft({ status, readiness, createdFrom, createdTo });
    setFiltersOpen(true);
    setAddOpen(false);
  }

  function clearLocalFilters() {
    const next = keepPlaceScope(params, new URLSearchParams());
    if (query) next.set("q", query);
    setParams(next);
  }

  const chips: { key: string; label: string }[] = [];
  if (status) chips.push({ key: "status", label: status === "converted" ? "Enrolled" : status === "closed" ? "Closed" : "Open" });
  if (readiness) chips.push({ key: "readiness", label: readinessLabel(readiness) });
  if (createdFrom || createdTo) chips.push({ key: "created", label: `Created ${createdFrom || "…"} to ${createdTo || "…"}` });
  if (query) chips.push({ key: "q", label: query });
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const importHref = scopedNewHref("/students/admissions/import", params);
  const openAdmissionId = params.get("admission") || "";

  function admissionHref(id: string) {
    const next = new URLSearchParams(params);
    next.set("admission", id);
    return `/students/admissions?${next.toString()}`;
  }

  function closeAdmission() {
    const next = new URLSearchParams(params);
    next.delete("admission");
    setParams(next);
    setRevision((value) => value + 1);
  }

  const admissionSortOptions = ADMISSION_SORTS.map((item) => [item.value, item.label] as const);

  return (
    <RegisterPage>
      <ListToolbar
        title="Applications"
        searchLabel="Search applications"
        placeholder="Search name, contact, or reference"
        query={draft}
        onQuery={setDraft}
        onSearch={() => setParams(withParam(params, "q", draft.trim()))}
        sort={sortToken(params)}
        sortOptions={admissionSortOptions}
        onSort={applySort}
        onOpenFilters={openFilters}
        actions={canManage ? (
          <Menu
            open={addOpen}
            onOpenChange={setAddOpen}
            label="Actions"
            variant="actions"
            align="end"
            actions
          >
            <button type="button" role="menuitem" onClick={() => { setAddOpen(false); setAdding(true); }}>
              <Icon name="add" />
              <span className="register-bar-action-copy">
                <strong>New admission</strong>
                <span>Create one application</span>
              </span>
            </button>
            <Link role="menuitem" to={importHref} onClick={() => setAddOpen(false)}>
              <Icon name="import" />
              <span className="register-bar-action-copy">
                <strong>Import applications</strong>
                <span>Upload a spreadsheet</span>
              </span>
            </Link>
          </Menu>
        ) : null}
        summary={loading || error ? (loading ? "Loading applications…" : "Applications could not be loaded.") : undefined}
        chips={chips}
        onRemove={(key) => {
          const next = new URLSearchParams(params);
          next.delete("page");
          if (key === "created") { next.delete("created_from"); next.delete("created_to"); }
          else if (key === "q") { setDraft(""); next.delete("q"); }
          else next.delete(key);
          setParams(next);
        }}
        onClear={clearLocalFilters}
        filtered={localFiltered}
      />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {error ? <button type="button" className="secondary" onClick={() => setRevision((value) => value + 1)}>Retry</button> : null}
      {!error && items.length === 0 && !loading ? <p>{localFiltered || branchId || courseId || batchId ? "No applications match." : "No applications yet."}</p> : null}
      <div ref={viewportRef}>
        {items.length > 0 ? (
          <div className="table-wrap">
            <table className="people-table">
              <caption className="sr-only">Applications for the current filters</caption>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Course</th>
                  <th>Contact</th>
                  <th>Stage</th>
                  <th>Next step</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const tone = admissionTone(item);
                  const open = tone === "open" || tone === "needs" || tone === "ready";
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="person-cell">
                          <Link to={admissionHref(item.id)}>{item.name}</Link>
                          {item.reference ? <span className="meta">{item.reference}</span> : null}
                        </div>
                      </td>
                      <td>{item.course_name || "Course not recorded"}</td>
                      <td>{item.phone || item.email || "No contact"}</td>
                      <td>
                        <span className={`status-pill ${admissionPillClass(tone)}`}>{stageLabel(item)}</span>
                      </td>
                      <td>{open ? (item.next_action || "Needs attention") : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      {total > 0 ? (
        <Pager
          from={start}
          to={end}
          total={total}
          page={page}
          pages={pages}
          onPage={(nextPage) => setParams(withParam(params, "page", nextPage <= 1 ? "" : String(nextPage)))}
        />
      ) : null}
      {filtersOpen ? (
        <StudentDialog title="Filters" onClose={() => setFiltersOpen(false)}>
          <form className="form-grid" onSubmit={applyFilters}>
            <label>Status
              <select aria-label="Status" value={filterDraft.status} onChange={(event) => setFilterDraft({ ...filterDraft, status: event.target.value })}>
                <option value="">Any</option>
                <option value="open">Open</option>
                <option value="converted">Enrolled</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <label>Readiness
              <select aria-label="Readiness" value={filterDraft.readiness} onChange={(event) => setFilterDraft({ ...filterDraft, readiness: event.target.value })}>
                <option value="">Any</option>
                <option value="needs_information">Needs information</option>
                <option value="needs_identity">Needs identity review</option>
                <option value="needs_batch">Choose a batch</option>
                <option value="ready">Ready for enrollment</option>
              </select>
            </label>
            <label>Created from
              <input type="date" aria-label="Created from" value={filterDraft.createdFrom} onChange={(event) => setFilterDraft({ ...filterDraft, createdFrom: event.target.value })} />
            </label>
            <label>Created to
              <input type="date" aria-label="Created to" value={filterDraft.createdTo} onChange={(event) => setFilterDraft({ ...filterDraft, createdTo: event.target.value })} />
            </label>
            <FilterActions onReset={() => setFilterDraft({ status: "", readiness: "", createdFrom: "", createdTo: "" })} onClose={() => setFiltersOpen(false)} />
          </form>
        </StudentDialog>
      ) : null}
      {adding ? (
        <AdmissionCreateDialog
          courses={courses}
          onClose={closeCreate}
          onSaved={(id) => {
            closeCreate();
            const next = keepPlaceScope(params, new URLSearchParams());
            next.set("admission", id);
            setParams(next);
            setRevision((value) => value + 1);
          }}
        />
      ) : null}
      {openAdmissionId ? (
        <AdmissionDetailDialog
          admissionId={openAdmissionId}
          session={session}
          onClose={closeAdmission}
          onOpenAdmission={(id) => {
            const next = new URLSearchParams(params);
            next.set("admission", id);
            setParams(next);
          }}
        />
      ) : null}
    </RegisterPage>
  );
}

/** Deep links land on the list with the detail popup open. */
export function AdmissionPage() {
  const { admissionId = "" } = useParams();
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.delete("returnTo");
  if (admissionId) next.set("admission", admissionId);
  const search = next.toString();
  return <Navigate to={search ? `/students/admissions?${search}` : "/students/admissions"} replace />;
}

function admissionActivityLabel(item: Activity) {
  if (item.note) return item.note.replace(/\.+$/, "");
  if (item.kind === "contact") return "Contact recorded";
  if (item.kind === "created") return "Created the application";
  if (item.kind === "identity") return "Identity confirmed";
  if (item.kind === "selection") return "Batch selected";
  if (item.kind === "converted" || item.kind === "enrolled") return "Enrolled";
  if (item.kind === "closed") return "Closed";
  if (item.kind === "reopened") return "Reopened";
  return item.kind || "Activity";
}

function AdmissionDetailDialog({
  admissionId,
  session,
  onClose,
  onOpenAdmission,
}: {
  admissionId: string;
  session: Session;
  onClose: () => void;
  onOpenAdmission: (id: string) => void;
}) {
  const navigate = useNavigate();
  const canManage = session.actions.includes("student.manage");
  const [admission, setAdmission] = useState<Admission | null>(null);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [options, setOptions] = useState<{ branches: Option[]; batches: Option[] }>({ branches: [], batches: [] });
  const [editing, setEditing] = useState(false);
  const [editDirty, setEditDirty] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [branchId, setBranchId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [error, setError] = useState("");
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeReason, setCloseReason] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [reopening, setReopening] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [focusField, setFocusField] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const [loading, setLoading] = useState(true);
  const enrollKey = useRef("");
  useRecordLabel(admission?.name || "");

  function load() {
    setLoading(true);
    api<Admission>(`/api/v1/admissions/${admissionId}`)
      .then((result) => {
        setAdmission(result);
        setBranchId(result.branch_id || "");
        setBatchId(result.batch_id || "");
        setError("");
      })
      .catch((reason: Error) => {
        setAdmission(null);
        setError(reason.message);
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    setAdmission(null);
    setEditing(false);
    setCorrecting(false);
    setFocusField("");
    setClosing(false);
    setReopening(false);
    setMatches(null);
    setActionsOpen(false);
    enrollKey.current = "";
    load();
    api<{ courses: CourseOption[] }>("/api/v1/catalog").then((catalog) => setCourses(coursesOf(catalog))).catch(() => undefined);
    if (canManage) {
      api<{ branches: Option[]; batches: Option[] }>("/api/v1/students/options?manage=true").then(setOptions).catch((reason: Error) => setError(reason.message || "Branches could not be loaded."));
    }
  }, [admissionId]);

  async function confirmIdentity(decision: string, studentId = "") {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/admissions/${admissionId}/identity`, {
        method: "POST",
        body: JSON.stringify({ decision, student_id: studentId, expected_updated_at: admission?.updated_at || "" }),
      });
      setMatches(null);
      notify(decision === "create" ? "Confirmed a new student." : "Confirmed the existing student.");
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Identity was not confirmed.");
    } finally {
      setSaving(false);
    }
  }

  async function saveSelection(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/admissions/${admissionId}/selection`, {
        method: "POST",
        body: JSON.stringify({ branch_id: branchId, batch_id: batchId, expected_updated_at: admission?.updated_at || "" }),
      });
      const batch = options.batches.find((item) => item.id === batchId);
      notify(batch ? `Selected ${batch.label}.` : "Saved the batch.");
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The batch was not saved.");
    } finally {
      setSaving(false);
    }
  }

  async function convert() {
    if (saving || !admission) return;
    setSaving(true);
    setError("");
    try {
      if (!enrollKey.current) enrollKey.current = crypto.randomUUID();
      const result = await api<{ id: string }>(`/api/v1/admissions/${admissionId}/convert`, {
        method: "POST",
        headers: { "Idempotency-Key": enrollKey.current },
        body: JSON.stringify({
          branch_id: admission.branch_id,
          batch_id: admission.batch_id,
          decision: admission.match_decision,
          student_id: admission.match_student_id,
          expected_updated_at: admission.updated_at || "",
        }),
      });
      notify(`Enrolled ${admission.name} in ${admission.batch_name || "the batch"}.`);
      onClose();
      navigate(`/students?student=${result.id}`);
    } catch (reason) {
      setSaving(false);
      if (reason instanceof ApiError && (reason.code === "admission.match" || reason.code === "admission.identity")) {
        setMatches(admission.matches || []);
        return;
      }
      setError(reason instanceof Error ? reason.message : "The student was not enrolled.");
    }
  }

  async function closeApplication(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/admissions/${admissionId}/close`, {
        method: "POST",
        body: JSON.stringify({ reason: closeReason, note: closeNote, expected_updated_at: admission?.updated_at || "" }),
      });
      setClosing(false);
      notify("Closed the application.");
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The application was not closed.");
    } finally {
      setSaving(false);
    }
  }

  async function reopenApplication(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/admissions/${admissionId}/reopen`, {
        method: "POST",
        body: JSON.stringify({ reason: reopenReason.trim(), expected_updated_at: admission?.updated_at || "" }),
      });
      setReopening(false);
      notify("Reopened the application.");
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The application was not reopened.");
    } finally {
      setSaving(false);
    }
  }

  const title = admission?.name || (loading ? "Application" : "Application not found");
  const batches = (admission?.batches || []).filter((item) => item.open && (!branchId || item.branch_id === branchId));
  const open = Boolean(admission && admission.status !== "converted" && admission.status !== "closed");
  const readiness = admission?.readiness || "";
  const selectionDirty = Boolean(admission) && (branchId !== (admission?.branch_id || "") || batchId !== (admission?.batch_id || ""));
  const selectedBatch = options.batches.find((item) => item.id === (admission?.batch_id || ""));
  const showActions = Boolean(admission) && (
    canManage
    || Boolean(admission?.student_id)
    || Boolean(admission?.batch_id)
  );
  const statusLine = admission
    ? `${admission.course_name || "Course not recorded"} · ${lifecycleLabel(admission)}`
    : "";
  function closeEditor() {
    setEditing(false);
    setCorrecting(false);
    setFocusField("");
    setEditDirty(false);
  }

  const branchOptions = useMemo(
    () => [{ value: "", label: "Choose" }, ...options.branches.map((item) => ({ value: item.id, label: item.label }))],
    [options.branches],
  );
  const batchOptions = useMemo(
    () => [
      { value: "", label: "Choose" },
      ...batches.map((item) => ({
        value: item.id,
        label: [item.name, [item.started_on, item.ended_on].filter(Boolean).join(" – "), item.open ? "" : "Closed"].filter(Boolean).join(" · "),
        disabled: !item.open,
      })),
    ],
    [batches],
  );
  const closureReasonOptions = useMemo(
    () => [{ value: "", label: "Choose" }, ...CLOSURE_REASONS.map((item) => ({ value: item, label: item }))],
    [],
  );

  return (
    <StudentDialog title={title} onClose={onClose} dirty={!saving && selectionDirty}>
      <div className="admission-detail-dialog">
        {admission ? (
          <p className="meta enquiry-detail-lead">
            {admission.reference ? `Admission ${admission.reference}` : "Admission"}
            {statusLine ? ` · ${statusLine}` : ""}
          </p>
        ) : null}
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
              {canManage && readiness === "needs_information" && open ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setEditDirty(false); setEditing(true); }}>
                  <Icon name="edit" />
                  <span className="register-bar-action-copy">
                    <strong>Complete details</strong>
                    <span>Fill missing application fields</span>
                  </span>
                </button>
              ) : null}
              {canManage && readiness === "needs_identity" && open ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setMatches(admission?.matches || []); }}>
                  <Icon name="view" />
                  <span className="register-bar-action-copy">
                    <strong>Confirm identity</strong>
                    <span>Match or create a student</span>
                  </span>
                </button>
              ) : null}
              {canManage && readiness === "ready" && open ? (
                <button type="button" role="menuitem" disabled={saving} onClick={() => { setActionsOpen(false); void convert(); }}>
                  <Icon name="add" />
                  <span className="register-bar-action-copy">
                    <strong>{saving ? "Enrolling…" : `Enroll in ${admission?.batch_name || selectedBatch?.label || "batch"}`}</strong>
                    <span>Create the enrollment</span>
                  </span>
                </button>
              ) : null}
              {canManage && open ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setEditDirty(false); setEditing(true); }}>
                  <Icon name="edit" />
                  <span className="register-bar-action-copy">
                    <strong>Edit application</strong>
                    <span>Update personal and course details</span>
                  </span>
                </button>
              ) : null}
              {canManage && open ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setClosing(true); }}>
                  <Icon name="clear" />
                  <span className="register-bar-action-copy">
                    <strong>Close application</strong>
                    <span>Keep history without enrolling</span>
                  </span>
                </button>
              ) : null}
              {canManage && admission?.status === "closed" ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setReopening(true); }}>
                  <Icon name="add" />
                  <span className="register-bar-action-copy">
                    <strong>Reopen application</strong>
                    <span>Continue from closed status</span>
                  </span>
                </button>
              ) : null}
              {canManage && admission?.status === "converted" ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setEditDirty(false); setCorrecting(true); setEditing(true); setFocusField("note"); }}>
                  <Icon name="edit" />
                  <span className="register-bar-action-copy">
                    <strong>Correct source record</strong>
                    <span>Does not change the student profile</span>
                  </span>
                </button>
              ) : null}
              {admission?.student_id ? (
                <Link role="menuitem" to={`/students?student=${admission.student_id}`} onClick={() => { setActionsOpen(false); onClose(); }}>
                  <Icon name="view" />
                  <span className="register-bar-action-copy">
                    <strong>Open student</strong>
                    <span>Go to the enrolled profile</span>
                  </span>
                </Link>
              ) : null}
              {admission?.batch_id ? (
                <Link
                  role="menuitem"
                  to={`/batches/${admission.batch_id}?branch_id=${admission.branch_id || ""}&course_id=${admission.course_id}&batch_id=${admission.batch_id}`}
                  onClick={() => { setActionsOpen(false); onClose(); }}
                >
                  <Icon name="view" />
                  <span className="register-bar-action-copy">
                    <strong>Open batch</strong>
                    <span>{admission.batch_name || "View the selected batch"}</span>
                  </span>
                </Link>
              ) : null}
            </Menu>
          </div>
        ) : null}
        {loading ? <p role="status">Loading application…</p> : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        {!loading && !admission ? <p>This application does not exist or is no longer available.</p> : null}
        {admission && open ? (
          <section className="readiness-block" aria-labelledby="admission-readiness">
            <h2 id="admission-readiness">Readiness</h2>
            <p className="meta"><strong>Status:</strong> {readinessLabel(readiness)}</p>
            <p className="meta"><strong>Next:</strong> {admission.next_action || "Complete the application"}</p>
            {readiness !== "ready" && readiness !== "enrolled" ? (
              <p className="meta">Saving the application updates details only. Enrollment is a separate step.</p>
            ) : null}
            {readiness === "unavailable" ? (
              <p>Requirements could not be loaded. <button type="button" className="quiet" onClick={() => load()}>Retry</button> before treating this application as ready.</p>
            ) : null}
            {(admission.requirements || []).filter((item) => item.state === "missing").length ? (
              <>
                <p className="meta"><strong>Still needed</strong></p>
                <ul>
                  {(admission.requirements || []).filter((item) => item.state === "missing").map((item) => (
                    <li key={item.key}>
                      {canManage ? <button type="button" className="quiet" onClick={() => { setEditDirty(false); setFocusField(item.field); setEditing(true); }}>{item.message}</button> : item.message}
                    </li>
                  ))}
                </ul>
              </>
            ) : (admission.requirements || []).length && readiness !== "unavailable" ? (
              <p className="meta">All listed requirements are complete.</p>
            ) : null}
            {(admission.repeats || []).length ? (
              <p className="meta">Related: another open application exists — {(admission.repeats || []).map((item, index) => (
                <span key={item.id}>
                  {index > 0 ? ", " : ""}
                  <button type="button" className="quiet" onClick={() => onOpenAdmission(item.id)}>{item.reference || item.name}</button>
                </span>
              ))}.</p>
            ) : null}
            {admission.prospect ? (
              <p className="meta">Related: enquiry prospect {admission.prospect.name}{admission.prospect.whatsapp ? ` · ${admission.prospect.whatsapp}` : ""}.</p>
            ) : null}
            {admission.enquiry_id ? (
              <p className="meta">Related: <Link to={`/students/enquiries?enquiry=${admission.enquiry_id}`} onClick={onClose}>Open source enquiry</Link>.</p>
            ) : null}
          </section>
        ) : null}
        {admission?.status === "closed" ? <p className="meta">Closed: {admission.closure_reason || "Closed"}.</p> : null}
        {admission?.status === "converted" ? (
          <p className="meta">This application is the historical source for the enrollment. Correcting it does not change the student profile. Use the student record for later edits.</p>
        ) : null}
        {admission && editing ? (
          <StudentDialog
            title={correcting ? "Correct source record" : "Edit application"}
            dirty={editDirty}
            onClose={closeEditor}
          >
            <div className="admission-edit-dialog">
              <AdmissionForm
                courses={courses}
                initial={admission}
                focusField={focusField}
                correction={correcting}
                onDirtyChange={setEditDirty}
                onCancel={closeEditor}
                onSaved={() => { closeEditor(); load(); }}
              />
            </div>
          </StudentDialog>
        ) : null}
        {admission ? (
          <div className="enquiry-record-body">
            <dl className="facts">
              <div><dt>Contact number</dt><dd>{admission.phone}</dd></div>
              <div><dt>Date of birth</dt><dd className={admission.date_of_birth ? undefined : "is-empty"}>{formatDisplayDate(admission.date_of_birth)}</dd></div>
              <div><dt>Gender</dt><dd className={admission.gender ? undefined : "is-empty"}>{admission.gender || "Not recorded"}</dd></div>
              <div><dt>Blood group</dt><dd className={admission.blood_group ? undefined : "is-empty"}>{admission.blood_group || "Not recorded"}</dd></div>
              <div className="span-2"><dt>Email</dt><dd className={admission.email ? undefined : "is-empty"}>{admission.email || "Not recorded"}</dd></div>
              <div className="span-2"><dt>Address</dt><dd className={admission.street ? undefined : "is-empty"}>{[admission.street, admission.address_line_2, admission.place, admission.district, admission.state, admission.pin].filter(Boolean).join(", ") || "Not recorded"}</dd></div>
              <div><dt>Parent or guardian</dt><dd className={admission.guardian_name ? undefined : "is-empty"}>{admission.guardian_name || "Not recorded"}</dd></div>
              <div><dt>Parent contact</dt><dd className={admission.guardian_phone ? undefined : "is-empty"}>{admission.guardian_phone || "Not recorded"}</dd></div>
            </dl>
            <details className="optional-details" open={admission.academic_records.length > 0}>
              <summary>Previous education</summary>
              <div className="optional-details-body">
                {admission.academic_records.length === 0 ? <p className="meta">No academic records yet.</p> : <RecordTable records={admission.academic_records} />}
              </div>
            </details>
            {admission.course_answers.length ? (
              <details className="optional-details" open>
                <summary>Course requirements</summary>
                <div className="optional-details-body">
                  <dl className="facts">
                    {admission.course_answers.map((item) => (
                      <div key={item.question_id} className="span-2"><dt>{item.label || "Question"}</dt><dd className={item.value ? undefined : "is-empty"}>{item.value || "Not recorded"}</dd></div>
                    ))}
                  </dl>
                </div>
              </details>
            ) : null}
            {(admission.business_answers || []).length ? (
              <details className="optional-details">
                <summary>Additional information</summary>
                <div className="optional-details-body">
                  <dl className="facts">
                    {(admission.business_answers || []).map((item) => (
                      <div key={item.question_id} className="span-2"><dt>{item.label || "Question"}</dt><dd className={item.value ? undefined : "is-empty"}>{item.value || "Not recorded"}</dd></div>
                    ))}
                  </dl>
                </div>
              </details>
            ) : null}
            {canManage && (readiness === "needs_batch" || readiness === "ready") ? (
              <form className="form-grid" id="batch" onSubmit={(event) => void saveSelection(event)}>
                <h2 className="span-2">Batch</h2>
                {admission.match_decision === "attach" ? <p className="span-2 meta">This application will enroll the confirmed existing student. Their current profile is left unchanged.</p> : null}
                {admission.match_decision === "create" ? <p className="span-2 meta">This application will create a new student.</p> : null}
                <label>Branch
                  <Choice
                    aria-label="Branch"
                    value={branchId}
                    options={branchOptions}
                    onChange={(value) => { setBranchId(value); setBatchId(""); setError(""); }}
                  />
                </label>
                <label>Batch
                  <Choice
                    aria-label="Batch"
                    value={batchId}
                    options={batchOptions}
                    onChange={(value) => { setBatchId(value); setError(""); }}
                  />
                </label>
                <div className="dialog-actions span-2">
                  <button type="submit" className="secondary" disabled={saving || !branchId || !batchId || !selectionDirty}>{saving ? "Saving…" : "Save batch"}</button>
                </div>
              </form>
            ) : null}
            <section className="enquiry-activity" aria-labelledby="admission-activity">
              <h2 id="admission-activity">
                Activity
                {(admission.activity || []).length ? (
                  <span className="meta">{(admission.activity || []).length}</span>
                ) : null}
              </h2>
              {(admission.activity || []).length === 0 ? <p className="meta">No activity yet.</p> : (
                <ol className="activity-feed">
                  {[...(admission.activity || [])]
                    .sort((left, right) => {
                      const byDate = (right.at || "").slice(0, 10).localeCompare((left.at || "").slice(0, 10));
                      return byDate || (right.id || "").localeCompare(left.id || "");
                    })
                    .map((item) => (
                      <li key={item.id} data-kind={item.kind || "activity"}>
                        <span className="activity-feed-mark" aria-hidden="true" />
                        <div className="activity-feed-body">
                          <div className="activity-feed-head">
                            <span className="meta activity-feed-when">
                              {formatDisplayDate(item.at)}
                              {item.actor ? ` · ${item.actor}` : ""}
                            </span>
                            <strong>{admissionActivityLabel(item)}</strong>
                          </div>
                        </div>
                      </li>
                    ))}
                </ol>
              )}
            </section>
          </div>
        ) : null}
        {matches ? (
          <StudentDialog title="Confirm identity" onClose={() => setMatches(null)}>
            <p>Choose an existing student when the details identify the same person, or create a separate student. A shared name or phone number is not proof.</p>
            {matches.length === 0 ? <p>No existing student matches this name and contact number.</p> : null}
            {matches.map((item) => (
              <div className="title-row" key={item.id}>
                <div>
                  <p>{item.display_name} · {item.student_code} · {item.phone}</p>
                  {(item.differences || []).length ? <ul>{item.differences?.map((difference) => <li key={difference.field}>{difference.label}: application {difference.application}, student {difference.student}. The student profile stays as it is.</li>)}</ul> : <p>No differing profile fields are recorded.</p>}
                </div>
                <button type="button" disabled={saving} onClick={() => void confirmIdentity("attach", item.id)}>Use this student</button>
              </div>
            ))}
            <div className="dialog-actions">
              <button type="button" className="quiet" onClick={() => setMatches(null)}>Cancel</button>
              <button type="button" disabled={saving} onClick={() => void confirmIdentity("create")}>Create a separate student</button>
            </div>
          </StudentDialog>
        ) : null}
        {closing ? (
          <StudentDialog title="Close application" dirty={Boolean(closeReason || closeNote)} onClose={() => setClosing(false)}>
            <form className="form-grid" onSubmit={(event) => void closeApplication(event)}>
              <label className="span-2">Reason
                <Choice aria-label="Closure reason" value={closeReason} options={closureReasonOptions} onChange={setCloseReason} />
              </label>
              <label className="span-2">Note
                <textarea aria-label="Closure note" value={closeNote} onChange={(event) => setCloseNote(event.target.value)} />
              </label>
              <div className="dialog-actions span-2">
                <button type="button" className="secondary" onClick={() => setClosing(false)}>Cancel</button>
                <button type="submit" disabled={saving || !closeReason}>{saving ? "Closing…" : "Close application"}</button>
              </div>
            </form>
          </StudentDialog>
        ) : null}
        {reopening ? (
          <StudentDialog title="Reopen application" dirty={Boolean(reopenReason)} onClose={() => setReopening(false)}>
            <form className="form-grid" onSubmit={(event) => void reopenApplication(event)}>
              <label className="span-2">Reason
                <textarea aria-label="Reopen reason" required value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} />
              </label>
              <div className="dialog-actions span-2">
                <button type="button" className="secondary" onClick={() => setReopening(false)}>Cancel</button>
                <button type="submit" disabled={saving || !reopenReason.trim()}>{saving ? "Reopening…" : "Reopen"}</button>
              </div>
            </form>
          </StudentDialog>
        ) : null}
      </div>
    </StudentDialog>
  );
}

export function AdmissionCreatePage() {
  return <Navigate to="/students/admissions?new=1" replace />;
}

function AdmissionCreateDialog({ courses, onClose, onSaved }: { courses: CourseOption[]; onClose: () => void; onSaved: (id: string) => void }) {
  const [dirty, setDirty] = useState(false);
  return (
    <StudentDialog title="New admission" dirty={dirty} onClose={onClose}>
      <div className="admission-create-dialog">
        <p className="meta">Contact and course are enough to start. Personal details and education can wait.</p>
        <AdmissionForm courses={courses} onDirtyChange={setDirty} onCancel={onClose} onSaved={onSaved} />
      </div>
    </StudentDialog>
  );
}

function RecordTable({ records }: { records: AcademicRecord[] }) {
  return (
    <div className="table-wrap">
      <table className="people-table">
        <caption className="sr-only">Academic records</caption>
        <thead><tr><th>Qualification</th><th>Stream</th><th>Institution</th><th>Mark</th><th>Year</th><th>Board</th></tr></thead>
        <tbody>
          {records.map((item, index) => (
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
  );
}

function AdmissionForm({ courses, initial, onSaved, onCancel, onDirtyChange, focusField = "", correction = false }: { courses: CourseOption[]; initial?: Admission; onSaved: (id: string) => void; onCancel?: () => void; onDirtyChange?: (dirty: boolean) => void; focusField?: string; correction?: boolean }) {
  const [courseId, setCourseId] = useState(initial?.course_id || "");
  const [questions, setQuestions] = useState<Question[]>(initial?.questions || []);
  const [questionsFailed, setQuestionsFailed] = useState(false);
  const [businessFailed, setBusinessFailed] = useState(false);
  const [questionAttempt, setQuestionAttempt] = useState(0);
  const [courseNote, setCourseNote] = useState("");
  const [episodeNote, setEpisodeNote] = useState("");
  const [correctionNote, setCorrectionNote] = useState("");
  const [name, setName] = useState(initial?.name || "");
  const [phone, setPhone] = useState(initial?.phone || "");
  const [dob, setDob] = useState(initial?.date_of_birth || "");
  const [gender, setGender] = useState(initial?.gender || "");
  const [blood, setBlood] = useState(initial?.blood_group || "");
  const [email, setEmail] = useState(initial?.email || "");
  const [street, setStreet] = useState(initial?.street || "");
  const [line2, setLine2] = useState(initial?.address_line_2 || "");
  const [place, setPlace] = useState(initial?.place || "");
  const [district, setDistrict] = useState(initial?.district || "");
  const [stateName, setStateName] = useState(initial?.state || "");
  const [pin, setPin] = useState(initial?.pin || "");
  const [guardian, setGuardian] = useState(initial?.guardian_name || "");
  const [guardianPhone, setGuardianPhone] = useState(initial?.guardian_phone || "");
  const [records, setRecords] = useState<AcademicRecord[]>(initial?.academic_records.length ? initial.academic_records : [{ ...EMPTY_RECORD }]);
  const [answers, setAnswers] = useState<Record<string, string>>(Object.fromEntries((initial?.course_answers || []).map((item) => [item.question_id, item.value])));
  const [businessQuestions, setBusinessQuestions] = useState<Question[]>([]);
  const [business, setBusiness] = useState<Record<string, string>>(Object.fromEntries((initial?.business_answers || []).map((item) => [item.question_id, item.value])));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [repeatRequired, setRepeatRequired] = useState((initial?.repeats?.length ?? 0) > 0);
  const [tab, setTab] = useState<AdmissionCreateTab>(() => focusField ? admissionTabForField(focusField) : "application");
  const stored = (list: Answer[] | undefined, id: string) => list?.find((item) => item.question_id === id)?.value || "";
  const activeQuestions = questions.filter((item) => !item.retired);
  const activeBusiness = businessQuestions.filter((item) => !item.retired);
  const dirty = !saving && (
    name !== (initial?.name || "")
    || phone !== (initial?.phone || "")
    || courseId !== (initial?.course_id || "")
    || dob !== (initial?.date_of_birth || "")
    || gender !== (initial?.gender || "")
    || blood !== (initial?.blood_group || "")
    || email !== (initial?.email || "")
    || street !== (initial?.street || "")
    || line2 !== (initial?.address_line_2 || "")
    || place !== (initial?.place || "")
    || district !== (initial?.district || "")
    || stateName !== (initial?.state || "")
    || pin !== (initial?.pin || "")
    || guardian !== (initial?.guardian_name || "")
    || guardianPhone !== (initial?.guardian_phone || "")
    || questions.some((item) => (answers[item.id] || "") !== stored(initial?.course_answers, item.id))
    || businessQuestions.some((item) => (business[item.id] || "") !== stored(initial?.business_answers, item.id))
    || JSON.stringify(records) !== JSON.stringify(initial?.academic_records?.length ? initial.academic_records : [{ ...EMPTY_RECORD }])
  );
  useUnsaved(dirty);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  useEffect(() => {
    if ((initial?.repeats?.length ?? 0) > 0) setRepeatRequired(true);
  }, [initial?.repeats]);

  useEffect(() => {
    if (!focusField) return;
    setTab(admissionTabForField(focusField));
  }, [focusField]);

  useEffect(() => {
    if (!focusField) return;
    const handle = window.setTimeout(() => document.getElementById(`field-${focusField}`)?.focus(), 0);
    return () => window.clearTimeout(handle);
  }, [focusField, tab, questions, businessQuestions]);

  useEffect(() => {
    if (!courseId) {
      setQuestions([]);
      setQuestionsFailed(false);
      return;
    }
    api<{ items: Question[] }>(`/api/v1/courses/${courseId}/questions`)
      .then((result) => { setQuestions(result.items); setQuestionsFailed(false); })
      .catch(() => { setQuestions([]); setQuestionsFailed(true); });
  }, [courseId, questionAttempt]);

  useEffect(() => {
    if (!initial?.id || !courseId || courseId === initial.course_id) {
      setCourseNote("");
      return;
    }
    api<{ message: string }>(`/api/v1/admissions/${initial.id}/course-change?course_id=${courseId}`)
      .then((result) => setCourseNote(result.message))
      .catch((reason: Error) => setCourseNote(reason.message || "The course change could not be reviewed."));
  }, [courseId, initial]);

  useEffect(() => {
    api<{ items: Question[] }>("/api/v1/form-questions?form=admission")
      .then((result) => { setBusinessQuestions(result.items); setBusinessFailed(false); })
      .catch(() => { setBusinessQuestions([]); setBusinessFailed(true); setError("Questions could not be loaded."); });
  }, [questionAttempt]);

  function updateRecord(index: number, key: keyof AcademicRecord, value: string) {
    setRecords((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item));
  }

  const courseOptions = useMemo(
    () => [{ value: "", label: "Choose" }, ...courses.map((item) => ({ value: item.id, label: item.name }))],
    [courses],
  );
  const genderOptions = useMemo(
    () => [{ value: "", label: "Not recorded" }, ...GENDERS.map((item) => ({ value: item, label: item }))],
    [],
  );
  const bloodOptions = useMemo(
    () => [{ value: "", label: "Not recorded" }, ...BLOOD.map((item) => ({ value: item, label: item }))],
    [],
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const body = {
      course_id: courseId,
      name,
      phone,
      date_of_birth: dob,
      gender,
      blood_group: blood,
      email,
      street,
      address_line_2: line2,
      place,
      district,
      state: stateName,
      pin,
      guardian_name: guardian,
      guardian_phone: guardianPhone,
      academic_records: records,
      course_answers: questions.map((item) => ({ question_id: item.id, value: answers[item.id] || "" })),
      business_answers: businessQuestions.map((item) => ({ question_id: item.id, value: business[item.id] || "" })),
      episode_note: episodeNote,
      confirm_course_change: Boolean(initial && courseId !== initial.course_id),
      expected_updated_at: initial?.updated_at || "",
    };
    try {
      const saved = correction && initial
        ? await api<{ id: string }>(`/api/v1/admissions/${initial.id}/correction`, { method: "POST", body: JSON.stringify({ ...body, note: correctionNote }) })
        : initial
        ? await api<{ id: string }>(`/api/v1/admissions/${initial.id}`, { method: "PATCH", body: JSON.stringify(body) })
        : await api<{ id: string }>("/api/v1/admissions", { method: "POST", body: JSON.stringify(body) });
      notify(`Saved ${name}.`);
      onSaved(saved.id || initial?.id || "");
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "admission.repeat") {
        setRepeatRequired(true);
      }
      setError(reason instanceof Error ? reason.message : "The admission was not saved.");
      setSaving(false);
    }
  }

  const applicationFields = (
    <>
      {correction ? (
        <label className="span-2">What this correction changes
          <textarea id="field-note" required value={correctionNote} aria-label="What this correction changes" onChange={(event) => setCorrectionNote(event.target.value)} placeholder="Required. Short note of what you are correcting." />
        </label>
      ) : null}
      <label>Name
        <input value={name} required={tab === "application"} onChange={(event) => setName(event.target.value)} />
      </label>
      <label>Contact number
        <input id="field-phone" value={phone} onChange={(event) => setPhone(event.target.value)} />
      </label>
      <label className="span-2">Course
        <Choice id="field-course_id" aria-label="Course" value={courseId} options={courseOptions} onChange={setCourseId} />
      </label>
      {courseNote ? <p className="span-2" role="status">{courseNote}</p> : null}
      {questionsFailed ? <p className="span-2 error" role="alert">Course questions could not be loaded. <button type="button" onClick={() => setQuestionAttempt((value) => value + 1)}>Retry</button></p> : null}
      {businessFailed ? <p className="span-2 error" role="alert">Additional questions could not be loaded. <button type="button" onClick={() => setQuestionAttempt((value) => value + 1)}>Retry</button></p> : null}
      {activeQuestions.length ? (
        <>
          <h2 className="span-2">Course requirements</h2>
          <AnswerFields questions={questions} answers={answers} onChange={(id, value) => setAnswers({ ...answers, [id]: value })} requiredNote="required to enroll" />
        </>
      ) : null}
      {activeBusiness.length ? (
        <>
          <h2 className="span-2">Additional information</h2>
          <AnswerFields questions={businessQuestions} answers={business} onChange={(id, value) => setBusiness({ ...business, [id]: value })} requiredNote="required to enroll" />
        </>
      ) : null}
      {repeatRequired ? (
        <label className="span-2">Reason for another application
          <input id="field-episode_note" value={episodeNote} required={tab === "application"} onChange={(event) => setEpisodeNote(event.target.value)} />
        </label>
      ) : null}
    </>
  );

  const personalFields = (
    <>
      <label>Date of birth
        <input type="date" value={dob} onChange={(event) => setDob(event.target.value)} />
      </label>
      <label>Gender
        <Choice aria-label="Gender" compact value={gender} options={genderOptions} onChange={setGender} />
      </label>
      <label>Blood group
        <Choice aria-label="Blood group" compact value={blood} options={bloodOptions} onChange={setBlood} />
      </label>
      <label>Email
        <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="span-2">Address line 1
        <input value={street} onChange={(event) => setStreet(event.target.value)} />
      </label>
      <label className="span-2">Address line 2
        <input value={line2} onChange={(event) => setLine2(event.target.value)} />
      </label>
      <label>City
        <input value={place} onChange={(event) => setPlace(event.target.value)} />
      </label>
      <label>District
        <input value={district} onChange={(event) => setDistrict(event.target.value)} />
      </label>
      <label>State
        <input value={stateName} onChange={(event) => setStateName(event.target.value)} />
      </label>
      <label>PIN
        <input value={pin} inputMode="numeric" maxLength={6} onChange={(event) => setPin(event.target.value)} />
      </label>
      <label>Parent or guardian
        <input value={guardian} onChange={(event) => setGuardian(event.target.value)} />
      </label>
      <label>Parent contact
        <input value={guardianPhone} onChange={(event) => setGuardianPhone(event.target.value)} />
      </label>
    </>
  );

  const educationFields = (
    <>
      {records.map((record, index) => (
        <div className="span-2 form-grid" key={index}>
          <label>Qualification
            <input value={record.qualification} aria-label={`Qualification ${index + 1}`} onChange={(event) => updateRecord(index, "qualification", event.target.value)} />
          </label>
          <label>Stream or department
            <input value={record.stream} aria-label={`Stream ${index + 1}`} onChange={(event) => updateRecord(index, "stream", event.target.value)} />
          </label>
          <label className="span-2">Institution
            <input value={record.institution} aria-label={`Institution ${index + 1}`} onChange={(event) => updateRecord(index, "institution", event.target.value)} />
          </label>
          <label>Mark
            <input value={record.mark} aria-label={`Mark ${index + 1}`} onChange={(event) => updateRecord(index, "mark", event.target.value)} />
          </label>
          <label>Year of passing
            <input value={record.year_of_passing} inputMode="numeric" maxLength={4} aria-label={`Year ${index + 1}`} onChange={(event) => updateRecord(index, "year_of_passing", event.target.value)} />
          </label>
        </div>
      ))}
      <div className="span-2">
        <button type="button" className="quiet" onClick={() => setRecords((current) => [...current, { ...EMPTY_RECORD }])}>Add academic record</button>
      </div>
    </>
  );

  const actions = (
    <>
      {error ? <p className="error span-2" role="alert">{error}</p> : null}
      {correction && !correctionNote.trim() ? <p className="meta span-2" role="status">Enter what this correction changes before saving.</p> : null}
      <div className="dialog-actions span-2">
        {onCancel ? <button type="button" className="secondary" onClick={() => { void requestDiscard(dirty).then((ok) => { if (ok) onCancel(); }); }}>Cancel</button> : <Link className="secondary" to="/students/admissions">Cancel</Link>}
        <button type="submit" disabled={saving || !name.trim() || !courseId || questionsFailed || businessFailed || (correction && !correctionNote.trim()) || (repeatRequired && !episodeNote.trim())}>{saving ? "Saving…" : correction ? "Save correction" : "Save application"}</button>
      </div>
    </>
  );

  return (
    <form className={initial ? "admission-form-tabs form-bounded" : "admission-create-form"} onSubmit={(event) => {
      if (!name.trim() || !courseId || (repeatRequired && !episodeNote.trim())) setTab("application");
      void save(event);
    }}>
      <nav
        className="page-tabs"
        role="tablist"
        aria-label="Admission sections"
        onKeyDown={(event) => moveTab(event, ADMISSION_CREATE_TABS, tab, setTab)}
      >
        <button type="button" role="tab" id="admission-tab-application" aria-controls="admission-panel-application" aria-selected={tab === "application"} onClick={() => setTab("application")}>Application</button>
        <button type="button" role="tab" id="admission-tab-personal" aria-controls="admission-panel-personal" aria-selected={tab === "personal"} onClick={() => setTab("personal")}>Personal</button>
        <button type="button" role="tab" id="admission-tab-education" aria-controls="admission-panel-education" aria-selected={tab === "education"} onClick={() => setTab("education")}>Education</button>
      </nav>
      <div
        className="admission-tab-panel form-grid"
        role="tabpanel"
        id="admission-panel-application"
        aria-labelledby="admission-tab-application"
        hidden={tab !== "application"}
      >
        {applicationFields}
      </div>
      <div
        className="admission-tab-panel form-grid"
        role="tabpanel"
        id="admission-panel-personal"
        aria-labelledby="admission-tab-personal"
        hidden={tab !== "personal"}
      >
        {personalFields}
      </div>
      <div
        className="admission-tab-panel form-grid"
        role="tabpanel"
        id="admission-panel-education"
        aria-labelledby="admission-tab-education"
        hidden={tab !== "education"}
      >
        {educationFields}
      </div>
      {actions}
    </form>
  );
}

export { EnquiriesPage, EnquiryPage, EnquiryImportPage };
