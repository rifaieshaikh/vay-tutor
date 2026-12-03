import { useEffect, useState } from "react";
import { api } from "../api";

export type CurriculumKind = {
  key: string;
  label: string;
  storage: "paper" | "unit";
  locked: boolean;
  archived: boolean;
};

const FALLBACK: CurriculumKind[] = [
  { key: "paper", label: "Paper", storage: "paper", locked: true, archived: false },
  { key: "part", label: "Part", storage: "unit", locked: false, archived: false },
  { key: "chapter", label: "Chapter", storage: "unit", locked: false, archived: false },
  { key: "module", label: "Module", storage: "unit", locked: false, archived: false },
];

export function useCurriculumKinds() {
  const [kinds, setKinds] = useState<CurriculumKind[]>(FALLBACK);
  useEffect(() => {
    let cancelled = false;
    api<{ items: CurriculumKind[] }>("/api/v1/curriculum-kinds")
      .then((body) => {
        if (!cancelled && body.items.length) setKinds(body.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return kinds;
}

export function kindLabel(kinds: CurriculumKind[], key: string) {
  return kinds.find((item) => item.key === key)?.label || key.slice(0, 1).toUpperCase() + key.slice(1);
}

export type ExamType = { key: string; label: string; archived: boolean; weight?: number; part_heading?: string };

/** Institute-wide labels aggregated from course assessment types (reports / progress cards). */
export function useExamTypes() {
  const [types, setTypes] = useState<ExamType[]>([]);
  useEffect(() => {
    let cancelled = false;
    api<{ items: ExamType[] }>("/api/v1/exam-types")
      .then((body) => {
        if (!cancelled) setTypes(body.items || []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return types;
}

/** Exam types defined on a course — source of truth for pickers and create flows. */
export function useCourseExamTypes(courseId: string) {
  const [types, setTypes] = useState<ExamType[]>([]);
  const [reloadToken, setReloadToken] = useState(0);
  useEffect(() => {
    if (!courseId) {
      setTypes([]);
      return;
    }
    let cancelled = false;
    api<{ items: { type_key: string; label: string; archived?: boolean; weight?: number; part_heading?: string }[] }>(
      `/api/v1/courses/${courseId}/assessment-types`,
    )
      .then((body) => {
        if (cancelled) return;
        setTypes(
          (body.items || []).map((item) => ({
            key: item.type_key,
            label: item.label,
            archived: Boolean(item.archived),
            weight: item.weight,
            part_heading: item.part_heading,
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setTypes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [courseId, reloadToken]);
  return {
    types,
    reload: () => setReloadToken((value) => value + 1),
  };
}

export async function addCourseExamType(courseId: string, label: string) {
  const created = await api<{ type_key: string; label: string; weight?: number; part_heading?: string }>(
    `/api/v1/courses/${courseId}/assessment-types`,
    { method: "POST", body: JSON.stringify({ label }) },
  );
  return {
    key: created.type_key,
    label: created.label,
    archived: false,
    weight: created.weight,
    part_heading: created.part_heading,
  } satisfies ExamType;
}
