import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, Session } from "../api";
import { FilterActions, ListToolbar, Pager } from "../academics/lists";
import { ExamType, useExamTypes } from "../academics/kinds";
import { Band, BandKey, BandMark, bandClass, bandStyle } from "../bands";
import { periodLabel } from "../context";
import { Option, optionFits, scopeOptions } from "../filters";
import { studentRecordHref } from "../students";
import { StudentDialog, moveTab } from "../ui";
import { RegisterPage } from "../layouts/PageShells";

type Performance = {
  percentage: number | null;
  scored: number;
  expected: number;
  total?: number;
  missing: number;
  absent: number;
  exempt?: number;
  band: string | null;
  band_name?: string | null;
  band_place?: string | null;
  band_color?: string | null;
};
type EnrollmentCard = {
  id?: string;
  batch_id?: string | null;
  branch_id?: string | null;
  course_id?: string | null;
  batch_name?: string;
  performance?: Performance;
  latest_exam_date?: string | null;
  empty_reason?: string | null;
};
type Student = {
  id: string;
  student_code: string;
  display_name: string;
  performance?: Performance;
  latest_exam_date?: string | null;
  empty_reason?: string | null;
  enrollments?: EnrollmentCard[];
};
type ReportSummary = Performance & { students: number; with_results: number };
type Result = {
  id: string;
  title: string | null;
  subject_id?: string | null;
  paper_id?: string | null;
  batch_id?: string | null;
  assessment_id?: string | null;
  status: string;
  score: number | null;
  maximum: number | null;
  percentage: number | null;
  band: string | null;
  band_name?: string | null;
  band_place?: string | null;
  band_color?: string | null;
  needs_attention?: boolean;
  rank: number | null;
  batch_rank: number | null;
  top_score: number | null;
  batch_top_score: number | null;
  exam_date: string | null;
  attempt: string;
  exam_kind?: string;
  part_key?: string;
  part_label?: string;
  part_kind?: string;
  part_kind_label?: string;
  part_items?: { key: string; label: string }[];
  marksheet_id?: string | null;
  included_in_total?: boolean;
};
type PerformanceSummary = {
  percentage: number | null;
  scored: number;
  expected: number;
  total?: number;
  missing: number;
  absent: number;
  exempt?: number;
  label?: string;
  band?: string | null;
  band_name?: string | null;
  band_place?: string | null;
  band_color?: string | null;
};
type SubjectSummary = {
  subject_id: string | null;
  paper_id?: string | null;
  percentage: number | null;
  scored: number;
  expected: number;
  total?: number;
  missing: number;
  absent: number;
  exempt?: number;
  band: string | null;
  band_name?: string | null;
  band_place?: string | null;
  band_color?: string | null;
};
type ExamKindSummary = {
  exam_kind: string | null;
  performance: PerformanceSummary;
  subjects: SubjectSummary[];
};
type Card = {
  student_code: string;
  display_name: string;
  photo_id?: string | null;
  partial: boolean;
  coverage_note: string | null;
  empty_reason: string | null;
  policy_version: number;
  bands?: Band[];
  result_count?: number;
  enrollments?: { branch_id?: string | null; course_id?: string | null; batch_id?: string | null }[];
  performance: PerformanceSummary;
  subjects?: SubjectSummary[];
  by_exam_kind?: ExamKindSummary[];
  retests: { title: string | null; original_percentage: number | null; latest_percentage: number | null; change: number | null; baseline_outside_period?: boolean; batch_id?: string | null; exam_kind?: string }[];
  results: Result[];
};
type ExportJob = { format: "pdf" | "xlsx"; state: "queued" | "running" | "ready" | "failed"; fileId?: string | null; filename?: string | null; error?: string };

