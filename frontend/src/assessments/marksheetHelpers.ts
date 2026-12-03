import { Band } from "../bands";

export type Marksheet = {
  id: string;
  title: string;
  status: string;
  awaiting_approval?: boolean;
  branch_id?: string | null;
  course_id?: string | null;
  subject_id?: string | null;
  paper_id?: string | null;
  batch_ids?: string[];
  exam_date: string | null;
  exam_type: string | null;
  exam_kind?: string;
  source_file: string | null;
  exam_id?: string;
  source_sheet: string | null;
  file_id: string | null;
  maximum: number | null;
  revision: number | null;
  active_revision?: number | null;
  edit_version: number;
  uploader_name?: string;
  reviewer_name?: string;
  syllabus_item_ids?: string[];
  syllabus_item_names?: string[];
  coverage_label?: string;
};
export type Person = { id: string; display_name: string; student_code: string };
export type Result = {
  id: string;
  display_name?: string;
  student_code?: string;
  status: string;
  score: number | null;
  rank: number | null;
  percentage: number | null;
  band?: string | null;
  band_name?: string | null;
  band_place?: string | null;
  band_color?: string | null;
  previous_score: number | null;
  source?: { row?: number };
};
export type Detail = Marksheet & {
  attempt_kind?: string;
  available_students?: Person[];
  results: Result[];
  bands?: Band[] | null;
  course_bands?: Band[] | null;
  scope?: { kind: string; item_ids: string[] };
  scope_item_names?: string[];
  coverage_label?: string;
  correction_reason?: string;
};

export const RESULT_STATUS_LABELS: Record<string, string> = {
  scored: "Scored",
  absent: "Absent",
  missing: "Absent",
  exempt: "Joined after exam",
};

export function sheetStatusLabel(sheet: { status: string; awaiting_approval?: boolean }) {
  if (sheet.awaiting_approval) return "Updated — awaiting approval";
  return STATUS_OPTIONS.find((option) => option.id === sheet.status)?.label || sheet.status;
}

export function resultStatusLabel(status: string) {
  return RESULT_STATUS_LABELS[status] || status;
}
export type Draft = { score: string; status: string };

export const FILTER_KEYS = ["q", "status", "exam_type", "branch_id", "course_id", "batch_id", "period", "subject_id", "exam_date_from", "exam_date_to", "sort", "page"];
export const DIALOG_KEYS = ["branch_id", "course_id", "batch_id", "status", "subject_id", "exam_type", "exam_date_from", "exam_date_to"] as const;
export const SORT_OPTIONS = [
  ["title", "Assessment"],
  ["exam_date", "Exam date"],
  ["status", "Status"],
] as const;
export const STATUS_OPTIONS = [
  { id: "draft", label: "Draft" },
  { id: "submitted", label: "Submitted" },
  { id: "published", label: "Published" },
  { id: "withdrawn", label: "Withdrawn" },
];
export const LABELS: Record<string, string> = {
  q: "Search",
  status: "Status",
  exam_type: "Exam type",
  exam_date_from: "From",
  exam_date_to: "To",
  sort: "Sort",
  branch_id: "Branch",
  course_id: "Course",
  batch_id: "Batch",
  subject_id: "Subject",
};

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function readFilters(params: URLSearchParams) {
  return Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) || ""]));
}

export function dateRangeError(from: string, to: string) {
  if (from && to && from > to) return "The start date must be on or before the end date.";
  return "";
}

export function formatDate(value: string | null) {
  if (!value) return "—";
  const [year, month, day] = value.split("-");
  const label = MONTHS[Number(month) - 1];
  return label && day && year ? `${Number(day)} ${label} ${year}` : value;
}

export function statusClass(status: string) {
  if (status === "published") return "chip committed";
  if (status === "withdrawn" || status === "rejected") return "chip reject";
  if (status === "submitted") return "chip update";
  return "chip";
}

export function cardReturn(value: string | null) {
  if (!value || value.startsWith("//") || value.includes("://")) return "";
  if (value.startsWith("/batches/")) {
    const path = value.split("?")[0];
    if (/^\/batches\/[A-Za-z0-9]+$/.test(path)) return value;
  }
  if (value.startsWith("/cards") || value.startsWith("/views")) return value;
  return "";
}

export function scoreProblem(draft: Draft | undefined, maximum: number | null) {
  if (!draft || draft.status !== "scored") return "";
  const text = draft.score.trim();
  if (!text) return "Enter a score, or mark the row absent or joined after exam.";
  const score = Number(text);
  if (!Number.isFinite(score)) return "Enter a number.";
  if (score < 0 || (maximum != null && score > maximum)) {
    return `Use a score from 0 through ${maximum ?? "the maximum"}.`;
  }
  return "";
}

export function draftStatus(status: string) {
  return status === "missing" ? "absent" : status;
}

export function storedScore(value: string) {
  const text = value.trim();
  return text === "" ? null : Number(text);
}
