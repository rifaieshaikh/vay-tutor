import { useEffect, useState } from "react";
import { formatDisplayDate } from "../format";
import { recordedName, StudentEnrollment } from "./links";
import {
  BusinessAnswer,
  FormQuestion,
  HistorySide,
  PROFILE_FIELDS,
  RECORD_TABS,
  StudentDetail,
  StudentTab,
  WIDE_FACTS,
} from "./profileTypes";

function factText(key: string, value: unknown) {
  if (typeof value !== "string" || !value) return "";
  if (key === "date_of_birth") return formatDisplayDate(value);
  return value;
}

export function FactGrid({ order, values }: { order: readonly string[]; values: StudentDetail }) {
  return (
    <dl className="facts">
      {order.map((key) => {
        const text = factText(key, values[key as keyof StudentDetail]);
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

export function readSection(value: string | null): StudentTab {
  return RECORD_TABS.includes(value as StudentTab) ? value as StudentTab : "overview";
}

export function isCurrentEnrollment(item: StudentEnrollment) {
  return !item.ended_on && item.status !== "historical";
}

export function matchingEnrollments(rows: StudentEnrollment[], branch: string, course: string, batch: string) {
  return rows.filter((item) => {
    if (branch && item.branch_id !== branch) return false;
    if (course && item.course_id !== course) return false;
    if (batch && item.batch_id !== batch) return false;
    return true;
  });
}

export function progressEnrollment(rows: StudentEnrollment[], branch: string, course: string, batch: string, scope: string) {
  if (scope) {
    const selected = rows.find((item) => item.id === scope);
    if (selected) return selected;
  }
  const matching = matchingEnrollments(rows, branch, course, batch);
  const pool = matching.length ? matching : rows;
  if (batch) {
    return pool.find((item) => item.batch_id === batch) || pool.find(isCurrentEnrollment) || pool[0] || null;
  }
  return pool.find(isCurrentEnrollment) || pool[0] || null;
}

/** Enrollments for the progress switcher — current first, then the rest. */
export function progressEnrollmentOptions(rows: StudentEnrollment[]) {
  return [...rows].sort((left, right) => {
    const byCurrent = Number(isCurrentEnrollment(right)) - Number(isCurrentEnrollment(left));
    if (byCurrent) return byCurrent;
    return enrollmentLine(left).localeCompare(enrollmentLine(right));
  });
}

export function enrollmentLine(item: StudentEnrollment) {
  return [recordedName(item.branch_name), recordedName(item.course_name), recordedName(item.batch_name)].join(" · ");
}

export function enrollmentStateLabel(item: StudentEnrollment) {
  if (isCurrentEnrollment(item)) return "Current";
  if (item.status === "historical" || item.ended_on) return "Historical";
  return "Not recorded";
}

export function initials(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("");
}

export function historyText(value: HistorySide | null) {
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

export function Portrait({ name, studentId, photoId }: { name: string; studentId: string; photoId: string | null }) {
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

export function businessRows(stored: BusinessAnswer[], questions: FormQuestion[]): BusinessAnswer[] {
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
