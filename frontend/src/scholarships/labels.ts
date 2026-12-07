export type Exam = {
  id: string;
  title: string;
  exam_date: string;
  notes: string;
  subject_max: number;
  gk_max: number;
  subject_mark_per_question: number;
  gk_mark_per_question: number;
  subject_moderation: number;
  gk_moderation: number;
  qualification_percent: number;
  entry_count: number;
  created_at?: string | null;
};

export type Entry = {
  id: string;
  exam_id: string;
  name: string;
  roll_number: string;
  school_name: string;
  stream: string;
  class_label: string;
  subject_marks: number;
  gk_marks: number;
  subject_correct?: number | null;
  gk_correct?: number | null;
  moderation?: number | null;
  subject_moderation_share?: number | null;
  gk_moderation_share?: number | null;
  subject_mark_per_question?: number | null;
  gk_mark_per_question?: number | null;
  moderated_subject?: number | null;
  moderated_gk?: number | null;
  sheet_total?: number | null;
  total_marks: number;
  percentage?: number | null;
  qualified?: boolean | null;
  marks_mode?: string;
  rank?: number | null;
  phone: string;
  status?: string;
  send_status: string;
  last_sent_at?: string | null;
  last_error?: string;
  marksheet_file_id?: string | null;
};

export type ImportSummary = {
  id: string;
  filename: string;
  state: string;
  row_count: number;
  included_count: number;
  invalid_count: number;
  created_at?: string | null;
};

export function streamLabel(stream: string) {
  if (stream === "science") return "Science";
  if (stream === "commerce") return "Commerce";
  return stream || "—";
}

export function sendStatusLabel(status: string) {
  if (status === "sent") return "Sent";
  if (status === "failed") return "Failed";
  return "Not sent";
}

export function entryStatusLabel(status: string | undefined) {
  if (status === "published") return "Published";
  return "Draft";
}

export function waMeLink(phone: string, caption: string) {
  const digits = phone.replace(/\D/g, "");
  const international = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${international}?text=${encodeURIComponent(caption)}`;
}

export function scholarshipCaption(name: string, qualified: boolean, examTitle = "EXAM 2026-27") {
  const who = (name || "Student").trim() || "Student";
  if (qualified) {
    return (
      `Congratulations ${who}! You are eligible for the Talent Search Scholarship (${examTitle}). ` +
      "For more details, contact IAM TIRUR office: 9747 48 6666."
    );
  }
  return (
    `Keep going, ${who}! You haven't qualified for the Talent Search Scholarship (${examTitle}) this time. ` +
    "Keep learning, improve your preparation, and try again. For more details, contact IAM TIRUR office: 9747 48 6666."
  );
}

export function resultLabel(qualified: boolean | null | undefined) {
  if (qualified === true) return "Qualified";
  if (qualified === false) return "Not qualified";
  return "—";
}
