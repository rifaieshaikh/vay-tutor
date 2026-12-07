import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ListToolbar, Pager } from "../academics/lists";
import { ApiError, api, Session } from "../api";
import { formatDisplayDate } from "../format";
import { useUnsaved } from "../guard";
import { notify } from "../notify";
import { useRecordLabel } from "../orientation";
import { FilterActions, Icon, keepPlaceScope, Menu, RadioGroup, requestDiscard, scopedNewHref, StudentDialog } from "../ui";
import { AnswerFields, Question } from "./questions";
import { useViewportTablePageSize } from "./viewportPage";
import { RegisterPage } from "../layouts/PageShells";

type CourseOption = { id: string; name: string };
type Answer = { question_id: string; label?: string; value: string };
type FollowUp = { id: string; at: string; note: string; interest: string; next_on: string; actor?: string };
type Activity = { id: string; kind: string; at: string; note: string; actor?: string };
type Enquiry = {
  id: string;
  reference?: string;
  prospect_id?: string;
  name: string;
  whatsapp: string;
  email?: string;
  present_institution: string;
  course_id: string;
  course_name: string;
  interest: string;
  references: string;
  details: string;
  status?: string;
  stage?: string;
  next_action?: string;
  next_on?: string;
  follow_up_state?: string;
  last_contact_on?: string;
  closure_reason?: string;
  closure_note?: string;
  questions?: Question[];
  answers?: Answer[];
  follow_ups: FollowUp[];
  activity?: Activity[];
  admission_id: string | null;
  related_count?: number;
  today?: string;
};
type Prospect = {
  id: string;
  name: string;
  whatsapp: string;
  email: string;
  enquiries: { id: string; course_id: string; status: string; reference: string }[];
};

const INTERESTS = ["High", "Medium", "Low"];
const CLOSURE_REASONS = ["Not interested", "Joined elsewhere", "Unable to contact", "Duplicate entry", "Created by mistake", "Other"];
const SORTS = [
  { value: "created:desc", label: "Newest" },
  { value: "created:asc", label: "Oldest" },
  { value: "name:asc", label: "Name A to Z" },
  { value: "name:desc", label: "Name Z to A" },
  { value: "next_on:asc", label: "Next follow-up, earliest" },
  { value: "next_on:desc", label: "Next follow-up, latest" },
  { value: "last_contact:desc", label: "Last contact, newest" },
  { value: "last_contact:asc", label: "Last contact, oldest" },
];

function coursesOf(catalog: { courses: CourseOption[] } | null) {
  return [...(catalog?.courses || [])].sort((left, right) => left.name.localeCompare(right.name));
}

function withParam(params: URLSearchParams, key: string, value: string) {
  const next = new URLSearchParams(params);
  if (value) next.set(key, value);
  else next.delete(key);
  if (key !== "page") next.delete("page");
  return next;
}

function followUpWhen(item: Enquiry) {
  if (item.status === "converted" || item.admission_id) return "Converted";
  if (item.status === "closed") return "Closed";
  if (!item.next_on) return "Unscheduled";
  const timing = item.follow_up_state === "overdue" ? "Overdue" : item.follow_up_state === "today" ? "Today" : "Upcoming";
  return `${formatDisplayDate(item.next_on)} · ${timing}`;
}

function enquiryPillClass(item: Enquiry) {
  if (item.status === "converted" || item.admission_id) return "is-active";
  if (item.status === "closed") return "is-archived";
  if (item.follow_up_state === "overdue") return "is-submitted";
  if (!item.next_on || item.follow_up_state === "today" || item.follow_up_state === "upcoming") return "is-submitted";
  return "is-draft";
}

function sortToken(params: URLSearchParams) {
  if ((params.get("view") || "") === "needs" || params.get("sort") === "needs") return "needs";
  const sort = params.get("sort") || "created";
  const direction = params.get("direction") || (sort === "name" || sort === "next_on" ? "asc" : "desc");
  return `${sort}:${direction}`;
}

