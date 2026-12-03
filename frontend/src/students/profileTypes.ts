import { Option } from "../filters";
import { AcademicRecord } from "../records";
import { StudentEnrollment } from "./links";
export type CourseProfile = { course_id: string; course_name: string; answers: { question_id: string; label?: string; value: string; answer_type?: string; choices?: string[] }[] };
export type BusinessAnswer = { question_id: string; label?: string; value: string };
export type FormQuestion = { id: string; label: string; answer_type: string; choices: string[]; required: boolean; on_profile?: boolean };
export type Alias = { id: string; display_name: string };
export type StudentActions = { edit: boolean; card: boolean; enroll: boolean; archive?: boolean; contact?: boolean };
export type SourceAdmission = { id: string; enquiry_id: string | null; course_name: string; status: string };
export type PublishedAssessment = { id: string; title: string; status: string; batch_id: string; score: number | null; maximum: number | null };
export type StudentDetail = {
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
export type ProfileValues = {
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
export type StudentTab = "overview" | "personal" | "education" | "enrollments" | "progress" | "admissions" | "history";
export const RECORD_TABS: StudentTab[] = ["overview", "personal", "education", "enrollments", "progress", "admissions", "history"];
export const EDIT_TABS = new Set<StudentTab>(["personal", "education", "admissions"]);
export type Conflict = { proposed: ProfileValues; current: ProfileValues; version: number };
export type Performance = {
  percentage: number | null;
  band: string | null;
  band_name?: string | null;
  band_place?: string | null;
  band_color?: string | null;
  scored?: number;
  expected?: number;
  missing?: number;
  absent?: number;
  exempt?: number;
};
export type ProgressResult = {
  id: string;
  title: string | null;
  subject_id?: string | null;
  paper_id?: string | null;
  batch_id?: string | null;
  status: string;
  score: number | null;
  maximum: number | null;
  percentage: number | null;
  band: string | null;
  band_name?: string | null;
  band_place?: string | null;
  band_color?: string | null;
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
export type ProgressSubject = {
  subject_id: string | null;
  paper_id?: string | null;
  percentage: number | null;
  scored: number;
  expected: number;
  band: string | null;
  band_name?: string | null;
  band_place?: string | null;
  band_color?: string | null;
};
export type ProgressExamKind = {
  exam_kind: string | null;
  performance: Performance;
  subjects: ProgressSubject[];
};
export type ProgressCard = {
  empty_reason: string | null;
  performance: Performance;
  results?: ProgressResult[];
  by_exam_kind?: ProgressExamKind[];
  subjects?: ProgressSubject[];
  partial?: boolean;
  coverage_note?: string | null;
};
export type HistorySide = {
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
export type HistoryEvent = { id: string; action: string; at: string; actor_name: string; before: HistorySide | null; after: HistorySide | null };
export type StudentOptions = { branches: Option[]; courses: Option[]; batches: Option[] };
export type TransferPreview = { source_batch: string; target_batch: string; source_ends_on: string; target_starts_on: string; overlap: string; results: string };

export const PROFILE_FIELDS = [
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
export const CONTACT_ORDER = ["date_of_birth", "gender", "blood_group", "phone", "email", "guardian_phone", "guardian_name", "notes"] as const;
export const ADDRESS_ORDER = ["street", "address_line_2", "place", "district", "state", "pin"] as const;
export const ACADEMIC_ORDER = ["qualification", "passing_year", "institution", "board"] as const;
export const WIDE_FACTS = new Set<string>(["guardian_name", "notes", "street", "address_line_2", "email", "institution", "board"]);
export const EMPTY_PROFILE: ProfileValues = {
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

export function profileFrom(record: StudentDetail): ProfileValues {
  const next = { ...EMPTY_PROFILE, display_name: record.display_name || "" };
  for (const [key] of PROFILE_FIELDS) next[key] = record[key] || "";
  return next;
}
