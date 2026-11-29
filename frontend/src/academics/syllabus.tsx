import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, api } from "../api";
import { formatDisplayDate } from "../format";
import { notify } from "../notify";
import { MultiSelect, StudentDialog } from "../ui";
import { useCurriculumKinds } from "./kinds";

export type SyllabusType = {
  key: string;
  label: string;
  roots: boolean;
  children: string[];
  archived?: boolean;
};
export type SyllabusLink = { kind: string; id: string; subject_id?: string };
export type SyllabusItem = {
  id: string;
  parent_id: string | null;
  type_key: string;
  title: string;
  description?: string;
  position: number;
  link?: SyllabusLink | null;
};
export type SyllabusState = {
  course_id: string;
  migrated?: boolean;
  revision: number;
  types: SyllabusType[];
  items: SyllabusItem[];
  published: { at?: string; draft_revision?: number } | null;
};
export type PublishedSyllabus = {
  course_id: string;
  published: boolean;
  published_at: string | null;
  draft_revision?: number;
  types: SyllabusType[];
  items: SyllabusItem[];
};
type Template = { id: string; name: string; description: string };

export function typeLabel(types: SyllabusType[], key: string) {
  return types.find((item) => item.key === key)?.label || key;
}

/** Depth of every item, following parent_id. */
export function itemDepths(items: SyllabusItem[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const depths = new Map<string, number>();
  function depthOf(item: SyllabusItem): number {
    const known = depths.get(item.id);
    if (known !== undefined) return known;
    depths.set(item.id, 0);
    const parent = item.parent_id ? byId.get(item.parent_id) : undefined;
    const depth = parent ? depthOf(parent) + 1 : 0;
    depths.set(item.id, depth);
    return depth;
  }
  items.forEach(depthOf);
  return depths;
}

/** Load a course syllabus draft. Pass an empty id to skip loading. */
export function useCourseSyllabus(courseId: string) {
  const [syllabus, setSyllabus] = useState<SyllabusState | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!courseId) {
      setSyllabus(null);
      return null;
    }
    try {
      const body = await api<SyllabusState>(`/api/v1/courses/${courseId}/syllabus`);
      setSyllabus(body);
      setError("");
      return body;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the syllabus.");
      return null;
    }
  }, [courseId]);
  useEffect(() => {
    setSyllabus(null);
    setError("");
    void load();
  }, [load]);
  return { syllabus, error, reload: load };
}

