import { ReactNode, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDisplayDate } from "../format";
import { StudentDialog } from "../ui";
import {
  countDescendants,
  PublishedSyllabus,
  SyllabusItem,
  syllabusChildrenMap,
  typeLabel,
} from "./syllabusTypes";

/** Read-only published outline, for batch pages. */
export function PublishedSyllabusOutline({ courseId }: { courseId: string }) {
  const [published, setPublished] = useState<PublishedSyllabus | null>(null);
  const [error, setError] = useState("");
  const [openRootId, setOpenRootId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setPublished(null);
    setError("");
    setOpenRootId(null);
    if (!courseId) return;
    api<PublishedSyllabus>(`/api/v1/courses/${courseId}/syllabus/published`)
      .then((body) => {
        if (!cancelled) setPublished(body);
      })
      .catch((reason: Error) => {
        if (!cancelled) setError(reason.message || "Could not load the syllabus.");
      });
    return () => {
      cancelled = true;
    };
  }, [courseId]);
  const childrenOf = useMemo(() => syllabusChildrenMap(published?.items || []), [published]);
  const roots = childrenOf.get(null) || [];
  const rootCount = roots.length;
  const types = published?.types || [];
  const openRoot = openRootId ? roots.find((item) => item.id === openRootId) || null : null;

  function renderBranch(items: SyllabusItem[], depth: number): ReactNode {
    if (!items.length) return null;
    return (
      <ul className={`syllabus-branch depth-${Math.min(depth, 3)}`}>
        {items.map((item, index) => {
          const kids = childrenOf.get(item.id) || [];
          const kind = typeLabel(types, item.type_key);
          const nested = kids.length ? countDescendants(childrenOf, item.id) : 0;
          const row = (
            <>
              <span className="syllabus-node-order" title={`Sort order ${index + 1}`}>{index + 1}</span>
              <span className="syllabus-node-copy">
                <span className="syllabus-node-type">{kind}</span>
                <span className="syllabus-node-title">{item.title}</span>
                {nested ? (
                  <span className="meta">{nested} {nested === 1 ? "item" : "items"}</span>
                ) : null}
              </span>
            </>
          );
          if (!kids.length) {
            return (
              <li key={item.id} className="syllabus-node is-leaf">
                <div className="syllabus-node-row">{row}</div>
              </li>
            );
          }
          return (
            <li key={item.id} className="syllabus-node has-kids is-group">
              <details className="syllabus-fold">
                <summary className="syllabus-node-row">{row}</summary>
                {renderBranch(kids, depth + 1)}
              </details>
            </li>
          );
        })}
      </ul>
    );
  }

  if (!courseId) return <p>This batch has no course yet.</p>;
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!published) return <p>Loading syllabus…</p>;
  if (!published.published) return <p>No syllabus has been published for this course yet.</p>;
  return (
    <>
      <ul className="overview-metric-grid syllabus-summary-cards" aria-label="Published syllabus">
        <li>
          <div className="overview-metric-card">
            <span className="overview-metric-label">Outline items</span>
            <strong className="overview-metric-count">{published.items.length}</strong>
            <span className="overview-metric-hint">
              {rootCount ? `${rootCount} at the top level` : "Empty outline"}
            </span>
          </div>
        </li>
        <li>
          <div className="overview-metric-card">
            <span className="overview-metric-label">Published</span>
            <strong className="overview-metric-count">{published.draft_revision ?? 0}</strong>
            <span className="overview-metric-hint">
              {published.published_at ? formatDisplayDate(published.published_at) : "—"}
            </span>
          </div>
        </li>
      </ul>
      {roots.length === 0 ? <p>The published syllabus is empty.</p> : (
        <ul className="syllabus-subject-list" aria-label="Subjects">
          {roots.map((root, index) => {
            const nested = countDescendants(childrenOf, root.id);
            return (
              <li key={root.id}>
                <button type="button" className="syllabus-subject-card" onClick={() => setOpenRootId(root.id)}>
                  <span className="syllabus-node-order" title={`Subject sort order ${index + 1}`}>{index + 1}</span>
                  <span className="syllabus-subject-card-copy">
                    <span className="syllabus-node-type">{typeLabel(types, root.type_key)}</span>
                    <strong className="syllabus-subject-card-title">{root.title}</strong>
                    <span className="meta">
                      {nested ? `${nested} ${nested === 1 ? "item" : "items"}` : "Empty"}
                    </span>
                  </span>
                  <span className="syllabus-subject-card-open">Open</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {openRoot ? (
        <StudentDialog title={openRoot.title} onClose={() => setOpenRootId(null)}>
          <div className="syllabus-subject-dialog">
            <p className="meta">
              Sort order {roots.findIndex((item) => item.id === openRoot.id) + 1}
              {" · "}
              {typeLabel(types, openRoot.type_key)}
            </p>
            {(childrenOf.get(openRoot.id) || []).length === 0 ? (
              <p className="meta">Nothing nested under this subject.</p>
            ) : (
              <div className="syllabus-outline is-dialog">{renderBranch(childrenOf.get(openRoot.id) || [], 1)}</div>
            )}
          </div>
        </StudentDialog>
      ) : null}
    </>
  );
}
