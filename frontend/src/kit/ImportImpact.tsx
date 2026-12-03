import { ReactNode } from "react";

type PlannedTotals = {
  results?: Record<string, number>;
  students?: Record<string, number>;
  enrollments?: Record<string, number>;
};

export function ImportImpactPanel({
  title = "Import impact",
  people,
  results,
  children,
}: {
  title?: string;
  people?: { created?: number; updated?: number; unchanged?: number };
  results?: PlannedTotals;
  children?: ReactNode;
}) {
  const resultCounts = results || {};
  const studentCounts = people || {};
  return (
    <section className="import-impact-panel stack" aria-labelledby="import-impact-heading">
      <h2 id="import-impact-heading">{title}</h2>
      <dl className="import-impact-stats">
        <div>
          <dt>People</dt>
          <dd>
            {[
              (studentCounts.created ?? 0) > 0 ? `${studentCounts.created} new` : "",
              (studentCounts.updated ?? 0) > 0 ? `${studentCounts.updated} updated` : "",
              (studentCounts.unchanged ?? 0) > 0 ? `${studentCounts.unchanged} already on file` : "",
            ]
              .filter(Boolean)
              .join(", ") || "No people changes"}
          </dd>
        </div>
        {resultCounts.results ? (
          <div>
            <dt>Scores</dt>
            <dd>
              {resultCounts.results.insert || 0} new, {resultCounts.results.update || 0} will change,{" "}
              {resultCounts.results.unchanged || 0} unchanged, {resultCounts.results.skip || 0} skipped
              {(resultCounts.results.absent ?? 0) > 0 ? `, ${resultCounts.results.absent} marked absent` : ""}
            </dd>
          </div>
        ) : null}
        {resultCounts.enrollments ? (
          <div>
            <dt>Enrollments</dt>
            <dd>
              {resultCounts.enrollments.insert || 0} new, {resultCounts.enrollments.unchanged || 0} already in batch
            </dd>
          </div>
        ) : null}
      </dl>
      {children}
    </section>
  );
}