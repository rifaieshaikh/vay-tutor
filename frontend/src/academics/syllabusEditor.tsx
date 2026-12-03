import { FormEvent, ReactNode, useMemo, useState } from "react";
import { ApiError, api } from "../api";
import { formatDisplayDate } from "../format";
import { notify } from "../notify";
import { askConfirm, Choice, Icon, Menu, StudentDialog } from "../ui";
import { useCurriculumKinds } from "./kinds";
import { useCourseSyllabus } from "./syllabusCoverage";
import {
  countDescendants,
  itemDepths,
  SyllabusItem,
  SyllabusState,
  SyllabusType,
  Template,
  syllabusChildrenMap,
  typeLabel,
} from "./syllabusTypes";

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
  const [toolsOpen, setToolsOpen] = useState(false);
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);
  const [openRootId, setOpenRootId] = useState<string | null>(null);

  const childrenOf = useMemo(() => syllabusChildrenMap(syllabus?.items || []), [syllabus]);
  const dirty = Boolean(syllabus && syllabus.published?.draft_revision !== syllabus.revision);
  const rootCount = useMemo(() => (childrenOf.get(null) || []).length, [childrenOf]);
  const unlinkedNestable = useMemo(
    () => (syllabus?.items || []).filter((item) => !item.link && item.type_key !== "subject"),
    [syllabus],
  );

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
      const result = await api<{ linked?: number }>(`/api/v1/courses/${courseId}/syllabus/publish`, { method: "POST" });
      if (result.linked) {
        return `Syllabus published. Linked ${result.linked} ${result.linked === 1 ? "item" : "items"} to the curriculum.`;
      }
      return "Syllabus published.";
    }, "Could not publish the syllabus.");
  }

  function linkItem(item: SyllabusItem) {
    void run(async () => {
      await api(`/api/v1/syllabus/items/${item.id}/link`, { method: "POST" });
      return `Linked ${item.title} to the curriculum.`;
    }, "Could not link the item.");
  }

  function linkAllUnlinked() {
    void run(async () => {
      let linked = 0;
      for (const item of unlinkedNestable) {
        try {
          await api(`/api/v1/syllabus/items/${item.id}/link`, { method: "POST" });
          linked += 1;
        } catch {
          // Skip items that cannot sit under a linked subject or curriculum type.
        }
      }
      if (!linked) return "No outline items could be linked.";
      return `Linked ${linked} ${linked === 1 ? "item" : "items"} to the curriculum.`;
    }, "Could not link outline items.");
  }

  async function backfill() {
    const ok = await askConfirm({
      title: "Link exams to syllabus?",
      message: "Import any missing outline items, link every exam without syllabus coverage, and publish?",
      confirmLabel: "Link and publish",
    });
    if (!ok) return;
    void run(async () => {
      const result = await api<{ updated: number; skipped: number; published: number }>(
        `/api/v1/courses/${courseId}/syllabus/backfill-exams`, { method: "POST" },
      );
      return `Linked ${result.updated} ${result.updated === 1 ? "exam" : "exams"}${result.skipped ? `, ${result.skipped} skipped` : ""}. Published ${result.published} items.`;
    }, "Could not link exams to the syllabus.");
  }

  function importMissing() {
    void run(async () => {
      const result = await api<{ added: number }>(`/api/v1/courses/${courseId}/syllabus/import-missing`, { method: "POST" });
      return result.added ? `Imported ${result.added} ${result.added === 1 ? "item" : "items"} from the curriculum.` : "Nothing was missing from the curriculum.";
    }, "Could not import from the curriculum.");
  }

  async function remove(item: SyllabusItem) {
    const ok = await askConfirm({
      title: "Delete item?",
      message: `Delete ${item.title} from the draft syllabus?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    void run(async () => {
      try {
        await api(`/api/v1/syllabus/items/${item.id}`, { method: "DELETE" });
      } catch (reason) {
        if (reason instanceof ApiError && reason.code === "syllabus.has_children") {
          const cascade = await askConfirm({
            title: "Delete nested items?",
            message: `${item.title} has items inside it. Delete them too?`,
            confirmLabel: "Delete all",
            destructive: true,
          });
          if (!cascade) return;
          await api(`/api/v1/syllabus/items/${item.id}?cascade=true`, { method: "DELETE" });
        } else {
          throw reason;
        }
      }
      if (openRootId === item.id) setOpenRootId(null);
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

  const publishDisabled = busy || (!dirty && Boolean(syllabus.published) && unlinkedNestable.length === 0);
  const statusCards = [
    {
      key: "items",
      label: "Outline items",
      count: syllabus.items.length,
      hint: rootCount ? `${rootCount} at the top level` : "Empty draft",
      attention: false,
    },
    {
      key: "draft",
      label: "Draft revision",
      count: syllabus.revision,
      hint: dirty ? "Has unpublished changes" : "Matches published outline",
      attention: dirty,
    },
    {
      key: "published",
      label: "Published",
      count: syllabus.published?.draft_revision ?? 0,
      hint: syllabus.published?.at
        ? formatDisplayDate(syllabus.published.at)
        : "Not published yet",
      attention: !syllabus.published,
    },
  ];
  const roots = childrenOf.get(null) || [];
  const types = syllabus.types;
  const openRoot = openRootId ? roots.find((item) => item.id === openRootId) || null : null;

  function itemMenu(item: SyllabusItem) {
    if (!canEdit) return null;
    return (
      <span className="syllabus-item-menu" onClick={(event) => event.stopPropagation()}>
        <Menu
          open={rowMenuId === item.id}
          onOpenChange={(open) => {
            if (open) {
              const row = document.getElementById(`syllabus-row-${item.id}`);
              row?.scrollIntoView({ block: "nearest" });
            }
            setRowMenuId(open ? item.id : null);
          }}
          label={`Actions for ${item.title}`}
          title="Actions"
          variant="icon"
          icon={<Icon name="edit" />}
          align="end"
        >
          <button type="button" role="menuitem" disabled={busy} onClick={() => { setRowMenuId(null); setEditing({ mode: "add", parentId: item.id }); }}>
            <Icon name="add" />
            Add inside
          </button>
          {item.type_key === "subject" ? null : (
            <button type="button" role="menuitem" disabled={busy} onClick={() => { setRowMenuId(null); setEditing({ mode: "insert", item }); }}>
              <Icon name="add" />
              Insert level
            </button>
          )}
          <button type="button" role="menuitem" disabled={busy} onClick={() => { setRowMenuId(null); setEditing({ mode: "move", item }); }}>
            <Icon name="sort" />
            Sort / move
          </button>
          <button type="button" role="menuitem" disabled={busy} onClick={() => { setRowMenuId(null); setEditing({ mode: "rename", item }); }}>
            <Icon name="edit" />
            Rename
          </button>
          {item.link || item.type_key === "subject" ? null : (
            <button type="button" role="menuitem" disabled={busy} onClick={() => { setRowMenuId(null); linkItem(item); }}>
              <Icon name="view" />
              Link to curriculum
            </button>
          )}
          <button type="button" role="menuitem" disabled={busy} onClick={() => { setRowMenuId(null); void remove(item); }}>
            <Icon name="clear" />
            Delete
          </button>
        </Menu>
      </span>
    );
  }

  function renderBranch(items: SyllabusItem[], depth: number): ReactNode {
    if (!items.length) return null;
    return (
      <ul className={`syllabus-branch depth-${Math.min(depth, 3)}`}>
        {items.map((item, index) => {
          const kids = childrenOf.get(item.id) || [];
          const kind = typeLabel(types, item.type_key);
          const nested = kids.length ? countDescendants(childrenOf, item.id) : 0;
          const isGroup = kids.length > 0;
          const row = (
            <>
              <span className="syllabus-node-order" title={`Sort order ${index + 1}`}>{index + 1}</span>
              <span className="syllabus-node-copy">
                <span className="syllabus-node-type">{kind}</span>
                <span className="syllabus-node-title">{item.title}</span>
                {item.link ? null : <span className="syllabus-tree-flag">Unlinked</span>}
                {nested ? (
                  <span className="meta">{nested} {nested === 1 ? "item" : "items"}</span>
                ) : null}
              </span>
              {itemMenu(item)}
            </>
          );
          if (!kids.length) {
            return (
              <li key={item.id} className="syllabus-node is-leaf">
                <div className="syllabus-node-row" id={`syllabus-row-${item.id}`}>{row}</div>
              </li>
            );
          }
          return (
            <li key={item.id} className={`syllabus-node has-kids${isGroup ? " is-group" : ""}`}>
              <details className="syllabus-fold">
                <summary className="syllabus-node-row" id={`syllabus-row-${item.id}`}>{row}</summary>
                {renderBranch(kids, depth + 1)}
              </details>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <>
      <ul className="overview-metric-grid syllabus-summary-cards" aria-label="Curriculum status">
        {statusCards.map((card) => (
          <li key={card.key}>
            <div className={`overview-metric-card${card.attention ? " is-attention" : ""}`}>
              <span className="overview-metric-label">{card.label}</span>
              <strong className="overview-metric-count">{card.count}</strong>
              <span className="overview-metric-hint">{card.hint}</span>
            </div>
          </li>
        ))}
      </ul>
      {canEdit ? (
        <div className="title-row syllabus-toolbar">
          <p className="meta">
            {dirty || !syllabus.published
              ? "Exams and online assessments use the published outline. Publish when this draft is ready."
              : "Subjects mirror the course. Levels control nesting. Publish copies this draft for teaching."}
          </p>
          <div className="row-actions">
            <button type="button" disabled={busy} onClick={() => setEditing({ mode: "add", parentId: "" })}>Add item</button>
            <button type="button" disabled={publishDisabled} onClick={publish}>Publish</button>
            <Menu open={toolsOpen} onOpenChange={setToolsOpen} label="More" variant="actions" align="end" actions>
              <button type="button" role="menuitem" disabled={busy} onClick={() => { setToolsOpen(false); setEditing({ mode: "levels" }); }}>
                <Icon name="edit" />
                <span className="register-bar-action-copy">
                  <strong>Levels</strong>
                  <span>Which item types can nest</span>
                </span>
              </button>
              {unlinkedNestable.length ? (
                <button type="button" role="menuitem" disabled={busy} onClick={() => { setToolsOpen(false); linkAllUnlinked(); }}>
                  <Icon name="view" />
                  <span className="register-bar-action-copy">
                    <strong>Link unlinked items</strong>
                    <span>{unlinkedNestable.length} outline-only {unlinkedNestable.length === 1 ? "row" : "rows"}</span>
                  </span>
                </button>
              ) : null}
              <button type="button" role="menuitem" disabled={busy} onClick={() => { setToolsOpen(false); importMissing(); }}>
                <Icon name="import" />
                <span className="register-bar-action-copy">
                  <strong>Import missing items</strong>
                  <span>Pull from course subjects</span>
                </span>
              </button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => { setToolsOpen(false); void openTemplates(); }}>
                <Icon name="add" />
                <span className="register-bar-action-copy">
                  <strong>Apply template</strong>
                  <span>Start from a saved outline</span>
                </span>
              </button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => { setToolsOpen(false); void backfill(); }}>
                <Icon name="view" />
                <span className="register-bar-action-copy">
                  <strong>Link exams to syllabus</strong>
                  <span>Repair coverage and publish</span>
                </span>
              </button>
            </Menu>
          </div>
        </div>
      ) : (
        <p className="meta">Published outline is what batches and assessments use.</p>
      )}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {roots.length === 0 ? (
        <p>No syllabus items yet. {canEdit ? "Add an item, import missing items, or apply a template." : ""}</p>
      ) : (
        <ul className="syllabus-subject-list" aria-label="Subjects">
          {roots.map((root, index) => {
            const nested = countDescendants(childrenOf, root.id);
            return (
              <li key={root.id}>
                <button
                  type="button"
                  className="syllabus-subject-card"
                  onClick={() => setOpenRootId(root.id)}
                >
                  <span className="syllabus-node-order" title={`Subject sort order ${index + 1}`}>{index + 1}</span>
                  <span className="syllabus-subject-card-copy">
                    <span className="syllabus-node-type">{typeLabel(types, root.type_key)}</span>
                    <strong className="syllabus-subject-card-title">{root.title}</strong>
                    <span className="meta">
                      {nested ? `${nested} ${nested === 1 ? "item" : "items"}` : "Empty"}
                    </span>
                    {root.link ? null : <span className="syllabus-tree-flag">Unlinked</span>}
                  </span>
                  <span className="syllabus-subject-card-open">Open</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {openRoot ? (
        <StudentDialog
          title={openRoot.title}
          onClose={() => { setOpenRootId(null); setRowMenuId(null); }}
        >
          <div className="syllabus-subject-dialog">
            <div className="title-row syllabus-subject-dialog-head">
              <p className="meta">
                Sort order {roots.findIndex((item) => item.id === openRoot.id) + 1}
                {" · "}
                {typeLabel(types, openRoot.type_key)}
                {openRoot.link ? "" : " · Unlinked"}
              </p>
              {canEdit ? itemMenu(openRoot) : null}
            </div>
            {(childrenOf.get(openRoot.id) || []).length === 0 ? (
              <p className="meta">Nothing nested under this subject yet.{canEdit ? " Use Actions → Add inside." : ""}</p>
            ) : (
              <div className="syllabus-outline is-dialog">{renderBranch(childrenOf.get(openRoot.id) || [], 1)}</div>
            )}
          </div>
        </StudentDialog>
      ) : null}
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
  const parentOptions = useMemo(() => {
    const rows = [{ value: "", label: "Top level" }];
    for (const item of syllabus.items) {
      rows.push({ value: item.id, label: `${"· ".repeat(depths.get(item.id) || 0)}${item.title}` });
    }
    return rows;
  }, [syllabus.items, depths]);
  const typeOptions = useMemo(() => {
    if (choices.length === 0) return [{ value: "", label: "Nothing can go here" }];
    return choices.map((item) => ({ value: item.key, label: item.label }));
  }, [choices]);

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
          <Choice aria-label="Parent item" value={parent} options={parentOptions} onChange={setParent} />
        </label>
        <label>Type
          <Choice aria-label="Item type" value={chosen} options={typeOptions} onChange={setTypeKey} />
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
  const [position, setPosition] = useState(String(item.position));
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
  const siblingCount = useMemo(() => {
    return syllabus.items.filter((row) => (row.parent_id || "") === parentId && row.id !== item.id).length;
  }, [syllabus.items, parentId, item.id]);
  const maxPosition = siblingCount;
  const dirty = parentId !== current || Number(position) !== item.position;

  async function save(event: FormEvent) {
    event.preventDefault();
    const nextPosition = Math.max(0, Math.min(Number(position) || 0, maxPosition));
    if (!dirty) {
      onClose();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/syllabus/items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ parent_id: parentId || null, position: nextPosition }),
      });
      const parentTitle = parentId
        ? syllabus.items.find((row) => row.id === parentId)?.title || "new parent"
        : "top level";
      await onSaved(`Updated ${item.title} · order ${nextPosition + 1} under ${parentTitle}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not move the item.");
      setSaving(false);
    }
  }

  const parentOptions = useMemo(() => {
    const rows = allowTop ? [{ value: "", label: "Top level" }] : [];
    for (const row of parents) {
      rows.push({ value: row.id, label: `${"· ".repeat(depths.get(row.id) || 0)}${row.title}` });
    }
    return rows;
  }, [allowTop, parents, depths]);
  const orderOptions = useMemo(
    () => Array.from({ length: maxPosition + 1 }, (_, index) => ({ value: String(index), label: String(index + 1) })),
    [maxPosition],
  );

  return (
    <StudentDialog title={`Sort / move ${item.title}`} onClose={onClose} dirty={dirty}>
      <form className="form-grid" onSubmit={save}>
        <label className="span-2">Parent
          <Choice
            aria-label="New parent"
            value={parentId}
            options={parentOptions}
            onChange={(next) => {
              setParentId(next);
              setPosition("0");
            }}
          />
        </label>
        <label>Sort order
          <Choice
            aria-label="Sort order"
            compact
            value={String(Math.min(Number(position) || 0, maxPosition))}
            options={orderOptions}
            onChange={setPosition}
          />
        </label>
        <p className="meta">Order is within the chosen parent. 1 is first.</p>
        {!allowTop && parents.length === 0 ? (
          <p className="meta span-2">No valid parents for this type.</p>
        ) : null}
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !dirty || (!allowTop && !parentId)}>Save</button>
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
  const typeOptions = useMemo(() => {
    if (choices.length === 0) return [{ value: "", label: "No type available" }];
    return choices.map((row) => ({ value: row.key, label: row.label }));
  }, [choices]);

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
          {parent ? ` (under ${parent.title})` : ""}. Publish afterward so exams and the exam register see the new outline.
        </p>
        <label>Type
          <Choice aria-label="Inserted type" value={chosen} options={typeOptions} onChange={setTypeKey} />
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
    const ok = await askConfirm({
      title: "Remove level?",
      message: `Remove ${type.label} from this course syllabus?`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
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
  const templateOptions = useMemo(
    () => templates.map((item) => ({ value: item.id, label: item.name })),
    [templates],
  );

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
            <Choice aria-label="Template" value={templateId} options={templateOptions} onChange={setTemplateId} />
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