const ENROLLMENT_KEYS = ["branch_id", "course_id", "batch_id"] as const;
const FILTER_KEYS = ["branch_id", "course_id", "batch_id", "period"] as const;
const LIST_STASH = "vay-cards-list";
const LIST_PARAM_KEYS = ["q", "page", "sort", "direction", "period", ...FILTER_KEYS] as const;
const BASE_SORT_OPTIONS: (readonly [string, string] | readonly [string, string, string])[] = [
  ["name", "Name"],
  ["percentage", "Performance"],
  ["exam_date", "Latest exam"],
];
const EMPTY_REASONS: Record<string, string> = {
  enrollment: "This student is not enrolled in the selected branch, course, or batch.",
  filters: "No published results match these filters.",
  unpublished: "No published results yet. Drafts stay off this card.",
  restricted: "No authorized results are available for this student.",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDate(value: string | null) {
  if (!value) return "—";
  const [year, month, day] = value.split("-");
  const label = MONTHS[Number(month) - 1];
  return label && day && year ? `${Number(day)} ${label} ${year}` : value;
}

function formatPercent(value: number | null) {
  return value == null ? "—" : value.toFixed(2);
}

function formatMark(score: number | null, maximum: number | null) {
  if (score == null) return "—";
  return `${score} of ${maximum ?? "—"}`;
}

function progressFileStem(name: string, code: string, batch: string) {
  const stem = [name, code, batch, "progress card"].map((part) => part.trim()).filter(Boolean).join(" ");
  return stem.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Progress card";
}

function reportSort(value: string) {
  if (value === "percentage" || value === "exam_date") return value;
  if (/^exam:[^:]+$/.test(value)) return value;
  // Legacy combined tokens from earlier builds.
  const legacy = /^exam:(.+):(high|low)$/.exec(value);
  if (legacy) return `exam:${legacy[1]}`;
  return "name";
}

function isExamSort(value: string) {
  return value.startsWith("exam:");
}

function reportDirection(sort: string, value: string): "asc" | "desc" {
  if (value === "asc" || value === "desc") return value;
  return sort === "name" ? "asc" : "desc";
}

function directionLabelsFor(sort: string): readonly [string, string] {
  if (sort === "name") return ["A to Z", "Z to A"];
  if (sort === "exam_date") return ["Oldest first", "Newest first"];
  return ["Low to high", "High to low"];
}

function examSortKind(value: string) {
  if (!value.startsWith("exam:")) return "";
  return value.slice(5).replace(/:(high|low)$/, "");
}

function partHeadingForKind(rows: Result[], key: string, fallback: string) {
  const labels = [
    ...new Set(
      rows
        .filter((row) => (row.exam_kind || "") === key && row.part_kind && row.part_kind !== "subject")
        .map((row) => (row.part_kind_label || "").trim())
        .filter(Boolean),
    ),
  ];
  if (labels.length === 1) return labels[0];
  return fallback;
}

function examTabs(rows: Result[], types: ExamType[]) {
  const weight = new Map(types.map((item) => [item.key, item.weight ?? 99]));
  const label = new Map(types.map((item) => [item.key, item.label]));
  const heading = new Map(types.map((item) => [item.key, (item.part_heading || "Part").trim() || "Part"]));
  const keys = [...new Set(rows.map((row) => row.exam_kind || "").filter(Boolean))];
  keys.sort((left, right) => (weight.get(left) ?? 99) - (weight.get(right) ?? 99) || (label.get(left) || left).localeCompare(label.get(right) || right));
  const tabs = keys.map((key) => ({
    key,
    label: label.get(key) || key,
    partHeading: partHeadingForKind(rows, key, heading.get(key) || "Part"),
  }));
  if (rows.some((row) => !row.exam_kind)) {
    tabs.push({ key: "", label: "Exam", partHeading: partHeadingForKind(rows, "", heading.get("") || "Part") });
  }
  return tabs;
}

function examPanelId(key: string) {
  return `kind:${key}`;
}

function partKey(row: Result) {
  return row.part_key || `${row.subject_id || ""}|${row.paper_id || "subject"}`;
}

function partLabel(row: Result, paper: (id?: string | null) => string) {
  if (row.part_label) return row.part_label;
  if (row.paper_id) return paper(row.paper_id);
  return "Whole subject";
}

function examLines(rows: Result[], kind: string, subjectName: (id?: string | null) => string, paperName: (id?: string | null) => string) {
  const lines: { result: Result; partKey: string; partLabel: string; subjectId: string }[] = [];
  for (const result of rows) {
    if ((result.exam_kind || "") !== kind) continue;
    const items = result.part_items?.length ? result.part_items : [{ key: partKey(result), label: partLabel(result, paperName) }];
    for (const item of items) lines.push({ result, partKey: item.key, partLabel: item.label, subjectId: result.subject_id || "" });
  }
  return lines.sort((left, right) => (
    subjectName(left.subjectId).localeCompare(subjectName(right.subjectId))
    || (left.result.exam_date || "").localeCompare(right.result.exam_date || "")
    || (left.result.title || "").localeCompare(right.result.title || "")
    || left.result.id.localeCompare(right.result.id)
    || (left.partLabel === "Whole subject" ? 0 : 1) - (right.partLabel === "Whole subject" ? 0 : 1)
    || left.partLabel.localeCompare(right.partLabel)
  ));
}

function kindSummary(card: Card | null | undefined, key: string) {
  return (card?.by_exam_kind || []).find((item) => (item.exam_kind || "") === key) || null;
}

function AcademicStats({
  performance,
  subjects,
  subjectName,
}: {
  performance: PerformanceSummary | null | undefined;
  subjects?: SubjectSummary[];
  subjectName: (id?: string | null) => string;
}) {
  const ordered = [...(subjects || [])].sort((left, right) => subjectName(left.subject_id).localeCompare(subjectName(right.subject_id)));
  return (
    <div className="academic-summary">
      <div className="academic-stats">
        <div>
          <span>Weighted performance</span>
          <strong>{performance?.percentage == null ? "—" : `${formatPercent(performance.percentage)}%`}</strong>
          {performance?.band ? <BandMark band={performance.band} name={performance.band_name} place={performance.band_place} color={performance.band_color} /> : <small>Scored marks ÷ corresponding maxima</small>}
        </div>
        <div>
          <span>Scored results</span>
          <strong>{performance?.scored ?? 0}<small> / {performance?.expected ?? 0}</small></strong>
          <small>
            {(performance?.exempt ?? 0) > 0
              ? `${performance?.total ?? ((performance?.expected ?? 0) + (performance?.exempt ?? 0))} exams − ${performance?.exempt} Joined after exam`
              : "Expected exams exclude Joined after exam"}
          </small>
        </div>
        <div>
          <span>Missing or absent</span>
          <strong>{(performance?.absent ?? 0) + (performance?.missing ?? 0)}</strong>
          <small>{performance?.missing ?? 0} missing · {performance?.absent ?? 0} absent</small>
        </div>
        <div>
          <span>Joined after exam</span>
          <strong>{performance?.exempt ?? 0}</strong>
          <small>Not counted in expected exams</small>
        </div>
      </div>
      <div className="subject-bands-panel">
        <span>Subject performance</span>
        {ordered.length === 0 ? <strong>—</strong> : (
          <ul className="subject-band-list">
            {ordered.map((item) => (
              <li key={item.subject_id || "subject"}>
                <span>{subjectName(item.subject_id)}</span>
                <strong>{item.percentage == null ? "—" : `${formatPercent(item.percentage)}%`}</strong>
                {item.band ? <BandMark band={item.band} name={item.band_name} place={item.band_place} color={item.band_color} /> : <small>—</small>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function resultMark(result: Result) {
  if (result.status === "missing") return "Missing";
  if (result.status === "absent") return "Absent";
  if (result.status === "exempt") return "Joined after exam";
  if (result.score == null) return "—";
  return `${result.score} of ${result.maximum ?? "—"}`;
}

function ScoreBar({ percentage, band, place, color }: { percentage: number | null; band: string | null; place?: string | null; color?: string | null }) {
  if (percentage == null) return <strong>—</strong>;
  return (
    <div className="comparison-score">
      <strong>{formatPercent(percentage)}%</strong>
      <span className={`bar ${bandClass(band, place, color)}`} style={bandStyle(color)} aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, percentage))}%` }} /></span>
    </div>
  );
}

function studentsReturn(value: string | null) {
  if (!value || !value.startsWith("/students") || value.startsWith("//") || value.includes("://") || value.includes("\\")) return "";
  return value;
}

function readApplied(params: URLSearchParams) {
  return {
    q: params.get("q") || "",
    page: params.get("page") || "",
    branch_id: params.get("branch_id") || "",
    course_id: params.get("course_id") || "",
    batch_id: params.get("batch_id") || "",
    period: params.get("period") || "",
  };
}

function filterDraftFrom(params: URLSearchParams) {
  return Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) || ""])) as Record<(typeof FILTER_KEYS)[number], string>;
}

function stashListFilters(params: URLSearchParams) {
  const saved: Record<string, string> = {};
  for (const key of LIST_PARAM_KEYS) {
    const value = params.get(key);
    if (value) saved[key] = value;
  }
  try {
    sessionStorage.setItem(LIST_STASH, JSON.stringify(saved));
  } catch {
    /* ignore quota / private mode */
  }
}

function restoreListFilters() {
  const next = new URLSearchParams();
  try {
    const raw = sessionStorage.getItem(LIST_STASH);
    sessionStorage.removeItem(LIST_STASH);
    if (!raw) return next;
    const saved = JSON.parse(raw) as Record<string, string>;
    for (const [key, value] of Object.entries(saved)) {
      if (value) next.set(key, value);
    }
  } catch {
    /* ignore bad stash */
  }
  return next;
}

export function CardsPage({ session }: { session: Session }) {
  const [params, setParams] = useSearchParams();
  const applied = readApplied(params);
  const [options, setOptions] = useState<Record<string, Option[]>>({});
  const [students, setStudents] = useState<Student[]>([]);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [batchExamKinds, setBatchExamKinds] = useState<{ key: string; label: string }[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [card, setCard] = useState<Card | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [heading, setHeading] = useState<{ id: string; name: string; code: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [exportJob, setExportJob] = useState<ExportJob | null>(null);
  const [exporting, setExporting] = useState(false);
  const [query, setQuery] = useState(applied.q);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterDraft, setFilterDraft] = useState(() => filterDraftFrom(params));
  const [optionsError, setOptionsError] = useState("");
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [panel, setPanel] = useState("subjects");
  const examTypes = useExamTypes();
  const [photoFailed, setPhotoFailed] = useState(false);
  const studentId = params.get("student") || "";
  const sort = reportSort(params.get("sort") || "");
  const direction = reportDirection(sort, params.get("direction") || "");
  const page = Number(applied.page) || 1;
  const listReturn = studentsReturn(params.get("returnTo"));
  const sortOptions = useMemo(() => {
    const optionsList: (readonly [string, string] | readonly [string, string, string])[] = [...BASE_SORT_OPTIONS];
    if (!applied.batch_id) return optionsList;
    const kinds = batchExamKinds.length
      ? batchExamKinds
      : examTypes.filter((item) => !item.archived).map((item) => ({ key: item.key, label: item.label }));
    if (!kinds.length) return optionsList;
    optionsList.push(["__section__", "Exam type"]);
    for (const type of kinds) {
      optionsList.push([`exam:${type.key}`, type.label]);
    }
    return optionsList;
  }, [applied.batch_id, batchExamKinds, examTypes]);
  const reportScope = new URLSearchParams();
  for (const key of ENROLLMENT_KEYS) {
    const value = params.get(key);
    if (value) reportScope.set(key, value);
  }
  const requestKey = `${studentId}?${reportScope.toString()}`;
  const listKey = ["list", applied.q, applied.branch_id, applied.course_id, applied.batch_id, applied.period, page, sort, direction].join("|");
  const shown = card && loadedKey === requestKey ? card : null;
  const cardPending = Boolean(studentId) && loadedKey !== requestKey;

  useEffect(() => {
    setQuery(applied.q);
  }, [applied.q]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const trimmed = query.trim();
      if (trimmed === applied.q) return;
      const next = new URLSearchParams(params);
      next.delete("page");
      next.delete("student");
      if (trimmed) next.set("q", trimmed);
      else next.delete("q");
      setParams(next);
    }, 300);
    return () => window.clearTimeout(handle);
  }, [query, applied.q, params, setParams]);

  useEffect(() => {
    setPanel("subjects");
  }, [studentId]);

  useEffect(() => {
    setPhotoFailed(false);
  }, [studentId, card?.photo_id]);

  useEffect(() => {
    Promise.all(
      ["branch", "course", "batch", "subject", "paper"].map(async (dimension) => {
        const pageOptions = await api<{ items: Option[] }>(`/api/v1/context/options?dimension=${dimension}`);
        return [dimension, pageOptions.items] as const;
      }),
    ).then((pairs) => {
      setOptions(Object.fromEntries(pairs));
      setOptionsError("");
    }).catch((reason: Error) => {
      setOptionsError(reason.message || "Names could not be loaded.");
    });
  }, [optionsAttempt]);

  useEffect(() => {
    if (studentId || !options.branch) return;
    const next = new URLSearchParams(params);
    let changed = false;
    const scope = () => ({
      branch_id: next.get("branch_id") || "",
      course_id: next.get("course_id") || "",
    });
    if (next.get("branch_id") && !(options.branch || []).some((item) => item.id === next.get("branch_id"))) {
      next.delete("branch_id");
      next.delete("course_id");
      next.delete("batch_id");
      next.delete("period");
      changed = true;
    }
    if (next.get("course_id") && !(options.course || []).some((item) => item.id === next.get("course_id") && optionFits(item, scope()))) {
      next.delete("course_id");
      next.delete("batch_id");
      next.delete("period");
      changed = true;
    }
    const batch = (options.batch || []).find((item) => item.id === next.get("batch_id"));
    if (next.get("batch_id") && (!batch || !optionFits(batch, scope()) || (next.get("period") && batch.parents?.session_key !== next.get("period")))) {
      next.delete("batch_id");
      changed = true;
    }
    if (next.get("period")) {
      const periods = scopeOptions({ branch_id: next.get("branch_id") || "", course_id: next.get("course_id") || "" }, options).periodChoices;
      if (!periods.includes(next.get("period") || "")) {
        next.delete("period");
        changed = true;
      }
    }
    if (changed) setParams(next, { replace: true });
  }, [studentId, options, params, setParams]);

  useEffect(() => {
    if (studentId || !isExamSort(sort)) return;
    if (!applied.batch_id) {
      const next = new URLSearchParams(params);
      next.delete("sort");
      next.delete("direction");
      setParams(next, { replace: true });
      return;
    }
    const known = batchExamKinds.length
      ? batchExamKinds
      : examTypes.filter((item) => !item.archived).map((item) => ({ key: item.key, label: item.label }));
    if (!known.length) return;
    const allowed = new Set(known.map((item) => item.key));
    if (!allowed.has(examSortKind(sort))) {
      const next = new URLSearchParams(params);
      next.delete("sort");
      next.delete("direction");
      setParams(next, { replace: true });
    }
  }, [studentId, sort, applied.batch_id, batchExamKinds, examTypes, params, setParams]);

  useEffect(() => {
    if (studentId) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setStudents([]);
    setSummary(null);
    setTotal(0);
    const search = new URLSearchParams();
    if (applied.q) search.set("q", applied.q);
    for (const key of FILTER_KEYS) {
      if (applied[key]) search.set(key, applied[key]);
    }
    if (sort !== "name") search.set("sort", sort);
    search.set("direction", direction);
    search.set("page", String(page));
    search.set("page_size", "8");
    api<{ items: Student[]; total: number; pages: number; summary: ReportSummary; exam_kinds?: { key: string; label: string }[] }>(`/api/v1/students?${search.toString()}`)
      .then((result) => {
        if (cancelled) return;
        setStudents(result.items);
        setSummary(result.summary);
        setBatchExamKinds(applied.batch_id ? (result.exam_kinds || []) : []);
        setTotal(result.total);
        setPages(result.pages);
      })
      .catch((reason: Error) => {
        if (cancelled) return;
        setStudents([]);
        setSummary(null);
        setBatchExamKinds([]);
        setTotal(0);
        setError(reason.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [listKey, studentId]);

  useEffect(() => {
    if (!studentId) {
      setCard(null);
      setLoadedKey("");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    const suffix = reportScope.toString();
    api<Card>(`/api/v1/students/${studentId}/card${suffix ? `?${suffix}` : ""}`)
      .then((data) => {
        if (cancelled) return;
        setCard(data);
        setLoadedKey(requestKey);
        setHeading({ id: studentId, name: data.display_name, code: data.student_code });
      })
      .catch((reason: Error) => {
        if (cancelled) return;
        setCard(null);
        setError(reason.message);
        setLoadedKey(requestKey);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey]);

  useEffect(() => {
    if (!studentId || !card || loadedKey !== requestKey || params.get("batch_id")) return;
    const memberships = (card.enrollments || []).filter((item) => item.batch_id);
    const chosen = memberships[0];
    if (!chosen?.batch_id) return;
    const next = new URLSearchParams(params);
    next.set("batch_id", chosen.batch_id);
    if (chosen.branch_id) next.set("branch_id", chosen.branch_id);
    if (chosen.course_id) next.set("course_id", chosen.course_id);
    setParams(next, { replace: true });
  }, [studentId, card, loadedKey, requestKey, params, setParams]);

  function optionLabel(dimension: string, id?: string | null) {
    if (!id) return "";
    return options[dimension]?.find((option) => option.id === id)?.label || "";
  }

  function write(next: URLSearchParams) {
    setParams(next);
  }

  function commitSearch() {
    const trimmed = query.trim();
    if (trimmed === applied.q) return;
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("student");
    if (trimmed) next.set("q", trimmed);
    else next.delete("q");
    write(next);
  }

  function openFilters() {
    setFilterDraft(filterDraftFrom(params));
    setFiltersOpen(true);
  }

  function editDraft(key: string, value: string) {
    setFilterDraft((current) => {
      const next = { ...current, [key]: value };
      if (key === "branch_id") {
        next.course_id = "";
        next.batch_id = "";
        next.period = "";
      }
      if (key === "course_id") {
        next.batch_id = "";
        next.period = "";
      }
      if (key === "period") {
        const batch = (options.batch || []).find((item) => item.id === current.batch_id);
        if (value && batch?.parents?.session_key !== value) next.batch_id = "";
      }
      return next;
    });
  }

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("student");
    for (const key of FILTER_KEYS) {
      if (filterDraft[key]) next.set(key, filterDraft[key]);
      else next.delete(key);
    }
    if (!filterDraft.batch_id && isExamSort(sort)) {
      next.delete("sort");
      next.delete("direction");
    }
    write(next);
    setFiltersOpen(false);
  }

  function removeFilter(key: string) {
    if (key === "q") setQuery("");
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("student");
    next.delete(key);
    if (key === "branch_id") {
      next.delete("course_id");
      next.delete("batch_id");
      next.delete("period");
    }
    if (key === "course_id") {
      next.delete("batch_id");
      next.delete("period");
    }
    if ((key === "batch_id" || key === "branch_id" || key === "course_id") && isExamSort(sort)) {
      next.delete("sort");
      next.delete("direction");
    }
    write(next);
  }

  function clearFilters() {
    setQuery("");
    const next = new URLSearchParams();
    if (sort !== "name" && !isExamSort(sort)) next.set("sort", sort);
    if (direction !== (sort === "name" ? "asc" : "desc") && !isExamSort(sort)) next.set("direction", direction);
    write(next);
  }

  function cardHref(student: Student, enrollment: EnrollmentCard) {
    const next = new URLSearchParams();
    const ret = params.get("returnTo");
    if (ret) next.set("returnTo", ret);
    next.set("student", student.id);
    if (enrollment.batch_id) next.set("batch_id", enrollment.batch_id);
    if (enrollment.branch_id) next.set("branch_id", enrollment.branch_id);
    if (enrollment.course_id) next.set("course_id", enrollment.course_id);
    return `/cards?${next.toString()}`;
  }

  function closeCard() {
    setCard(null);
    setLoadedKey("");
    write(restoreListFilters());
  }

  function chooseSort(value: string) {
    const next = new URLSearchParams(params);
    if (value === "name") next.delete("sort");
    else next.set("sort", value);
    const nextDirection = reportDirection(value, "");
    if (nextDirection === "asc") next.delete("direction");
    else next.set("direction", nextDirection);
    next.delete("page");
    next.delete("student");
    write(next);
  }

  function chooseDirection(value: "asc" | "desc") {
    const next = new URLSearchParams(params);
    const defaultDirection = sort === "name" ? "asc" : "desc";
    if (value === defaultDirection) next.delete("direction");
    else next.set("direction", value);
    next.delete("page");
    next.delete("student");
    write(next);
  }

  function setPage(nextPage: number) {
    const next = new URLSearchParams(params);
    if (nextPage <= 1) next.delete("page");
    else next.set("page", String(nextPage));
    write(next);
  }

  async function exportCard(format: "pdf" | "xlsx") {
    if (!studentId || exporting) return;
    setExporting(true);
    setError("");
    setExportJob({ format, state: "queued" });
    try {
      const scope: Record<string, string> = { student_id: studentId };
      reportScope.forEach((value, key) => {
        scope[key] = value;
      });
      const job = await api<{ id: string }>("/api/v1/reports/cards", {
        method: "POST",
        body: JSON.stringify({ format, scope }),
      });
      setExportJob({ format, state: "running" });
      const finished = await api<{ state: string; file_id: string | null; last_error: string | null; filename?: string | null }>(`/api/v1/jobs/${job.id}/run`, { method: "POST" });
      if (finished.state === "succeeded" && finished.file_id) {
        setExportJob({ format, state: "ready", fileId: finished.file_id, filename: finished.filename });
        return;
      }
      setExportJob({ format, state: "failed", error: finished.last_error || "The export failed." });
    } catch (reason) {
      setExportJob({ format, state: "failed", error: reason instanceof Error ? reason.message : "The export failed." });
    } finally {
      setExporting(false);
    }
  }

  const canPdf = session.actions.includes("export.pdf");
  const canSheet = session.actions.includes("export.xlsx");
  const rangeFrom = total === 0 ? 0 : (page - 1) * 8 + 1;
  const rangeTo = Math.min(total, (page - 1) * 8 + students.length);
  const draftScope = scopeOptions(filterDraft, options);
  const chips: { key: string; label: string }[] = [];
  if (applied.q) chips.push({ key: "q", label: `Search: ${applied.q}` });
  if (applied.branch_id) chips.push({ key: "branch_id", label: `Branch: ${optionLabel("branch", applied.branch_id) || "Selected"}` });
  if (applied.course_id) chips.push({ key: "course_id", label: `Course: ${optionLabel("course", applied.course_id) || "Selected"}` });
  if (applied.period) chips.push({ key: "period", label: `Intake: ${periodLabel(applied.period)}` });
  if (applied.batch_id) chips.push({ key: "batch_id", label: `Batch: ${optionLabel("batch", applied.batch_id) || "Selected"}` });
  const filtered = chips.length > 0;

  if (studentId) {
    const allResults = shown?.results || [];
    const memberships = (shown?.enrollments || []).filter((item) => item.batch_id);
    const orderedMemberships = [...memberships].sort((left, right) => (optionLabel("batch", left.batch_id) || "").localeCompare(optionLabel("batch", right.batch_id) || ""));
    const requestedBatch = params.get("batch_id") || "";
    const selectedBatch = orderedMemberships.some((item) => item.batch_id === requestedBatch) ? requestedBatch : "";
    const results = selectedBatch ? allResults.filter((item) => item.batch_id === selectedBatch) : [];
    const attentionBands = new Set(
      (shown?.bands || [])
        .filter((item) => item.needs_attention ?? ["emerging", "progressing", "danger", "fifty-fifty"].includes((item.key || item.name || "").toLowerCase()))
        .map((item) => item.key || item.name),
    );
    const danger = [...results].filter((result) => {
      if (result.status !== "scored") return false;
      if (result.needs_attention != null) return Boolean(result.needs_attention);
      if (attentionBands.size) return Boolean(result.band && attentionBands.has(result.band));
      return result.band_place === "low" || result.band === "danger" || result.band === "emerging" || result.band === "progressing";
    }).sort((left, right) => (left.percentage ?? 0) - (right.percentage ?? 0) || (left.title || "").localeCompare(right.title || ""));
    const gaps = results.filter((result) => result.status === "missing" || result.status === "absent");
    const returnTo = encodeURIComponent(`/cards?${params.toString()}`);
    const subjectName = (id?: string | null) => optionLabel("subject", id) || "Subject";
    const paperName = (id?: string | null) => optionLabel("paper", id) || "Paper";
    const empty = shown?.empty_reason ? EMPTY_REASONS[shown.empty_reason] || "Nothing matches this report." : "";
    const selectedEnrollment = orderedMemberships.find((item) => item.batch_id === selectedBatch) || orderedMemberships[0];
    const courseName = optionLabel("course", selectedEnrollment?.course_id);
    const batchName = optionLabel("batch", selectedEnrollment?.batch_id);
    const studentName = shown?.display_name || (heading?.id === studentId ? heading.name : "");
    const studentCode = shown?.student_code || (heading?.id === studentId ? heading?.code : "");
    const photoInitials = studentName.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("");
    const photoId = shown?.photo_id || "";
    const retests = (shown?.retests || []).filter((item) => !selectedBatch || item.batch_id === selectedBatch);
    function printCard() {
      const previous = document.title;
      document.title = progressFileStem(studentName, studentCode || "", batchName);
      window.print();
      document.title = previous;
    }
    const typeTabs = examTabs(results, examTypes);
    const attentionTabs = examTabs(danger, examTypes);
    const cardTabs = [...typeTabs.map((tab) => examPanelId(tab.key)), "attention"];
    const activePanel = cardTabs.includes(panel) ? panel : (typeTabs[0] ? examPanelId(typeTabs[0].key) : "attention");
    return (
      <section className="panel wide record-page print-card" aria-busy={loading}>
        <div className="record-back">
          {listReturn ? <Link className="quiet back-link" to={listReturn}>← Students</Link> : <button type="button" className="quiet back-link" onClick={closeCard}>← Progress cards</button>}
        </div>
        {optionsError ? <p className="error" role="alert">{optionsError} <button type="button" className="quiet" onClick={() => setOptionsAttempt((value) => value + 1)}>Try again</button></p> : null}
        <div className="card-head">
          <div className="student-photo" role="img" aria-label={photoId && !photoFailed ? `Photo of ${studentName}` : (studentName ? `Photo space for ${studentName}` : "Student photo")}>
            {photoId && !photoFailed ? <img src={`/api/v1/students/${studentId}/photo?v=${photoId}`} alt="" onError={() => setPhotoFailed(true)} /> : photoInitials}
          </div>
          <div className="card-person">
            <p className="print-kicker">Progress card</p>
            <h1>{studentName || "Progress card"}</h1>
            <dl className="card-identity">
              {studentCode ? <div><dt>Student code</dt><dd>{studentCode}</dd></div> : null}
              {courseName ? <div><dt>Course</dt><dd>{courseName}</dd></div> : null}
              {orderedMemberships.length > 1 ? (
                <div>
                  <dt>Batch</dt>
                  <dd>
                    <select className="no-print" aria-label="Batch" value={selectedBatch} onChange={(event) => {
                      const next = new URLSearchParams(params);
                      const chosen = orderedMemberships.find((item) => item.batch_id === event.target.value);
                      next.set("batch_id", event.target.value);
                      if (chosen?.branch_id) next.set("branch_id", chosen.branch_id);
                      if (chosen?.course_id) next.set("course_id", chosen.course_id);
                      write(next);
                    }}>
                      {orderedMemberships.map((item) => <option key={item.batch_id} value={item.batch_id || ""}>{optionLabel("batch", item.batch_id) || "Batch"}</option>)}
                    </select>
                    <span className="print-only">{batchName || "Batch"}</span>
                  </dd>
                </div>
              ) : batchName ? <div><dt>Batch</dt><dd>{batchName}</dd></div> : null}
            </dl>
          </div>
          <div className="actions card-actions">
            {canPdf ? <button type="button" onClick={() => exportCard("pdf")} disabled={exporting}>PDF</button> : null}
            {canSheet ? <button type="button" onClick={() => exportCard("xlsx")} disabled={exporting}>Spreadsheet</button> : null}
            <button type="button" onClick={printCard}>Print</button>
            {session.actions.includes("student.lookup") ? <Link to={studentRecordHref(studentId, listReturn || "/students", { q: "", branch_id: selectedEnrollment?.branch_id || "", course_id: selectedEnrollment?.course_id || "", batch_id: selectedEnrollment?.batch_id || "" })}>View student</Link> : null}
          </div>
        </div>
        <p className="print-context">{[`Student code ${studentCode}`, courseName ? `Course ${courseName}` : "", batchName ? `Batch ${batchName}` : ""].filter(Boolean).join(". ")}</p>
        {exportJob ? (
          <StudentDialog title={exportJob.format === "pdf" ? "PDF progress card" : "Spreadsheet progress card"} onClose={() => setExportJob(null)}>
            {exportJob.state === "queued" || exportJob.state === "running" ? <p role="status">Preparing the progress card…</p> : null}
            {exportJob.state === "ready" ? (
              <>
                <p>{studentName ? `${studentName}'s progress card is ready.` : "The progress card is ready."}</p>
                {exportJob.filename ? <p className="export-file">{exportJob.filename}</p> : null}
                <div className="dialog-actions">
                  <button type="button" className="text-button" onClick={() => setExportJob(null)}>Close</button>
                  {exportJob.fileId ? <a className="button" href={`/api/v1/files/${exportJob.fileId}`}>Download</a> : null}
                </div>
              </>
            ) : null}
            {exportJob.state === "failed" ? (
              <>
                <p className="error" role="alert">{exportJob.error || "The export failed."}</p>
                <div className="dialog-actions">
                  <button type="button" onClick={() => setExportJob(null)}>Close</button>
                </div>
              </>
            ) : null}
          </StudentDialog>
        ) : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        {cardPending ? <p role="status">Loading this card…</p> : null}
        {shown && empty ? <p role="status">{empty}</p> : null}
        {shown && !empty ? (
          <>
            {shown.partial ? <p className="meta">{shown.coverage_note || "Authorized subjects only."} Rank and the top mark stay hidden where this card does not include the whole cohort.</p> : null}
            <nav className="page-tabs academic-panels" role="tablist" aria-label="Progress card" onKeyDown={(event) => moveTab(event, cardTabs, activePanel, setPanel)}>
              {typeTabs.map((tab) => (
                <button key={examPanelId(tab.key)} type="button" role="tab" aria-selected={activePanel === examPanelId(tab.key)} onClick={() => setPanel(examPanelId(tab.key))}>{tab.label}</button>
              ))}
              <button type="button" role="tab" aria-selected={activePanel === "attention"} onClick={() => setPanel("attention")}>Needs attention</button>
            </nav>
            {typeTabs.map((tab) => {
              const lines = examLines(results, tab.key, subjectName, paperName);
              const summary = kindSummary(shown, tab.key);
              const subjectSpans = new Map<string, number>();
              const examSpans = new Map<string, number>();
              for (const line of lines) {
                subjectSpans.set(line.subjectId, (subjectSpans.get(line.subjectId) || 0) + 1);
                examSpans.set(line.result.id, (examSpans.get(line.result.id) || 0) + 1);
              }
              const seenSubjects = new Set<string>();
              const seenExams = new Set<string>();
              const typeRetests = retests.filter((item) => (item.exam_kind || "") === tab.key);
              return (
                <div key={examPanelId(tab.key)} className={activePanel === examPanelId(tab.key) ? "card-panel" : "card-panel is-hidden"}>
                  <h2 className="sr-only">{tab.label}</h2>
                  {lines.length === 0 ? <p>No published subjects on this enrollment.</p> : (
                    <>
                  <AcademicStats performance={summary?.performance} subjects={summary?.subjects} subjectName={subjectName} />
                    <div className="table-wrap">
                      <table className="people-table">
                        <caption className="sr-only">{tab.label} results for {shown.display_name}.</caption>
                        <thead>
                          <tr>
                            <th>Subject</th>
                            <th>{tab.partHeading}</th>
                            <th>Mark</th>
                            <th>Percentage</th>
                            <th>Band</th>
                            <th>Batch Rank</th>
                            <th>Exam Rank</th>
                            <th>Exam Top Mark</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lines.map((line) => {
                            const firstSubject = !seenSubjects.has(line.subjectId);
                            if (firstSubject) seenSubjects.add(line.subjectId);
                            const firstExam = !seenExams.has(line.result.id);
                            if (firstExam) seenExams.add(line.result.id);
                            const result = line.result;
                            const examSpan = examSpans.get(result.id) || 1;
                            return (
                              <tr key={`${result.id}-${line.partKey}`}>
                                {firstSubject ? <td rowSpan={subjectSpans.get(line.subjectId) || 1}>{subjectName(line.subjectId)}</td> : null}
                                <td>
                                  {result.marksheet_id ? (
                                    <Link to={`/marksheets/${result.marksheet_id}?returnTo=${returnTo}`} aria-label={`${line.partLabel}, ${result.title}`}>{line.partLabel}</Link>
                                  ) : line.partLabel}
                                </td>
                                {firstExam ? (
                                  <>
                                    <td rowSpan={examSpan}>
                                      <div className="student-cell">
                                        <span className="nowrap">{resultMark(result)}</span>
                                        {result.attempt === "retest" ? <span className="meta">Retest</span> : null}
                                        {result.included_in_total === false ? <span className="meta">Kept out of the total</span> : null}
                                      </div>
                                    </td>
                                    <td rowSpan={examSpan}><ScoreBar percentage={result.percentage} band={result.band} place={result.band_place} color={result.band_color} /></td>
                                    <td rowSpan={examSpan}>{result.band ? <BandMark band={result.band} name={result.band_name} place={result.band_place} color={result.band_color} /> : resultMark(result)}</td>
                                    <td rowSpan={examSpan}>{result.batch_rank ?? result.rank ?? "—"}</td>
                                    <td rowSpan={examSpan}>{result.rank ?? "—"}</td>
                                    <td rowSpan={examSpan} className="nowrap">{formatMark(result.top_score, result.maximum)}</td>
                                  </>
                                ) : null}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    </>
                  )}
                  {typeRetests.length > 0 ? (
                    <div className="table-wrap">
                      <table className="people-table">
                        <caption>Original and retest</caption>
                        <thead><tr><th>Assessment</th><th>Original</th><th>Latest</th><th>Change</th><th>Basis</th></tr></thead>
                        <tbody>
                          {typeRetests.map((item) => (
                            <tr key={item.title}>
                              <td>{item.title}</td>
                              <td>{formatPercent(item.original_percentage)}%</td>
                              <td>{formatPercent(item.latest_percentage)}%</td>
                              <td>{item.change == null ? "—" : `${item.change > 0 ? "+" : ""}${item.change}`}</td>
                              <td>{item.baseline_outside_period ? "Original is outside this period and is not in the total" : "Both attempts are in this report"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              );
            })}
            <div className={activePanel === "attention" ? "card-panel" : "card-panel is-hidden"}>
            <h2 className="sr-only">Needs attention</h2>
            {danger.length === 0 && gaps.length === 0 ? <p>Nothing in this view needs attention or is absent.</p> : null}
            {danger.length === 0 && gaps.length > 0 ? <p>No scored results in this view fall in a Needs attention band.</p> : null}
            {attentionTabs.map((tab) => {
              const lines = examLines(danger, tab.key, subjectName, paperName);
              if (lines.length === 0) return null;
              const subjectSpans = new Map<string, number>();
              const examSpans = new Map<string, number>();
              for (const line of lines) {
                subjectSpans.set(line.subjectId, (subjectSpans.get(line.subjectId) || 0) + 1);
                examSpans.set(line.result.id, (examSpans.get(line.result.id) || 0) + 1);
              }
              const seenSubjects = new Set<string>();
              const seenExams = new Set<string>();
              return (
                <div key={`attention-${tab.key}`} className="attention-exam-block">
                  <h3>{tab.label}</h3>
                  <div className="table-wrap">
                    <table className="people-table">
                      <caption className="sr-only">{tab.label} results that need attention for {shown.display_name}.</caption>
                      <thead>
                        <tr>
                          <th>Subject</th>
                          <th>{tab.partHeading}</th>
                          <th>Mark</th>
                          <th>Percentage</th>
                          <th>Band</th>
                          <th>Batch Rank</th>
                          <th>Exam Rank</th>
                          <th>Exam Top Mark</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((line) => {
                          const firstSubject = !seenSubjects.has(line.subjectId);
                          if (firstSubject) seenSubjects.add(line.subjectId);
                          const firstExam = !seenExams.has(line.result.id);
                          if (firstExam) seenExams.add(line.result.id);
                          const result = line.result;
                          const examSpan = examSpans.get(result.id) || 1;
                          return (
                            <tr key={`${result.id}-${line.partKey}`}>
                              {firstSubject ? <td rowSpan={subjectSpans.get(line.subjectId) || 1}>{subjectName(line.subjectId)}</td> : null}
                              <td>
                                {result.marksheet_id ? (
                                  <Link to={`/marksheets/${result.marksheet_id}?returnTo=${returnTo}`} aria-label={`${line.partLabel}, ${result.title}`}>{line.partLabel}</Link>
                                ) : line.partLabel}
                              </td>
                              {firstExam ? (
                                <>
                                  <td rowSpan={examSpan}>
                                    <div className="student-cell">
                                      <span className="nowrap">{resultMark(result)}</span>
                                      {result.attempt === "retest" ? <span className="meta">Retest</span> : null}
                                    </div>
                                  </td>
                                  <td rowSpan={examSpan}><ScoreBar percentage={result.percentage} band={result.band} place={result.band_place} color={result.band_color} /></td>
                                  <td rowSpan={examSpan}>{result.band ? <BandMark band={result.band} name={result.band_name} place={result.band_place} color={result.band_color} /> : resultMark(result)}</td>
                                  <td rowSpan={examSpan}>{result.batch_rank ?? result.rank ?? "—"}</td>
                                  <td rowSpan={examSpan}>{result.rank ?? "—"}</td>
                                  <td rowSpan={examSpan} className="nowrap">{formatMark(result.top_score, result.maximum)}</td>
                                </>
                              ) : null}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
            {gaps.length > 0 ? (
              <div className="table-wrap">
                <table className="people-table">
                  <caption className="sr-only">Absent results for {shown.display_name}.</caption>
                  <thead><tr><th>Assessment</th><th>Status</th></tr></thead>
                  <tbody>
                    {gaps.map((result) => (
                      <tr key={result.id}>
                        <td>{result.marksheet_id ? <Link to={`/marksheets/${result.marksheet_id}?returnTo=${returnTo}`}>{result.title}</Link> : result.title}</td>
                        <td>{result.status === "missing" ? "Missing" : "Absent"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            </div>
            <BandKey bands={shown.bands} />
          </>
        ) : null}
      </section>
    );
  }

  return (
    <RegisterPage eyebrow="Reports" title="Progress cards">
      <ListToolbar
        searchLabel="Search progress cards"
        placeholder="Name or student id"
        query={query}
        onQuery={setQuery}
        onSearch={commitSearch}
        sort={sort}
        sortOptions={sortOptions}
        onSort={chooseSort}
        direction={direction}
        directionLabels={directionLabelsFor(sort)}
        onDirection={chooseDirection}
        onOpenFilters={openFilters}
        summary={loading ? "Loading students…" : error ? "Students could not be loaded." : total === 0 ? "0 students" : `${rangeFrom}–${rangeTo} of ${total}`}
        chips={chips}
        onRemove={removeFilter}
        onClear={clearFilters}
        filtered={filtered}
      />
      {optionsError ? <p className="error" role="alert">{optionsError} <button type="button" className="quiet" onClick={() => setOptionsAttempt((value) => value + 1)}>Try again</button></p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!loading && summary && total > 0 && summary.with_results > 0 ? (
        <div className="academic-stats">
          <div><span>Weighted performance</span><strong>{summary.percentage == null ? "—" : `${formatPercent(summary.percentage)}%`}</strong>{summary.band ? <BandMark band={summary.band} name={summary.band_name} place={summary.band_place} color={summary.band_color} /> : <small>Scored marks ÷ corresponding maxima</small>}</div>
          <div><span>Students</span><strong>{summary.students}</strong><small>{summary.with_results} with published results</small></div>
          <div><span>Scored results</span><strong>{summary.scored}<small> / {summary.expected}</small></strong><small>Expected exams exclude Joined after exam</small></div>
          <div><span>Missing or absent</span><strong>{summary.missing + summary.absent}</strong><small>{summary.missing} missing · {summary.absent} absent</small></div>
          <div><span>Joined after exam</span><strong>{summary.exempt ?? 0}</strong><small>Not counted in expected exams</small></div>
        </div>
      ) : null}
      {!loading && total === 0 ? (
        <p role="status">
          {filtered
            ? "No students match this search and scope. Widen the branch, course, batch, or intake filters, or clear search."
            : "No students in this scope yet. Choose a branch and course in the toolbar, or open Students to enroll someone."}
        </p>
      ) : null}
      {!loading && total > 0 && students.length === 0 ? <p role="status">No students on this page.</p> : null}
      {students.length > 0 ? (
        <div className="table-wrap">
          <table className="people-table progress-cards-table">
            <caption className="sr-only">Progress cards for the current filters</caption>
            <thead>
              <tr>
                <th className="place">#</th>
                <th>Student</th>
                <th>Performance</th>
                <th>Results</th>
                <th>Band</th>
                <th>Batch</th>
              </tr>
            </thead>
            <tbody>
              {students.flatMap((student) => (
                (student.enrollments || [])
                  .filter((enrollment) => enrollment.batch_id)
                  .map((enrollment) => ({ student, enrollment }))
              )).map(({ student, enrollment }, index) => {
                const unpublished = enrollment.empty_reason === "unpublished";
                const row = enrollment.performance;
                const batchLabel = enrollment.batch_name || optionLabel("batch", enrollment.batch_id) || "Batch";
                const bandColor = row?.band_color || undefined;
                return (
                  <tr
                    key={`${student.id}:${enrollment.batch_id}`}
                    className={bandColor ? "progress-cards-row is-banded" : "progress-cards-row"}
                    style={bandStyle(bandColor)}
                  >
                    <td className="place">{rangeFrom + index}</td>
                    <td>
                      <div className="person-cell">
                        <Link to={cardHref(student, enrollment)} onClick={() => stashListFilters(params)}>{student.display_name}</Link>
                        {student.student_code ? <span className="meta">{student.student_code}</span> : null}
                      </div>
                    </td>
                    <td>
                      {unpublished || !row
                        ? <span className="meta">No published results</span>
                        : <ScoreBar percentage={row.percentage} band={row.band} place={row.band_place} color={row.band_color} />}
                    </td>
                    <td>
                      {unpublished || !row
                        ? "—"
                        : (
                          <div className="person-cell">
                            <span className="nowrap">{row.scored} of {row.expected} scored</span>
                            {enrollment.latest_exam_date ? <span className="meta">Latest {formatDate(enrollment.latest_exam_date)}</span> : null}
                          </div>
                        )}
                    </td>
                    <td>
                      {row?.band
                        ? <BandMark band={row.band} name={row.band_name} place={row.band_place} color={row.band_color} />
                        : <span className="meta">—</span>}
                    </td>
                    <td>{batchLabel}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {!error && total > 0 ? (
        <Pager from={rangeFrom} to={rangeTo} total={total} page={page} pages={pages} onPage={setPage} />
      ) : null}
      {filtersOpen ? (
        <StudentDialog title="Filters" onClose={() => setFiltersOpen(false)}>
          <form className="form-grid" onSubmit={applyFilters}>
            <label>Branch
              <select aria-label="Branch" value={filterDraft.branch_id} onChange={(event) => editDraft("branch_id", event.target.value)}>
                <option value="">Any branch</option>
                {(options.branch || []).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>Course
              <select aria-label="Course" value={filterDraft.course_id} onChange={(event) => editDraft("course_id", event.target.value)}>
                <option value="">Any course</option>
                {draftScope.courses.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>Intake
              <select aria-label="Intake" value={filterDraft.period} onChange={(event) => editDraft("period", event.target.value)}>
                <option value="">Any intake</option>
                {draftScope.periodChoices.map((key) => <option key={key} value={key}>{periodLabel(key)}</option>)}
              </select>
            </label>
            <label>Batch
              <select aria-label="Batch" value={filterDraft.batch_id} onChange={(event) => editDraft("batch_id", event.target.value)}>
                <option value="">Any batch</option>
                {draftScope.batches.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <FilterActions onReset={() => setFilterDraft({ branch_id: "", course_id: "", batch_id: "", period: "" })} onClose={() => setFiltersOpen(false)} />
          </form>
        </StudentDialog>
      ) : null}
    </RegisterPage>
  );
}