export function EnquiriesPage({ session }: { session: Session }) {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") || "";
  const followUp = params.get("follow_up") || "";
  const courseId = params.get("course_id") || "";
  const stage = params.get("stage") || "";
  const interest = params.get("interest") || "";
  const closure = params.get("closure_reason") || "";
  const createdFrom = params.get("created_from") || "";
  const createdTo = params.get("created_to") || "";
  const nextFrom = params.get("next_from") || "";
  const nextTo = params.get("next_to") || "";
  const query = params.get("q") || "";
  const sort = params.get("sort") || "";
  const direction = params.get("direction") || "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const canManage = session.actions.includes("student.manage");
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageSize = useViewportTablePageSize(viewportRef);
  const [items, setItems] = useState<Enquiry[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [draft, setDraft] = useState(query);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [adding, setAdding] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [filterDraft, setFilterDraft] = useState({ interest, stage, followUp, createdFrom, createdTo, nextFrom, nextTo, closure });
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const localFiltered = Boolean(query || followUp || stage || interest || closure || createdFrom || createdTo || nextFrom || nextTo || view || (sort && sort !== "needs"));

  useEffect(() => { setDraft(query); }, [query]);
  useEffect(() => {
    const handle = window.setTimeout(() => {
      if (draft === query) return;
      const next = withParam(params, "q", draft.trim());
      next.delete("view");
      setParams(next);
    }, 300);
    return () => window.clearTimeout(handle);
  }, [draft, query, params, setParams]);

  useEffect(() => {
    const search = new URLSearchParams();
    if (query) search.set("q", query);
    if (followUp) search.set("follow_up", followUp);
    if (courseId) search.set("course_id", courseId);
    if (stage) search.set("stage", stage);
    if (interest) search.set("interest", interest);
    if (closure) search.set("closure_reason", closure);
    if (createdFrom) search.set("created_from", createdFrom);
    if (createdTo) search.set("created_to", createdTo);
    if (nextFrom) search.set("next_from", nextFrom);
    if (nextTo) search.set("next_to", nextTo);
    if (sort) search.set("sort", sort);
    if (direction) search.set("direction", direction);
    search.set("page", String(page));
    search.set("page_size", String(pageSize));
    let cancelled = false;
    setLoading(true);
    api<{ items: Enquiry[]; total: number; pages: number }>(`/api/v1/enquiries?${search.toString()}`)
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.total);
        setPages(result.pages);
        setError("");
      })
      .catch((reason: Error) => { if (!cancelled) setError(reason.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    api<{ courses: CourseOption[] }>("/api/v1/catalog").then((catalog) => { if (!cancelled) setCourses(coursesOf(catalog)); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [followUp, courseId, stage, interest, closure, createdFrom, createdTo, nextFrom, nextTo, query, page, pageSize, revision, sort, direction]);

  useEffect(() => {
    if (total === 0) return;
    if (page > pages && pages >= 1) setParams(withParam(params, "page", String(pages)));
  }, [page, pages, total, params, setParams]);

  function applySort(value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("view");
    if (value === "needs") {
      next.set("view", "needs");
      next.set("follow_up", "due");
      next.set("sort", "needs");
      next.delete("direction");
    } else {
      const [nextSort, nextDirection] = value.split(":");
      if (nextSort === "created" && nextDirection === "desc") {
        next.delete("sort");
        next.delete("direction");
      } else {
        next.set("sort", nextSort);
        next.set("direction", nextDirection);
      }
    }
    setParams(next);
  }

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    const next = keepPlaceScope(params, new URLSearchParams());
    if (query) next.set("q", query);
    if (sort && sort !== "needs") next.set("sort", sort);
    else if (filterDraft.followUp === "due") next.set("sort", "needs");
    if (direction && sort !== "needs" && filterDraft.followUp !== "due") next.set("direction", direction);
    const write = (key: string, value: string) => { if (value) next.set(key, value); else next.delete(key); };
    write("interest", filterDraft.interest);
    write("stage", filterDraft.stage);
    write("follow_up", filterDraft.followUp);
    write("created_from", filterDraft.createdFrom);
    write("created_to", filterDraft.createdTo);
    write("next_from", filterDraft.nextFrom);
    write("next_to", filterDraft.nextTo);
    write("closure_reason", filterDraft.closure);
    setParams(next);
    setFiltersOpen(false);
  }

  function openFilters() {
    setFilterDraft({
      interest,
      stage: stage || (view === "converted" ? "converted" : ""),
      followUp: followUp || (view === "needs" ? "due" : ""),
      createdFrom,
      createdTo,
      nextFrom,
      nextTo,
      closure,
    });
    setFiltersOpen(true);
    setAddOpen(false);
  }

  function clearLocalFilters() {
    const next = keepPlaceScope(params, new URLSearchParams());
    if (query) next.set("q", query);
    setParams(next);
  }

  const chips: { key: string; label: string }[] = [];
  if (courseId) {
    const courseName = courses.find((item) => item.id === courseId)?.name;
    chips.push({ key: "course_id", label: courseName ? `Course: ${courseName}` : "Selected course" });
  }
  if (followUp) chips.push({ key: "follow_up", label: followUp === "due" ? "Needs follow-up" : followUp === "admitted" ? "Converted" : followUp[0].toUpperCase() + followUp.slice(1) });
  if (stage) chips.push({ key: "stage", label: stage[0].toUpperCase() + stage.slice(1) });
  if (interest) chips.push({ key: "interest", label: interest });
  if (closure) chips.push({ key: "closure_reason", label: closure });
  if (createdFrom || createdTo) chips.push({ key: "created", label: `Created ${createdFrom || "…"} to ${createdTo || "…"}` });
  if (nextFrom || nextTo) chips.push({ key: "next", label: `Next follow-up ${nextFrom || "…"} to ${nextTo || "…"}` });
  if (query) chips.push({ key: "q", label: query });
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const importHref = scopedNewHref("/students/enquiries/import", params);
  const openEnquiryId = params.get("enquiry") || "";

  function enquiryHref(id: string) {
    const next = new URLSearchParams(params);
    next.set("enquiry", id);
    return `/students/enquiries?${next.toString()}`;
  }

  function closeEnquiry() {
    const next = new URLSearchParams(params);
    next.delete("enquiry");
    setParams(next);
    setRevision((value) => value + 1);
  }

  const enquirySortOptions = [
    ...(view === "needs" || sortToken(params) === "needs" ? [["needs", "Needs follow-up order"] as const] : []),
    ...SORTS.map((item) => [item.value, item.label] as const),
  ];

  return (
    <RegisterPage>
      <ListToolbar
        title="Enquiries"
        searchLabel="Search enquiries"
        placeholder="Search name, contact, or reference"
        query={draft}
        onQuery={setDraft}
        onSearch={() => { const next = withParam(params, "q", draft.trim()); next.delete("view"); setParams(next); }}
        sort={sortToken(params)}
        sortOptions={enquirySortOptions}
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
                <strong>New enquiry</strong>
                <span>Capture one lead</span>
              </span>
            </button>
            <Link role="menuitem" to={importHref} onClick={() => setAddOpen(false)}>
              <Icon name="import" />
              <span className="register-bar-action-copy">
                <strong>Import enquiries</strong>
                <span>Upload a spreadsheet</span>
              </span>
            </Link>
          </Menu>
        ) : null}
        summary={loading || error ? (loading ? "Loading enquiries…" : "Enquiries could not be loaded.") : undefined}
        chips={chips}
        onRemove={(key) => {
          const next = new URLSearchParams(params);
          next.delete("view");
          next.delete("page");
          if (key === "created") { next.delete("created_from"); next.delete("created_to"); }
          else if (key === "next") { next.delete("next_from"); next.delete("next_to"); }
          else if (key === "course_id") { next.delete("course_id"); next.delete("batch_id"); }
          else if (key === "q") setDraft("");
          else next.delete(key);
          if (key === "q") next.delete("q");
          setParams(next);
        }}
        onClear={clearLocalFilters}
        filtered={localFiltered}
      />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {error ? <button type="button" className="secondary" onClick={() => setRevision((value) => value + 1)}>Retry</button> : null}
      {!error && items.length === 0 && !loading ? <p>{localFiltered || courseId ? "No enquiries match." : "No enquiries yet."}</p> : null}
      <div ref={viewportRef}>
        {items.length > 0 ? (
          <div className="table-wrap">
            <table className="people-table">
              <caption className="sr-only">Enquiries for the current filters</caption>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Course</th>
                  <th>Contact</th>
                  <th>Status</th>
                  <th>Follow-up</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const converted = Boolean(item.status === "converted" && item.admission_id);
                  const closed = item.status === "closed";
                  const open = !converted && !closed;
                  const statusLabel = converted ? "Converted" : closed ? "Closed" : (item.stage || "Open");
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="person-cell">
                          <Link to={enquiryHref(item.id)}>{item.name}</Link>
                          {item.reference ? <span className="meta">{item.reference}</span> : null}
                        </div>
                      </td>
                      <td>{item.course_name || "Course not recorded"}</td>
                      <td>{item.whatsapp || item.email || "No contact"}</td>
                      <td>
                        <span className={`status-pill ${enquiryPillClass(item)}`}>{statusLabel}</span>
                      </td>
                      <td>{open ? followUpWhen(item) : "—"}</td>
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
            <label>Interest
              <select aria-label="Interest" value={filterDraft.interest} onChange={(event) => setFilterDraft({ ...filterDraft, interest: event.target.value })}>
                <option value="">Any</option>
                {INTERESTS.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Stage
              <select aria-label="Stage" value={filterDraft.stage} onChange={(event) => setFilterDraft({ ...filterDraft, stage: event.target.value })}>
                <option value="">Any</option>
                <option value="open">Open</option>
                <option value="converted">Converted</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <label className="span-2">Follow-up
              <select aria-label="Follow-up" value={filterDraft.followUp} onChange={(event) => setFilterDraft({ ...filterDraft, followUp: event.target.value })}>
                <option value="">Any</option>
                <option value="due">Needs follow-up</option>
                <option value="overdue">Overdue</option>
                <option value="today">Today</option>
                <option value="upcoming">Upcoming</option>
                <option value="unscheduled">Unscheduled</option>
                <option value="admitted">Converted</option>
              </select>
            </label>
            <label>Created from
              <input type="date" aria-label="Created from" value={filterDraft.createdFrom} onChange={(event) => setFilterDraft({ ...filterDraft, createdFrom: event.target.value })} />
            </label>
            <label>Created to
              <input type="date" aria-label="Created to" value={filterDraft.createdTo} onChange={(event) => setFilterDraft({ ...filterDraft, createdTo: event.target.value })} />
            </label>
            <label>Next follow-up from
              <input type="date" aria-label="Next follow-up from" value={filterDraft.nextFrom} onChange={(event) => setFilterDraft({ ...filterDraft, nextFrom: event.target.value })} />
            </label>
            <label>Next follow-up to
              <input type="date" aria-label="Next follow-up to" value={filterDraft.nextTo} onChange={(event) => setFilterDraft({ ...filterDraft, nextTo: event.target.value })} />
            </label>
            <label className="span-2">Closure reason
              <select aria-label="Closure reason" value={filterDraft.closure} onChange={(event) => setFilterDraft({ ...filterDraft, closure: event.target.value })}>
                <option value="">Any</option>
                {CLOSURE_REASONS.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <FilterActions onReset={() => setFilterDraft({ interest: "", stage: "", followUp: "", createdFrom: "", createdTo: "", nextFrom: "", nextTo: "", closure: "" })} onClose={() => setFiltersOpen(false)} />
          </form>
        </StudentDialog>
      ) : null}
      {adding ? (
        <CaptureDialog
          courses={courses}
          defaultCourseId={courseId}
          onClose={() => setAdding(false)}
          onSaved={(savedCourseId, savedId) => {
            setAdding(false);
            // Align Working in / list filters so the new enquiry is not hidden by course or search scope.
            const next = keepPlaceScope(params, new URLSearchParams());
            if (savedCourseId) next.set("course_id", savedCourseId);
            else next.delete("course_id");
            if (savedCourseId !== courseId) next.delete("batch_id");
            if (savedId) next.set("enquiry", savedId);
            setDraft("");
            setParams(next);
            setRevision((value) => value + 1);
          }}
        />
      ) : null}
      {openEnquiryId ? (
        <EnquiryDetailDialog
          enquiryId={openEnquiryId}
          session={session}
          onClose={closeEnquiry}
        />
      ) : null}
    </RegisterPage>
  );
}

function recordedOrDash(value: string | null | undefined) {
  if (!value) return <dd className="is-empty">—</dd>;
  return <dd>{value}</dd>;
}

/** Deep links land on the list with the detail popup open. */
export function EnquiryPage() {
  const { enquiryId = "" } = useParams();
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.delete("returnTo");
  if (enquiryId) next.set("enquiry", enquiryId);
  const search = next.toString();
  return <Navigate to={search ? `/students/enquiries?${search}` : "/students/enquiries"} replace />;
}

function EnquiryDetailDialog({
  enquiryId,
  session,
  onClose,
}: {
  enquiryId: string;
  session: Session;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const canManage = session.actions.includes("student.manage");
  const [enquiry, setEnquiry] = useState<Enquiry | null>(null);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [editing, setEditing] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [admitting, setAdmitting] = useState(false);
  const [following, setFollowing] = useState(false);
  const [closing, setClosing] = useState(false);
  useRecordLabel(enquiry?.name || "");

  function load() {
    setLoading(true);
    api<Enquiry>(`/api/v1/enquiries/${enquiryId}`)
      .then((result) => { setEnquiry(result); setError(""); })
      .catch((reason: Error) => { setEnquiry(null); setError(reason.message); })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    setEnquiry(null);
    setEditing(false);
    setFollowing(false);
    setClosing(false);
    setActionsOpen(false);
    load();
    api<{ courses: CourseOption[] }>("/api/v1/catalog").then((catalog) => setCourses(coursesOf(catalog))).catch(() => undefined);
  }, [enquiryId]);

  async function convert() {
    if (admitting) return;
    setAdmitting(true);
    setError("");
    try {
      const result = await api<{ id: string }>(`/api/v1/enquiries/${enquiryId}/convert`, { method: "POST" });
      notify("Created the admission.");
      onClose();
      navigate(`/students/admissions?admission=${result.id}`);
    } catch (reason) {
      setAdmitting(false);
      setError(reason instanceof Error ? reason.message : "The enquiry was not admitted.");
    }
  }

  const title = enquiry?.name || (loading ? "Enquiry" : "Enquiry not found");
  const open = Boolean(enquiry && enquiry.status !== "converted" && enquiry.status !== "closed" && !enquiry.admission_id);
  const missing: string[] = [];
  if (enquiry && !enquiry.whatsapp) missing.push("a WhatsApp number");
  if (enquiry && !enquiry.course_id) missing.push("an interested course");
  const hasNotes = Boolean(enquiry && (enquiry.references || enquiry.details || (enquiry.answers || []).length));
  const showActions = Boolean(enquiry) && (canManage || Boolean(enquiry?.admission_id));
  const statusLine = enquiry
    ? (enquiry.status === "closed" || enquiry.status === "converted"
      ? (enquiry.stage || followUpWhen(enquiry))
      : `${enquiry.stage || "Open"} · ${followUpWhen(enquiry)}`)
    : "";

  return (
    <StudentDialog title={title} onClose={onClose}>
      <div className="enquiry-detail-dialog">
        {enquiry ? (
          <p className="meta enquiry-detail-lead">
            {enquiry.reference || "Enquiry"}
            {statusLine ? ` · ${statusLine}` : ""}
            {enquiry.course_name ? ` · ${enquiry.course_name}` : ""}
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
              {canManage && open ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setFollowing(true); }}>
                  <Icon name="add" />
                  <span className="register-bar-action-copy">
                    <strong>Add follow-up</strong>
                    <span>Record contact or schedule next</span>
                  </span>
                </button>
              ) : null}
              {canManage && open && enquiry && !enquiry.admission_id ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled={admitting || missing.length > 0}
                  onClick={() => { setActionsOpen(false); void convert(); }}
                >
                  <Icon name="add" />
                  <span className="register-bar-action-copy">
                    <strong>{admitting ? "Creating…" : "Create admission"}</strong>
                    <span>{missing.length ? `Needs ${missing.join(" and ")}` : "Start an application"}</span>
                  </span>
                </button>
              ) : null}
              {enquiry?.admission_id ? (
                <Link role="menuitem" to={`/students/admissions?admission=${enquiry.admission_id}`} onClick={() => { setActionsOpen(false); onClose(); }}>
                  <Icon name="view" />
                  <span className="register-bar-action-copy">
                    <strong>Open admission</strong>
                    <span>Go to the linked application</span>
                  </span>
                </Link>
              ) : null}
              {canManage && enquiry && enquiry.status !== "converted" ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setEditing(true); }}>
                  <Icon name="edit" />
                  <span className="register-bar-action-copy">
                    <strong>Edit enquiry</strong>
                    <span>Update contact and interest</span>
                  </span>
                </button>
              ) : null}
              {canManage && open ? (
                <button type="button" role="menuitem" onClick={() => { setActionsOpen(false); setClosing(true); }}>
                  <Icon name="clear" />
                  <span className="register-bar-action-copy">
                    <strong>Close enquiry</strong>
                    <span>Keep history, cancel follow-up</span>
                  </span>
                </button>
              ) : null}
            </Menu>
          </div>
        ) : null}
        {loading ? <p role="status">Loading enquiry…</p> : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        {!loading && !enquiry ? <p>This enquiry does not exist or is no longer available.</p> : null}
        {enquiry?.status === "converted" ? <p className="meta">Converted — history stays here; new follow-ups go on the admission.</p> : null}
        {enquiry?.status === "closed" ? (
          <p className="meta">
            Closed{enquiry.closure_reason ? `: ${enquiry.closure_reason}` : ""}
            {enquiry.closure_note ? `. ${enquiry.closure_note.replace(/\.+$/, "")}` : ""}.
            Reopening does not restore the old follow-up.
          </p>
        ) : null}
        {canManage && enquiry?.status === "closed" ? <ReopenButton enquiryId={enquiry.id} onDone={load} /> : null}
        {missing.length > 0 && canManage && open ? <p className="meta">Add {missing.join(" and ")} before creating an admission.</p> : null}
        {enquiry && editing ? (
          <EditForm enquiry={enquiry} courses={courses} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />
        ) : null}
        {enquiry ? (
          <div className="enquiry-record-body">
            <dl className="facts">
              <div><dt>WhatsApp</dt>{recordedOrDash(enquiry.whatsapp)}</div>
              <div><dt>Email</dt>{recordedOrDash(enquiry.email)}</div>
              <div><dt>Course</dt>{recordedOrDash(enquiry.course_name)}</div>
              <div><dt>Interest</dt>{recordedOrDash(enquiry.interest)}</div>
              <div className="span-2"><dt>Present institution</dt>{recordedOrDash(enquiry.present_institution)}</div>
            </dl>
            {hasNotes ? (
              <details className="optional-details" open={Boolean(enquiry.references || enquiry.details)}>
                <summary>Notes and answers</summary>
                <div className="optional-details-body">
                  <dl className="facts">
                    <div className="span-2"><dt>References</dt>{recordedOrDash(enquiry.references)}</div>
                    <div className="span-2"><dt>Other details</dt>{recordedOrDash(enquiry.details)}</div>
                    {(enquiry.answers || []).map((item) => (
                      <div key={item.question_id} className="span-2"><dt>{item.label || "Question"}</dt>{recordedOrDash(item.value)}</div>
                    ))}
                  </dl>
                </div>
              </details>
            ) : null}
            <section className="enquiry-activity" aria-labelledby="enquiry-activity">
              <h2 id="enquiry-activity">
                Activity
                {(enquiry.activity || []).length ? (
                  <span className="meta">{(enquiry.activity || []).length}</span>
                ) : null}
              </h2>
              {(enquiry.activity || []).length === 0 ? <p className="meta">No activity yet.</p> : (
                <ol className="activity-feed">
                  {[...(enquiry.activity || [])]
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
                          <strong>{activityLabel(item.kind)}</strong>
                        </div>
                        {item.note ? <p className="activity-feed-note">{item.note}</p> : null}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        ) : null}
        {following && enquiry ? <FollowDialog enquiry={enquiry} onClose={() => setFollowing(false)} onSaved={load} /> : null}
        {closing && enquiry ? <CloseDialog enquiryId={enquiry.id} onClose={() => setClosing(false)} onSaved={load} /> : null}
      </div>
    </StudentDialog>
  );
}

function activityLabel(kind: string) {
  if (kind === "contact") return "Contact recorded";
  if (kind === "scheduled") return "Follow-up scheduled";
  if (kind === "closed") return "Closed";
  if (kind === "reopened") return "Reopened";
  if (kind === "converted") return "Converted";
  if (kind === "task_cancelled") return "Follow-up cancelled";
  return kind || "Activity";
}

function CaptureDialog({
  courses,
  defaultCourseId = "",
  onClose,
  onSaved,
}: {
  courses: CourseOption[];
  defaultCourseId?: string;
  onClose: () => void;
  onSaved: (courseId: string, enquiryId: string) => void;
}) {
  const [name, setName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [email, setEmail] = useState("");
  const [courseId, setCourseId] = useState(() => (defaultCourseId && courses.some((item) => item.id === defaultCourseId) ? defaultCourseId : ""));
  const [interest, setInterest] = useState("");
  const [choice, setChoice] = useState("");
  const [episode, setEpisode] = useState("");
  const [matches, setMatches] = useState<Prospect[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const dirty = Boolean(name || whatsapp || email || courseId !== (defaultCourseId && courses.some((item) => item.id === defaultCourseId) ? defaultCourseId : "") || interest || episode);
  useUnsaved(dirty && !saving);
  useEffect(() => {
    if (!defaultCourseId || courseId) return;
    if (courses.some((item) => item.id === defaultCourseId)) setCourseId(defaultCourseId);
  }, [courses, defaultCourseId, courseId]);
  useEffect(() => {
    const needle = name.trim();
    if (needle.length < 2) { setMatches([]); return; }
    const handle = window.setTimeout(() => {
      api<{ items: Prospect[] }>(`/api/v1/prospects?q=${encodeURIComponent(needle)}`).then((result) => setMatches(result.items)).catch(() => setMatches([]));
    }, 300);
    return () => window.clearTimeout(handle);
  }, [name]);
  const selected = matches.find((item) => item.id === choice);
  const sameCourse = selected?.enquiries.some((item) => item.status === "open" && item.course_id === courseId);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await api<{ id: string }>("/api/v1/enquiries", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({
          name,
          whatsapp,
          email,
          course_id: courseId,
          interest,
          prospect_id: choice && choice !== "new" ? choice : "",
          episode_note: episode,
        }),
      });
      notify(`Added ${name}.`, "success", { label: "Open enquiry", to: `/students/enquiries?enquiry=${saved.id}` });
      onSaved(courseId, saved.id);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "The enquiry was not saved.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Add enquiry" dirty={dirty && !saving} onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <label className="span-2">Name
          <input value={name} required onChange={(event) => { setName(event.target.value); setChoice(""); }} />
        </label>
        {matches.length ? (
          <fieldset className="span-2">
            <legend>Possible existing people</legend>
            <label><input type="radio" name="person" checked={choice === "new"} onChange={() => setChoice("new")} /> Create a new person</label>
            {matches.map((item) => (
              <label key={item.id}><input type="radio" name="person" checked={choice === item.id} onChange={() => setChoice(item.id)} /> {item.name}{item.whatsapp ? ` · ${item.whatsapp}` : ""}</label>
            ))}
          </fieldset>
        ) : null}
        {sameCourse ? (
          <label className="span-2">Why is this a new enquiry for the same course?
            <textarea rows={2} value={episode} required onChange={(event) => setEpisode(event.target.value)} />
          </label>
        ) : null}
        <label>WhatsApp number
          <input value={whatsapp} onChange={(event) => setWhatsapp(event.target.value)} />
        </label>
        <label>Email
          <input value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label>Interested course
          <select value={courseId} onChange={(event) => setCourseId(event.target.value)}>
            <option value="">Not recorded</option>
            {courses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>Level of interest
          <select value={interest} onChange={(event) => setInterest(event.target.value)}>
            <option value="">Not recorded</option>
            {INTERESTS.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={() => { void requestDiscard(dirty && !saving).then((ok) => { if (ok) onClose(); }); }}>Cancel</button>
          <button type="submit" disabled={saving || !name.trim() || (matches.length > 0 && !choice)}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function EditForm({ enquiry, courses, onClose, onSaved }: { enquiry: Enquiry; courses: CourseOption[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(enquiry.name);
  const [whatsapp, setWhatsapp] = useState(enquiry.whatsapp || "");
  const [email, setEmail] = useState(enquiry.email || "");
  const [institution, setInstitution] = useState(enquiry.present_institution || "");
  const [courseId, setCourseId] = useState(enquiry.course_id || "");
  const [interest, setInterest] = useState(enquiry.interest || "");
  const [references, setReferences] = useState(enquiry.references || "");
  const [details, setDetails] = useState(enquiry.details || "");
  const [questions, setQuestions] = useState<Question[]>(enquiry.questions || []);
  const [answers, setAnswers] = useState<Record<string, string>>(Object.fromEntries((enquiry.answers || []).map((item) => [item.question_id, item.value])));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dirty = !saving && (
    name !== enquiry.name || whatsapp !== (enquiry.whatsapp || "") || email !== (enquiry.email || "")
    || institution !== (enquiry.present_institution || "") || courseId !== (enquiry.course_id || "")
    || interest !== (enquiry.interest || "") || references !== (enquiry.references || "") || details !== (enquiry.details || "")
    || questions.some((item) => (answers[item.id] || "") !== ((enquiry.answers || []).find((answer) => answer.question_id === item.id)?.value || ""))
  );
  useUnsaved(dirty);
  useEffect(() => {
    if (enquiry.questions?.length) return;
    api<{ items: Question[] }>("/api/v1/form-questions?form=enquiry").then((result) => setQuestions(result.items)).catch((reason: Error) => setError(reason.message));
  }, [enquiry.questions]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/enquiries/${enquiry.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name, whatsapp, email, present_institution: institution, course_id: courseId, interest, references, details,
          answers: questions.map((item) => ({ question_id: item.id, value: answers[item.id] || "" })),
        }),
      });
      notify(`Saved ${name}.`);
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The enquiry was not saved.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Edit enquiry" dirty={dirty} onClose={onClose}>
      <div className="enquiry-edit-dialog">
        <form className="form-grid" onSubmit={save}>
          {(enquiry.related_count || 0) > 1 ? <p className="span-2">Name, contact, email, and institution are shared with {(enquiry.related_count || 1) - 1} other enquir{(enquiry.related_count || 1) - 1 === 1 ? "y" : "ies"} for this person. Course, interest, and follow-ups stay on this enquiry.</p> : null}
          <label className="span-2">Name
            <input value={name} required onChange={(event) => setName(event.target.value)} />
          </label>
          <label>WhatsApp number
            <input value={whatsapp} onChange={(event) => setWhatsapp(event.target.value)} />
          </label>
          <label>Email
            <input value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="span-2">Present institution
            <input value={institution} onChange={(event) => setInstitution(event.target.value)} />
          </label>
          <label>Interested course
            <select value={courseId} onChange={(event) => setCourseId(event.target.value)}>
              <option value="">Not recorded</option>
              {courses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>Level of interest
            <select value={interest} onChange={(event) => setInterest(event.target.value)}>
              <option value="">Not recorded</option>
              {INTERESTS.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="span-2">References
            <textarea rows={2} value={references} onChange={(event) => setReferences(event.target.value)} />
          </label>
          <label className="span-2">Other details
            <textarea rows={3} value={details} onChange={(event) => setDetails(event.target.value)} />
          </label>
          <AnswerFields questions={questions} answers={answers} onChange={(id, value) => setAnswers({ ...answers, [id]: value })} requiredNote="required to admit" />
          {error ? <p className="error span-2" role="alert">{error}</p> : null}
          <div className="dialog-actions span-2">
            <button type="button" className="quiet" onClick={() => { void requestDiscard(dirty).then((ok) => { if (ok) onClose(); }); }}>Cancel</button>
            <button type="submit" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save"}</button>
          </div>
        </form>
      </div>
    </StudentDialog>
  );
}

function FollowDialog({ enquiry, onClose, onSaved }: { enquiry: Enquiry; onClose: () => void; onSaved: () => void }) {
  const today = enquiry.today || "";
  const [mode, setMode] = useState<"record" | "schedule">("record");
  const [at, setAt] = useState(today);
  const [note, setNote] = useState("");
  const [interest, setInterest] = useState("");
  const [nextOn, setNextOn] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const dirty = Boolean(note || interest || nextOn || (mode === "record" && at !== today) || (mode === "schedule" && nextOn));
  useUnsaved(dirty && !saving);

  function chooseMode(next: string) {
    const value = next === "schedule" ? "schedule" : "record";
    setMode(value);
    setError("");
    if (value === "schedule") {
      setAt(today);
      setInterest("");
      if (!nextOn) setNextOn(today);
    } else if (nextOn === today) {
      setNextOn("");
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    const body = mode === "schedule"
      ? { kind: "schedule", next_on: nextOn, note }
      : { kind: "record", at, note, interest, next_on: nextOn };
    try {
      await api(`/api/v1/enquiries/${enquiry.id}/follow-ups`, {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify(body),
      });
      notify(mode === "schedule" ? "Scheduled the follow-up." : "Recorded the contact.");
      onSaved();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The follow-up was not saved.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Add follow-up" dirty={dirty && !saving} onClose={onClose}>
      <form className="form-grid follow-dialog" onSubmit={save}>
        <div className="span-2">
          <RadioGroup
            legend="What are you doing?"
            name="follow-mode"
            value={mode}
            onChange={chooseMode}
            options={[
              { value: "record", label: "Record contact already made" },
              { value: "schedule", label: "Schedule a future follow-up" },
            ]}
          />
        </div>
        {mode === "record" ? (
          <>
            <label>Contact date
              <input type="date" value={at} required max={today || undefined} onChange={(event) => setAt(event.target.value)} />
            </label>
            <label>Interest after this contact
              <select value={interest} onChange={(event) => setInterest(event.target.value)}>
                <option value="">Leave unchanged</option>
                {INTERESTS.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="span-2">What was discussed
              <textarea rows={3} value={note} required onChange={(event) => setNote(event.target.value)} />
            </label>
            <label className="span-2">Next follow-up
              <span className="field-hint">Optional — leave blank if none is planned</span>
              <input type="date" value={nextOn} min={today || undefined} onChange={(event) => setNextOn(event.target.value)} />
            </label>
          </>
        ) : (
          <>
            <label className="span-2">Follow-up date
              <input type="date" value={nextOn} required min={today || undefined} onChange={(event) => setNextOn(event.target.value)} />
            </label>
            <label className="span-2">Note
              <span className="field-hint">Optional</span>
              <textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
            </label>
          </>
        )}
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={() => { void requestDiscard(dirty && !saving).then((ok) => { if (ok) onClose(); }); }}>Cancel</button>
          <button type="submit" disabled={saving}>{saving ? "Saving…" : mode === "schedule" ? "Schedule follow-up" : "Record contact"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function CloseDialog({ enquiryId, onClose, onSaved }: { enquiryId: string; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dirty = Boolean(reason || note);
  useUnsaved(dirty && !saving);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/enquiries/${enquiryId}/close`, { method: "POST", body: JSON.stringify({ reason, note }) });
      notify("Closed the enquiry.");
      onSaved();
      onClose();
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : "The enquiry was not closed.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Close enquiry" dirty={dirty && !saving} onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <p className="span-2">Closing keeps the history and cancels a pending follow-up. It does not delete the person.</p>
        <label className="span-2">Reason
          <select value={reason} required onChange={(event) => setReason(event.target.value)}>
            <option value="">Choose</option>
            {CLOSURE_REASONS.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label className="span-2">Note{reason === "Other" ? "" : ", optional"}
          <textarea rows={3} value={note} required={reason === "Other"} onChange={(event) => setNote(event.target.value)} />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={() => { void requestDiscard(dirty && !saving).then((ok) => { if (ok) onClose(); }); }}>Cancel</button>
          <button type="submit" disabled={saving || !reason}>{saving ? "Closing…" : "Close enquiry"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function ReopenButton({ enquiryId, onDone }: { enquiryId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  if (!open) return <p className="actions"><button type="button" onClick={() => setOpen(true)}>Reopen enquiry</button></p>;
  return (
    <form className="form-grid" onSubmit={async (event) => {
      event.preventDefault();
      setSaving(true);
      setError("");
      try {
        await api(`/api/v1/enquiries/${enquiryId}/reopen`, { method: "POST", body: JSON.stringify({ reason }) });
        notify("Reopened the enquiry.");
        setOpen(false);
        onDone();
      } catch (reasonError) {
        setError(reasonError instanceof Error ? reasonError.message : "The enquiry was not reopened.");
        setSaving(false);
      }
    }}>
      <label className="span-2">Reason for reopening
        <input value={reason} required onChange={(event) => setReason(event.target.value)} />
      </label>
      {error ? <p className="error span-2" role="alert">{error}</p> : null}
      <div className="dialog-actions span-2">
        <button type="button" className="quiet" onClick={() => setOpen(false)}>Cancel</button>
        <button type="submit" disabled={saving || !reason.trim()}>{saving ? "Reopening…" : "Reopen"}</button>
      </div>
    </form>
  );
}