/** Load a course's published syllabus (the snapshot exams and online assessments read). Pass an empty id to skip. */
export function usePublishedSyllabus(courseId: string) {
  const [published, setPublished] = useState<PublishedSyllabus | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(Boolean(courseId));
  const load = useCallback(async () => {
    if (!courseId) {
      setPublished(null);
      setLoading(false);
      return null;
    }
    try {
      const body = await api<PublishedSyllabus>(`/api/v1/courses/${courseId}/syllabus/published`);
      setPublished(body);
      setError("");
      return body;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the published syllabus.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [courseId]);
  useEffect(() => {
    setPublished(null);
    setError("");
    setLoading(Boolean(courseId));
    void load();
  }, [load, courseId]);
  return { published, error, loading, reload: load };
}

export type CoverageOption = {
  id: string;
  label: string;
  type_key: string;
  isSubjectRoot: boolean;
  subject_id: string;
};

/**
 * Published syllabus items an exam or online assessment can cover: subject roots and everything linked below them.
 * Pass a subject id to keep one subject. A subject root alone means the whole subject.
 */
export function publishedSyllabusOptions(published: PublishedSyllabus | null, subjectId?: string): CoverageOption[] {
  if (!published?.published) return [];
  const depths = itemDepths(published.items);
  return published.items
    .filter((item) => item.link && (!subjectId || item.link.subject_id === subjectId || (item.link.kind === "subject" && item.link.id === subjectId)))
    .map((item) => {
      const link = item.link as SyllabusLink;
      const isSubjectRoot = link.kind === "subject";
      return {
        id: item.id,
        label: isSubjectRoot
          ? `${item.title} · whole subject`
          : `${"· ".repeat(Math.max(0, depths.get(item.id) || 0))}${typeLabel(published.types, item.type_key)} · ${item.title}`,
        type_key: item.type_key,
        isSubjectRoot,
        subject_id: link.subject_id || link.id,
      };
    });
}

/** The shape MultiSelect wants. */
export function coverageChoices(options: CoverageOption[]) {
  return options.map((item) => ({ id: item.id, name: item.label }));
}

/** True when a subject root is picked together with something else in that subject. */
export function selectionNeedsRootChildConfirm(options: CoverageOption[], selectedIds: string[]) {
  const picked = options.filter((item) => selectedIds.includes(item.id));
  return picked.some((root) => root.isSubjectRoot && picked.some((other) => !other.isSubjectRoot && other.subject_id === root.subject_id));
}

/** Plain titles for the picked ids, for summaries. */
export function coverageSummary(options: CoverageOption[], selectedIds: string[]) {
  return options
    .filter((item) => selectedIds.includes(item.id))
    .map((item) => item.label.replace(/^(· )+/, ""));
}

/** Asks before saving a whole-subject pick together with items inside that subject. */
export function RootChildConfirmDialog({
  options,
  selectedIds,
  onConfirm,
  onCancel,
}: {
  options: CoverageOption[];
  selectedIds: string[];
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const picked = options.filter((item) => selectedIds.includes(item.id));
  const roots = picked.filter((item) => item.isSubjectRoot);
  const children = picked.filter((item) => !item.isSubjectRoot);
  return (
    <StudentDialog title="Confirm syllabus coverage" onClose={onCancel}>
      <div className="form-grid">
        <p className="span-2">
          You picked a whole subject together with items inside it. The whole subject already covers those items, so only pick both if you want them listed separately.
        </p>
        <div className="span-2">
          <p className="meta">Whole subject</p>
          <ul>{roots.map((item) => <li key={item.id}>{item.label.replace(/ · whole subject$/, "")}</li>)}</ul>
          <p className="meta">Also picked ({children.length})</p>
          <ul>{children.map((item) => <li key={item.id}>{item.label.replace(/^(· )+/, "")}</li>)}</ul>
        </div>
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
          <button type="button" onClick={onConfirm}>Confirm</button>
        </div>
      </div>
    </StudentDialog>
  );
}

/** Runs an action straight away, or after the user confirms a whole-subject plus items pick. */
export function useRootChildConfirm(options: CoverageOption[]) {
  const [pending, setPending] = useState<{ ids: string[]; proceed: () => void } | null>(null);
  const guard = useCallback((ids: string[], proceed: () => void) => {
    if (selectionNeedsRootChildConfirm(options, ids)) setPending({ ids, proceed });
    else proceed();
  }, [options]);
  const dialog = pending ? (
    <RootChildConfirmDialog
      options={options}
      selectedIds={pending.ids}
      onCancel={() => setPending(null)}
      onConfirm={() => {
        const run = pending.proceed;
        setPending(null);
        run();
      }}
    />
  ) : null;
  return { guard, dialog };
}

/**
 * Add syllabus items under a subject, then publish so they can be picked. Items are created in the draft (and linked into the
 * curriculum), listed here to check, and only usable once published. "Auto-publish" also hands the new ids back for selection.
 */
export function AddCoverageDialog({
  courseId,
  subjectId,
  onPublished,
  onClose,
}: {
  courseId: string;
  subjectId?: string;
  onPublished: (newIds: string[], autoSelect: boolean) => Promise<void> | void;
  onClose?: () => void;
}) {
  const kinds = useCurriculumKinds();
  const { syllabus, reload } = useCourseSyllabus(courseId);
  const [chosenSubject, setChosenSubject] = useState(subjectId || "");
  const [typeKey, setTypeKey] = useState("");
  const [title, setTitle] = useState("");
  const [added, setAdded] = useState<{ id: string; title: string; typeKey: string }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = onClose || (() => undefined);

  const roots = useMemo(
    () => (syllabus?.items || []).filter((item) => item.link?.kind === "subject"),
    [syllabus],
  );
  const subject = subjectId || chosenSubject || (roots.length === 1 ? roots[0].link?.id || "" : "");
  const choices = useMemo(() => {
    const types = (syllabus?.types || []).filter((item) => !item.archived && item.key !== "subject");
    const known = types.filter((item) => kinds.some((kind) => kind.key === item.key && !kind.archived));
    return known.length ? known : types;
  }, [syllabus, kinds]);
  const chosen = choices.find((item) => item.key === typeKey)?.key
    || choices.find((item) => item.key === "chapter")?.key
    || choices.find((item) => item.key === "unit")?.key
    || choices[0]?.key
    || "";

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const created = await api<{ id: string }>(`/api/v1/courses/${courseId}/syllabus/items`, {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), type_key: chosen, subject_id: subject, ensure_link: true }),
      });
      setAdded((current) => [...current, { id: created.id, title: title.trim(), typeKey: chosen }]);
      setTitle("");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the syllabus item.");
    } finally {
      setBusy(false);
    }
  }

  async function publish(autoSelect: boolean) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/courses/${courseId}/syllabus/publish`, { method: "POST" });
      await onPublished(added.map((item) => item.id), autoSelect);
      notify(autoSelect && added.length ? "Syllabus published and selected." : "Syllabus published.");
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not publish the syllabus.");
      setBusy(false);
    }
  }

  return (
    <StudentDialog title="Add syllabus coverage" onClose={close} dirty={Boolean(title.trim()) || added.length > 0}>
      <form className="form-grid" onSubmit={add}>
        {!subjectId ? (
          <label className="span-2">Subject
            <select aria-label="Subject" value={subject} onChange={(event) => setChosenSubject(event.target.value)}>
              <option value="">Choose a subject</option>
              {roots.map((item) => <option key={item.id} value={item.link?.id || ""}>{item.title}</option>)}
            </select>
          </label>
        ) : null}
        <label>Type
          <select aria-label="Syllabus item type" value={chosen} onChange={(event) => setTypeKey(event.target.value)}>
            {choices.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <label>Name
          <input aria-label="Syllabus item name" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required />
        </label>
        <div className="dialog-actions span-2">
          <button type="submit" disabled={busy || !title.trim() || !chosen || !subject}>Add to list</button>
        </div>
        {added.length > 0 ? (
          <div className="span-2">
            <p className="meta">Added, not published yet ({added.length})</p>
            <ul>
              {added.map((item) => (
                <li key={item.id}>{syllabus ? typeLabel(syllabus.types, item.typeKey) : item.typeKey} · {item.title}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="meta span-2">Items only count once the syllabus is published. Publish adds them to the course syllabus. Auto-publish also selects them here.</p>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" disabled={busy} onClick={close}>Cancel</button>
          <button type="button" className="quiet" disabled={busy} onClick={() => void publish(false)}>Publish</button>
          <button type="button" disabled={busy || added.length === 0} onClick={() => void publish(true)}>Auto-publish</button>
        </div>
      </form>
    </StudentDialog>
  );
}

/** Published-syllabus picker for one subject (or a whole course) with an Add coverage shortcut. */
export function usePublishedCoverage(courseId: string, subjectId?: string) {
  const { published, error, loading, reload } = usePublishedSyllabus(courseId);
  const options = useMemo(() => publishedSyllabusOptions(published, subjectId), [published, subjectId]);
  return { published, error, loading, reload, options, hasPublished: Boolean(published?.published) };
}

export function SyllabusCoverageField({
  courseId,
  subjectId,
  coverage,
  values,
  onChange,
  label = "Syllabus",
  disabled = false,
  invalid,
  canAdd = true,
}: {
  courseId: string;
  subjectId?: string;
  coverage: ReturnType<typeof usePublishedCoverage>;
  values: string[];
  onChange: (ids: string[]) => void;
  label?: string;
  disabled?: boolean;
  invalid?: boolean;
  canAdd?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const blocked = disabled || !courseId;

  async function backfill() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/courses/${courseId}/syllabus/backfill-exams`, { method: "POST" });
      await coverage.reload();
      notify("Syllabus built from the curriculum and published.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not publish from the curriculum.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <span className="inline-field">
        <MultiSelect
          ariaLabel={label}
          emptyLabel={blocked ? "Choose a subject first" : "Choose syllabus coverage"}
          options={coverageChoices(coverage.options)}
          values={values}
          disabled={blocked || !coverage.hasPublished}
          invalid={invalid ?? (!blocked && coverage.hasPublished && values.length === 0)}
          onChange={onChange}
        />
        {canAdd ? <button type="button" className="quiet" disabled={blocked} onClick={() => setAdding(true)}>Add</button> : null}
      </span>
      {!blocked && coverage.error ? <span className="error" role="alert">{coverage.error}</span> : null}
      {!blocked && !coverage.loading && !coverage.error && !coverage.hasPublished ? (
        <span className="meta">
          This course has no published syllabus yet. {canAdd ? (
            <>
              <button type="button" className="quiet" onClick={() => setAdding(true)}>Add and publish</button>{" "}
              <button type="button" className="quiet" disabled={busy} onClick={() => void backfill()}>Publish from curriculum</button>{" "}
            </>
          ) : null}
          <Link to={`/courses/${courseId}?section=syllabus`}>Open the course syllabus</Link>
        </span>
      ) : null}
      {!blocked && coverage.hasPublished && coverage.options.length === 0 ? (
        <span className="meta">The published syllabus has nothing for this subject. Add a syllabus item to cover it.</span>
      ) : null}
      {error ? <span className="error" role="alert">{error}</span> : null}
      {adding ? (
        <AddCoverageDialog
          courseId={courseId}
          subjectId={subjectId}
          onClose={() => setAdding(false)}
          onPublished={async (newIds, autoSelect) => {
            await coverage.reload();
            if (autoSelect && newIds.length) onChange([...new Set([...values, ...newIds])]);
          }}
        />
      ) : null}
    </>
  );
}

