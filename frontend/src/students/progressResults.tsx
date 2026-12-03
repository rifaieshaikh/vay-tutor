import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useExamTypes, ExamType } from "../academics/kinds";
import { BandMark } from "../bands";
import { Option } from "../filters";
import { ProgressCard, ProgressResult } from "./profileTypes";

function partHeadingForKind(rows: ProgressResult[], key: string, fallback: string) {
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

function examTabs(rows: ProgressResult[], types: ExamType[]) {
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

function partKey(row: ProgressResult) {
  return row.part_key || `${row.subject_id || ""}|${row.paper_id || "subject"}`;
}

function partLabel(row: ProgressResult, paper: (id?: string | null) => string) {
  if (row.part_label) return row.part_label;
  if (row.paper_id) return paper(row.paper_id);
  return "Whole subject";
}

function examLines(rows: ProgressResult[], kind: string, subjectName: (id?: string | null) => string, paperName: (id?: string | null) => string) {
  const lines: { result: ProgressResult; partKey: string; partLabel: string; subjectId: string }[] = [];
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

function resultMark(result: ProgressResult) {
  if (result.status === "missing") return "Missing";
  if (result.status === "absent") return "Absent";
  if (result.status === "exempt") return "Joined after exam";
  if (result.score == null) return "—";
  return `${result.score} / ${result.maximum ?? "—"}`;
}

export function StudentProgressResults({
  card,
  marksheetHref,
  onNavigate,
}: {
  card: ProgressCard;
  marksheetHref: (marksheetId: string) => string;
  onNavigate?: () => void;
}) {
  const examTypes = useExamTypes();
  const [labels, setLabels] = useState<Record<string, Option[]>>({ subject: [], paper: [] });
  const [kind, setKind] = useState("");
  const results = card.results || [];
  const tabs = examTabs(results, examTypes);
  const tabKey = tabs.map((tab) => tab.key).join("\0");
  const active = tabs.some((tab) => tab.key === kind) ? kind : (tabs[0]?.key ?? "");
  const activeTab = tabs.find((tab) => tab.key === active) || tabs[0];

  useEffect(() => {
    let activeLoad = true;
    Promise.all(
      ["subject", "paper"].map(async (dimension) => {
        const page = await api<{ items: Option[] }>(`/api/v1/context/options?dimension=${dimension}`);
        return [dimension, page.items] as const;
      }),
    )
      .then((entries) => {
        if (!activeLoad) return;
        setLabels(Object.fromEntries(entries) as Record<string, Option[]>);
      })
      .catch(() => undefined);
    return () => {
      activeLoad = false;
    };
  }, []);

  useEffect(() => {
    const next = tabKey.split("\0")[0] ?? "";
    setKind((current) => (tabKey.split("\0").includes(current) ? current : next));
  }, [tabKey]);

  if (card.empty_reason) return null;

  const subjectName = (id?: string | null) => labels.subject?.find((item) => item.id === id)?.label || "Subject";
  const paperName = (id?: string | null) => labels.paper?.find((item) => item.id === id)?.label || "Paper";
  const performance = card.performance;
  const lines = activeTab ? examLines(results, activeTab.key, subjectName, paperName) : [];
  const subjectSpans = new Map<string, number>();
  const examSpans = new Map<string, number>();
  for (const line of lines) {
    subjectSpans.set(line.subjectId, (subjectSpans.get(line.subjectId) || 0) + 1);
    examSpans.set(line.result.id, (examSpans.get(line.result.id) || 0) + 1);
  }
  const seenSubjects = new Set<string>();
  const seenExams = new Set<string>();

  return (
    <div className="student-progress-results">
      <p className="student-progress-score">
        {performance.percentage == null ? "—" : `${performance.percentage.toFixed(2)}%`}
        {performance.band ? <BandMark band={performance.band} name={performance.band_name} place={performance.band_place} color={performance.band_color} /> : null}
        {performance.scored != null || performance.expected != null ? (
          <span className="meta">
            {performance.scored ?? 0}/{performance.expected ?? 0} scored
            {(performance.absent || performance.missing) ? ` · ${(performance.absent ?? 0) + (performance.missing ?? 0)} gap` : ""}
          </span>
        ) : null}
      </p>
      {card.partial ? <p className="meta">{card.coverage_note || "Authorized subjects only."}</p> : null}

      {results.length === 0 ? <p className="meta">No published results for this enrollment.</p> : null}
      {results.length > 0 && activeTab ? (
        <>
          {tabs.length > 1 ? (
            <label className="student-progress-kind">
              Exam type
              <select aria-label="Exam type" value={active} onChange={(event) => setKind(event.target.value)}>
                {tabs.map((tab) => (
                  <option key={tab.key || "exam"} value={tab.key}>{tab.label}</option>
                ))}
              </select>
            </label>
          ) : (
            <p className="meta student-progress-kind-label">{activeTab.label}</p>
          )}
          {lines.length === 0 ? <p className="meta">No published subjects for this exam type.</p> : (
            <div className="table-wrap">
              <table className="people-table progress-grid student-progress-grid">
                <caption className="sr-only">{activeTab.label} results</caption>
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>{activeTab.partHeading}</th>
                    <th>Mark</th>
                    <th>%</th>
                    <th>Band</th>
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
                            <Link to={marksheetHref(result.marksheet_id)} onClick={onNavigate} aria-label={`${line.partLabel}, ${result.title || activeTab.label}`}>
                              {line.partLabel}
                            </Link>
                          ) : line.partLabel}
                        </td>
                        {firstExam ? (
                          <>
                            <td rowSpan={examSpan}>
                              <span className="nowrap">{resultMark(result)}</span>
                              {result.attempt === "retest" ? <span className="meta"> · Retest</span> : null}
                            </td>
                            <td rowSpan={examSpan} className="nowrap">
                              {result.percentage == null ? "—" : `${result.percentage.toFixed(2)}%`}
                            </td>
                            <td rowSpan={examSpan}>
                              {result.band
                                ? <BandMark band={result.band} name={result.band_name} place={result.band_place} color={result.band_color} />
                                : result.status === "scored" ? "—" : resultMark(result)}
                            </td>
                          </>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
