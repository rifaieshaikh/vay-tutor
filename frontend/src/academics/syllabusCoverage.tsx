import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { notify } from "../notify";
import { Choice, MultiSelect, StudentDialog } from "../ui";
import { useCurriculumKinds } from "./kinds";
import {
  itemDepths,
  PublishedSyllabus,
  SyllabusLink,
  SyllabusState,
  typeLabel,
} from "./syllabusTypes";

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
  const subjectOptions = useMemo(
    () => [{ value: "", label: "Choose a subject" }, ...roots.map((item) => ({ value: item.link?.id || "", label: item.title }))],
    [roots],
  );
  const typeOptions = useMemo(
    () => choices.map((item) => ({ value: item.key, label: item.label })),
    [choices],
  );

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
            <Choice aria-label="Subject" value={subject} options={subjectOptions} onChange={setChosenSubject} />
          </label>
        ) : null}
        <label>Type
          <Choice aria-label="Syllabus item type" value={chosen} options={typeOptions} onChange={setTypeKey} />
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