type Editing =
  | { mode: "add"; parentId: string }
  | { mode: "rename"; item: SyllabusItem }
  | { mode: "move"; item: SyllabusItem }
  | { mode: "insert"; item: SyllabusItem }
  | { mode: "levels" };

function descendantIds(items: SyllabusItem[], rootId: string): Set<string> {
  const kids = new Map<string | null, string[]>();
  for (const item of items) {
    const key = item.parent_id || null;
    const list = kids.get(key) || [];
    list.push(item.id);
    kids.set(key, list);
  }
  const out = new Set<string>();
  const stack = [...(kids.get(rootId) || [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(kids.get(id) || []));
  }
  return out;
}

function canPlaceType(types: SyllabusType[], typeKey: string, parent: SyllabusItem | null | undefined) {
  if (!parent) return Boolean(types.find((item) => item.key === typeKey)?.roots);
  const holder = types.find((item) => item.key === parent.type_key);
  return Boolean(holder && !holder.archived && holder.children.includes(typeKey));
}

export function CourseSyllabusPanel({ courseId, canEdit }: { courseId: string; canEdit: boolean }) {
  const { syllabus, error: loadError, reload } = useCourseSyllabus(courseId);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [busy, setBusy] = useState(false);

  const depths = useMemo(() => itemDepths(syllabus?.items || []), [syllabus]);
  const dirty = Boolean(syllabus && syllabus.published?.draft_revision !== syllabus.revision);

  async function run(action: () => Promise<string | void>, failure: string) {
    setBusy(true);
    setError("");
    try {
      const message = await action();
      await reload();
      if (message) notify(message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : failure);
    } finally {
      setBusy(false);
    }
  }

  function publish() {
    void run(async () => {
      await api(`/api/v1/courses/${courseId}/syllabus/publish`, { method: "POST" });
      return "Syllabus published.";
    }, "Could not publish the syllabus.");
  }

  function backfill() {
    if (!window.confirm("Import missing curriculum, link every exam without syllabus coverage, and publish?")) return;
    void run(async () => {
      const result = await api<{ updated: number; skipped: number; published: number }>(
        `/api/v1/courses/${courseId}/syllabus/backfill-exams`, { method: "POST" },
      );
      return `Backfilled ${result.updated} ${result.updated === 1 ? "exam" : "exams"}${result.skipped ? `, ${result.skipped} skipped` : ""}. Published ${result.published} items.`;
    }, "Could not backfill exams.");
  }

  function importMissing() {
    void run(async () => {
      const result = await api<{ added: number }>(`/api/v1/courses/${courseId}/syllabus/import-missing`, { method: "POST" });
      return result.added ? `Imported ${result.added} ${result.added === 1 ? "item" : "items"} from the curriculum.` : "Nothing was missing from the curriculum.";
    }, "Could not import from the curriculum.");
  }

  function remove(item: SyllabusItem) {
    if (!window.confirm(`Delete ${item.title} from the draft syllabus?`)) return;
    void run(async () => {
      try {
        await api(`/api/v1/syllabus/items/${item.id}`, { method: "DELETE" });
      } catch (reason) {
        if (reason instanceof ApiError && reason.code === "syllabus.has_children") {
          if (!window.confirm(`${item.title} has items inside it. Delete them too?`)) return;
          await api(`/api/v1/syllabus/items/${item.id}?cascade=true`, { method: "DELETE" });
        } else {
          throw reason;
        }
      }
      return `Deleted ${item.title}.`;
    }, "Could not delete the item.");
  }

  async function openTemplates() {
    setError("");
    try {
      const body = await api<{ items: Template[] }>("/api/v1/syllabus-templates");
      setTemplates(body.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load templates.");
    }
  }

  if (!syllabus) {
    return loadError ? <p className="error" role="alert">{loadError}</p> : <p>Loading syllabus…</p>;
  }

  return (
    <>
      <div className="title-row">
        <div>
          <h2>Syllabus</h2>
          <p className="meta">
            Draft revision {syllabus.revision} · {syllabus.published?.at
              ? `Published ${formatDisplayDate(syllabus.published.at)} (revision ${syllabus.published.draft_revision ?? "—"})${dirty ? " · Draft has unpublished changes" : ""}`
              : "Not published yet"}
          </p>
        </div>
        {canEdit ? (
          <div className="row-actions">
            <button type="button" disabled={busy} onClick={() => setEditing({ mode: "add", parentId: "" })}>Add item</button>
            <button type="button" className="quiet" disabled={busy} onClick={() => setEditing({ mode: "levels" })}>Levels</button>
            <button type="button" className="quiet" disabled={busy} onClick={importMissing}>Import missing</button>
            <button type="button" className="quiet" disabled={busy} onClick={() => void openTemplates()}>Apply template</button>
            <button type="button" className="quiet" disabled={busy} onClick={backfill}>Backfill exams</button>
            <button type="button" disabled={busy || (!dirty && Boolean(syllabus.published))} onClick={publish}>Publish</button>
          </div>
        ) : null}
      </div>
      {canEdit && (dirty || !syllabus.published) ? (
        <div className="title-row" role="status">
          <p><strong>{syllabus.published ? "This draft has unpublished changes." : "This syllabus is not published."}</strong> Exams, the ECR, and online assessments only see the published syllabus.</p>
          <button type="button" disabled={busy} onClick={publish}>Publish syllabus</button>
        </div>
      ) : null}
      <p className="meta">Subjects are the top level and mirror the course subjects. Use Levels to choose which outline types this course uses (Chapter, Unit, Module, and so on) and what can nest under what. Publishing copies this draft so batches, exams, and online assessments read a stable outline. Use Move or Insert level to reshape nesting. Import missing adds curriculum subjects, papers, and units that are not here yet. Renaming a subject here renames it everywhere, and a subject in use by exams, grants, or teaching cannot be deleted.</p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {syllabus.items.length === 0 ? <p>No syllabus items yet. {canEdit ? "Add an item, import from the curriculum, or apply a template." : ""}</p> : (
        <ul className="syllabus-tree" style={{ listStyle: "none", padding: 0 }}>
          {syllabus.items.map((item) => (
            <li key={item.id} style={{ paddingLeft: `${(depths.get(item.id) || 0) * 1.25}rem` }}>
              <div className="title-row">
                <span>
                  <span className="meta">{typeLabel(syllabus.types, item.type_key)}</span>{" · "}
                  {(depths.get(item.id) || 0) === 0 ? <strong>{item.title}</strong> : item.title}
                  {item.link ? null : <span className="meta"> · not in curriculum</span>}
                </span>
                {canEdit ? (
                  <span className="row-actions">
                    <button type="button" className="quiet" disabled={busy} onClick={() => setEditing({ mode: "add", parentId: item.id })}>Add inside</button>
                    <button type="button" className="quiet" disabled={busy} onClick={() => setEditing({ mode: "insert", item })}>Insert level</button>
                    <button type="button" className="quiet" disabled={busy} onClick={() => setEditing({ mode: "move", item })}>Move</button>
                    <button type="button" className="quiet" disabled={busy} onClick={() => setEditing({ mode: "rename", item })}>Rename</button>
                    <button type="button" className="quiet" disabled={busy} onClick={() => remove(item)}>Delete</button>
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing?.mode === "add" ? (
        <SyllabusItemForm
          syllabus={syllabus}
          courseId={courseId}
          parentId={editing.parentId}
          onClose={() => setEditing(null)}
          onSaved={async (title) => {
            setEditing(null);
            notify(`Added ${title}.`);
            await reload();
          }}
        />
      ) : null}
      {editing?.mode === "rename" ? (
        <RenameForm
          item={editing.item}
          onClose={() => setEditing(null)}
          onSaved={async (title) => {
            setEditing(null);
            notify(`Renamed to ${title}.`);
            await reload();
          }}
        />
      ) : null}
      {editing?.mode === "move" ? (
        <MoveForm
          syllabus={syllabus}
          item={editing.item}
          onClose={() => setEditing(null)}
          onSaved={async (label) => {
            setEditing(null);
            notify(label);
            await reload();
          }}
        />
      ) : null}
      {editing?.mode === "insert" ? (
        <InsertLevelForm
          syllabus={syllabus}
          courseId={courseId}
          item={editing.item}
          onClose={() => setEditing(null)}
          onSaved={async (label) => {
            setEditing(null);
            notify(label);
            await reload();
          }}
        />
      ) : null}
      {editing?.mode === "levels" ? (
        <LevelsForm
          syllabus={syllabus}
          courseId={courseId}
          onClose={() => setEditing(null)}
          onChanged={async (message) => {
            notify(message);
            await reload();
          }}
        />
      ) : null}
      {templates ? (
        <TemplateForm
          templates={templates}
          hasItems={syllabus.items.length > 0}
          courseId={courseId}
          onClose={() => setTemplates(null)}
          onApplied={async () => {
            setTemplates(null);
            notify("Template applied.");
            await reload();
          }}
        />
      ) : null}
    </>
  );
}

function SyllabusItemForm({
  syllabus,
  courseId,
  parentId,
  onClose,
  onSaved,
}: {
  syllabus: SyllabusState;
  courseId: string;
  parentId: string;
  onClose: () => void;
  onSaved: (title: string) => Promise<void>;
}) {
  const [parent, setParent] = useState(parentId);
  const [typeKey, setTypeKey] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const parentItem = syllabus.items.find((item) => item.id === parent);
  const allowedKeys = parentItem
    ? syllabus.types.find((item) => item.key === parentItem.type_key)?.children || []
    : syllabus.types.filter((item) => item.roots).map((item) => item.key);
  const choices = syllabus.types.filter((item) => !item.archived && allowedKeys.includes(item.key));
  const chosen = choices.find((item) => item.key === typeKey)?.key || choices[0]?.key || "";
  const depths = itemDepths(syllabus.items);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/courses/${courseId}/syllabus/items`, {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), type_key: chosen, parent_id: parent || null }),
      });
      await onSaved(title.trim());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the item.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Add syllabus item" onClose={onClose} dirty={Boolean(title.trim())}>
      <form className="form-grid" onSubmit={save}>
        <label className="span-2">Inside
          <select aria-label="Parent item" value={parent} onChange={(event) => setParent(event.target.value)}>
            <option value="">Top level</option>
            {syllabus.items.map((item) => (
              <option key={item.id} value={item.id}>{`${"· ".repeat(depths.get(item.id) || 0)}${item.title}`}</option>
            ))}
          </select>
        </label>
        <label>Type
          <select aria-label="Item type" value={chosen} onChange={(event) => setTypeKey(event.target.value)}>
            {choices.length === 0 ? <option value="">Nothing can go here</option> : null}
            {choices.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <label>Title
          <input aria-label="Item title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !title.trim() || !chosen}>Add item</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function RenameForm({ item, onClose, onSaved }: { item: SyllabusItem; onClose: () => void; onSaved: (title: string) => Promise<void> }) {
  const [title, setTitle] = useState(item.title);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/syllabus/items/${item.id}`, { method: "PATCH", body: JSON.stringify({ title: title.trim() }) });
      await onSaved(title.trim());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not rename the item.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Rename item" onClose={onClose} dirty={title !== item.title}>
      <form onSubmit={save}>
        <label>Title
          <input aria-label="Item title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required />
        </label>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !title.trim() || title.trim() === item.title}>Rename</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function MoveForm({
  syllabus,
  item,
  onClose,
  onSaved,
}: {
  syllabus: SyllabusState;
  item: SyllabusItem;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [parentId, setParentId] = useState(item.parent_id || "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const depths = itemDepths(syllabus.items);
  const blocked = useMemo(() => {
    const ids = descendantIds(syllabus.items, item.id);
    ids.add(item.id);
    return ids;
  }, [syllabus.items, item.id]);
  const parents = syllabus.items.filter((row) => !blocked.has(row.id) && canPlaceType(syllabus.types, item.type_key, row));
  const allowTop = canPlaceType(syllabus.types, item.type_key, null);
  const current = item.parent_id || "";

  async function save(event: FormEvent) {
    event.preventDefault();
    if (parentId === current) {
      onClose();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/syllabus/items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ parent_id: parentId || null }),
      });
      const parentTitle = parentId
        ? syllabus.items.find((row) => row.id === parentId)?.title || "new parent"
        : "top level";
      await onSaved(`Moved ${item.title} under ${parentTitle}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not move the item.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title={`Move ${item.title}`} onClose={onClose} dirty={parentId !== current}>
      <form className="form-grid" onSubmit={save}>
        <label className="span-2">New parent
          <select aria-label="New parent" value={parentId} onChange={(event) => setParentId(event.target.value)}>
            {allowTop ? <option value="">Top level</option> : null}
            {parents.map((row) => (
              <option key={row.id} value={row.id}>{`${"· ".repeat(depths.get(row.id) || 0)}${row.title}`}</option>
            ))}
          </select>
        </label>
        {!allowTop && parents.length === 0 ? (
          <p className="meta span-2">No valid parents for this type.</p>
        ) : null}
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || parentId === current || (!allowTop && !parentId)}>Move</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function InsertLevelForm({
  syllabus,
  courseId,
  item,
  onClose,
  onSaved,
}: {
  syllabus: SyllabusState;
  courseId: string;
  item: SyllabusItem;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const kinds = useCurriculumKinds();
  const parent = syllabus.items.find((row) => row.id === item.parent_id) || null;
  const choices = useMemo(() => {
    const byKey = new Map<string, { key: string; label: string }>();
    for (const type of syllabus.types) {
      if (type.archived || type.key === "subject") continue;
      byKey.set(type.key, { key: type.key, label: type.label });
    }
    for (const kind of kinds) {
      if (kind.archived) continue;
      if (!byKey.has(kind.key)) byKey.set(kind.key, { key: kind.key, label: kind.label });
    }
    return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [syllabus.types, kinds]);
  const preferred = choices.find((row) => row.key === "chapter")?.key || choices[0]?.key || "";
  const [typeKey, setTypeKey] = useState(preferred);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const chosen = choices.find((row) => row.key === typeKey)?.key || preferred;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!chosen || !title.trim()) return;
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/courses/${courseId}/syllabus/insert-level`, {
        method: "POST",
        body: JSON.stringify({ item_id: item.id, type_key: chosen, title: title.trim() }),
      });
      await onSaved(`Inserted ${title.trim()} above ${item.title}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not insert the level.");
      setSaving(false);
    }
  }

  if (item.type_key === "subject" || !item.parent_id) {
    return (
      <StudentDialog title={`Insert level above ${item.title}`} onClose={onClose} dirty={false}>
        <p>Subjects stay at the top level. Insert a level above a unit or paper under a subject instead.</p>
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>Close</button>
        </div>
      </StudentDialog>
    );
  }

  return (
    <StudentDialog title={`Insert level above ${item.title}`} onClose={onClose} dirty={Boolean(title.trim())}>
      <form className="form-grid" onSubmit={save}>
        <p className="meta span-2">
          Creates a new item where {item.title} sits now, then moves {item.title} under it
          {parent ? ` (under ${parent.title})` : ""}. Publish afterward so exams and the ECR see the new outline.
        </p>
        <label>Type
          <select aria-label="Inserted type" value={chosen} onChange={(event) => setTypeKey(event.target.value)}>
            {choices.length === 0 ? <option value="">No type available</option> : null}
            {choices.map((row) => <option key={row.key} value={row.key}>{row.label}</option>)}
          </select>
        </label>
        <label>Title
          <input aria-label="Inserted title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !title.trim() || !chosen}>Insert level</button>
        </div>
      </form>
    </StudentDialog>
  );
}

function LevelsForm({
  syllabus,
  courseId,
  onClose,
  onChanged,
}: {
  syllabus: SyllabusState;
  courseId: string;
  onClose: () => void;
  onChanged: (message: string) => Promise<void>;
}) {
  const [types, setTypes] = useState(syllabus.types);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [children, setChildren] = useState<string[]>([]);
  const [nestUnder, setNestUnder] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const usage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of syllabus.items) {
      counts.set(item.type_key, (counts.get(item.type_key) || 0) + 1);
    }
    return counts;
  }, [syllabus.items]);
  const active = types.filter((row) => !row.archived);
  const editing = active.find((row) => row.key === editingKey) || null;

  function startEdit(type: SyllabusType) {
    setAdding(false);
    setEditingKey(type.key);
    setLabel(type.label);
    setChildren([...type.children]);
    setNestUnder(active.filter((row) => row.key !== type.key && row.children.includes(type.key)).map((row) => row.key));
    setError("");
  }

  function startAdd() {
    setEditingKey(null);
    setAdding(true);
    setLabel("");
    const others = active.filter((row) => row.key !== "subject").map((row) => row.key);
    setChildren(others);
    setNestUnder(active.map((row) => row.key));
    setError("");
  }

  function toggle(list: string[], key: string, setter: (next: string[]) => void) {
    setter(list.includes(key) ? list.filter((item) => item !== key) : [...list, key]);
  }

  async function saveAdd(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = await api<{ types: SyllabusType[]; label: string }>(`/api/v1/courses/${courseId}/syllabus/types`, {
        method: "POST",
        body: JSON.stringify({ label: label.trim(), children, nest_under: nestUnder }),
      });
      setTypes(body.types);
      setAdding(false);
      setLabel("");
      await onChanged(`Added level ${body.label}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the level.");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setBusy(true);
    setError("");
    try {
      const payload: { label: string; children: string[]; nest_under?: string[] } = {
        label: label.trim(),
        children,
      };
      if (editing.key !== "subject") payload.nest_under = nestUnder;
      const body = await api<{ types: SyllabusType[] }>(`/api/v1/courses/${courseId}/syllabus/types/${editing.key}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setTypes(body.types);
      setEditingKey(null);
      await onChanged(`Updated ${label.trim()}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the level.");
    } finally {
      setBusy(false);
    }
  }

  async function removeType(type: SyllabusType) {
    if (type.key === "subject") return;
    const count = usage.get(type.key) || 0;
    if (count) {
      setError(`${type.label} is used by ${count} ${count === 1 ? "item" : "items"}. Retype or delete those first.`);
      return;
    }
    if (!window.confirm(`Remove ${type.label} from this course syllabus?`)) return;
    setBusy(true);
    setError("");
    try {
      const body = await api<{ types: SyllabusType[] }>(`/api/v1/courses/${courseId}/syllabus/types/${type.key}`, {
        method: "DELETE",
      });
      setTypes(body.types);
      if (editingKey === type.key) setEditingKey(null);
      await onChanged(`Removed ${type.label}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove the level.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudentDialog title="Syllabus levels" onClose={onClose} dirty={adding || Boolean(editingKey)}>
      <p className="meta">These levels are for this course only. Adding an item or inserting a level offers only the types listed here.</p>
      <ul className="syllabus-tree" style={{ listStyle: "none", padding: 0 }}>
        {active.map((type) => {
          const count = usage.get(type.key) || 0;
          const parents = active.filter((row) => row.children.includes(type.key)).map((row) => row.label);
          return (
            <li key={type.key}>
              <div className="title-row">
                <span>
                  <strong>{type.label}</strong>
                  <span className="meta">
                    {" · "}
                    {type.roots ? "top level" : parents.length ? `under ${parents.join(", ")}` : "not nested yet"}
                    {" · "}
                    {type.children.length
                      ? `contains ${type.children.map((key) => typeLabel(active, key)).join(", ")}`
                      : "leaf"}
                    {count ? ` · ${count} in draft` : " · unused"}
                  </span>
                </span>
                <span className="row-actions">
                  <button type="button" className="quiet" disabled={busy} onClick={() => startEdit(type)}>Edit</button>
                  {type.key === "subject" ? null : (
                    <button type="button" className="quiet" disabled={busy || count > 0} onClick={() => void removeType(type)}>
                      Remove
                    </button>
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {adding || editing ? (
        <form className="form-grid" onSubmit={adding ? saveAdd : saveEdit}>
          <h3 className="span-2">{adding ? "Add level" : `Edit ${editing?.label}`}</h3>
          <label className="span-2">Name
            <input aria-label="Level name" value={label} onChange={(event) => setLabel(event.target.value)} autoFocus required />
          </label>
          <fieldset className="span-2">
            <legend>Can contain</legend>
            {active.filter((row) => row.key !== (editing?.key || "")).map((row) => (
              <label key={row.key} style={{ display: "block" }}>
                <input
                  type="checkbox"
                  checked={children.includes(row.key)}
                  onChange={() => toggle(children, row.key, setChildren)}
                />{" "}
                {row.label}
              </label>
            ))}
          </fieldset>
          {(adding || (editing && editing.key !== "subject")) ? (
            <fieldset className="span-2">
              <legend>Can sit under</legend>
              {active.filter((row) => row.key !== (editing?.key || "")).map((row) => (
                <label key={row.key} style={{ display: "block" }}>
                  <input
                    type="checkbox"
                    checked={nestUnder.includes(row.key)}
                    onChange={() => toggle(nestUnder, row.key, setNestUnder)}
                  />{" "}
                  {row.label}
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className="dialog-actions span-2">
            <button type="button" className="quiet" disabled={busy} onClick={() => { setAdding(false); setEditingKey(null); }}>Cancel</button>
            <button type="submit" disabled={busy || !label.trim()}>{adding ? "Add level" : "Save level"}</button>
          </div>
        </form>
      ) : (
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={onClose}>Close</button>
          <button type="button" disabled={busy} onClick={startAdd}>Add level</button>
        </div>
      )}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </StudentDialog>
  );
}

function TemplateForm({
  templates,
  hasItems,
  courseId,
  onClose,
  onApplied,
}: {
  templates: Template[];
  hasItems: boolean;
  courseId: string;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const [templateId, setTemplateId] = useState(templates[0]?.id || "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const chosen = templates.find((item) => item.id === templateId);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/courses/${courseId}/syllabus/apply-template`, { method: "POST", body: JSON.stringify({ template_id: templateId }) });
      await onApplied();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not apply the template.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Apply template" onClose={onClose}>
      <form onSubmit={save}>
        {templates.length === 0 ? <p>No templates are available.</p> : (
          <label>Template
            <select aria-label="Template" value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
              {templates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        )}
        {chosen?.description ? <p className="meta">{chosen.description}</p> : null}
        <p className="meta">A template changes which item types this syllabus uses{hasItems ? ". Existing items are kept, and nothing changes if the template cannot hold them" : ""}.</p>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !templateId}>Apply template</button>
        </div>
      </form>
    </StudentDialog>
  );
}

/** Read-only published outline, for batch pages. */
export function PublishedSyllabusOutline({ courseId }: { courseId: string }) {
  const [published, setPublished] = useState<PublishedSyllabus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setPublished(null);
    setError("");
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
  const depths = useMemo(() => itemDepths(published?.items || []), [published]);
  if (!courseId) return <p>This batch has no course yet.</p>;
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!published) return <p>Loading syllabus…</p>;
  if (!published.published) return <p>No syllabus has been published for this course yet.</p>;
  return (
    <>
      <p className="meta">Published {published.published_at ? formatDisplayDate(published.published_at) : ""}{published.draft_revision != null ? ` · revision ${published.draft_revision}` : ""}</p>
      {published.items.length === 0 ? <p>The published syllabus is empty.</p> : (
        <ul className="syllabus-tree" style={{ listStyle: "none", padding: 0 }}>
          {published.items.map((item) => (
            <li key={item.id} style={{ paddingLeft: `${(depths.get(item.id) || 0) * 1.25}rem` }}>
              <span className="meta">{typeLabel(published.types, item.type_key)}</span>{" · "}
              {(depths.get(item.id) || 0) === 0 ? <strong>{item.title}</strong> : item.title}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
