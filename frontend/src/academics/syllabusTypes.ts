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
export type Template = { id: string; name: string; description: string };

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

/** Children grouped by parent_id (null = roots), sorted by position at each level. */
export function syllabusChildrenMap(items: SyllabusItem[]) {
  const map = new Map<string | null, SyllabusItem[]>();
  for (const item of items) {
    const key = item.parent_id || null;
    const list = map.get(key) || [];
    list.push(item);
    map.set(key, list);
  }
  for (const list of map.values()) {
    list.sort((left, right) => (left.position - right.position) || left.title.localeCompare(right.title));
  }
  return map;
}

export function countDescendants(children: Map<string | null, SyllabusItem[]>, id: string): number {
  const kids = children.get(id) || [];
  let total = kids.length;
  for (const kid of kids) total += countDescendants(children, kid.id);
  return total;
}
