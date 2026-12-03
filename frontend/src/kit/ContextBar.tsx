import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { applyScopeChange, Option, scopeOptions } from "../filters";
import { Button } from "./Button";
import { ErrorState } from "./feedback";

const SCOPE_KEYS = ["branch_id", "course_id", "batch_id"] as const;

export function ContextBar() {
  const [params, setParams] = useSearchParams();
  const [options, setOptions] = useState<Record<string, Option[]>>({});
  const [optionsError, setOptionsError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const branchId = params.get("branch_id") || "";
  const courseId = params.get("course_id") || "";
  const batchId = params.get("batch_id") || "";
  const period = params.get("period") || "";

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      ["branch", "course", "batch"].map(async (dimension) => {
        const page = await api<{ items: Option[] }>(`/api/v1/context/options?dimension=${dimension}`);
        return [dimension, page.items] as const;
      }),
    )
      .then((pairs) => {
        if (!cancelled) {
          setOptions(Object.fromEntries(pairs));
          setOptionsError("");
        }
      })
      .catch((reason: Error) => {
        if (!cancelled) setOptionsError(reason.message || "The filter choices could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function write(next: Record<string, string>) {
    const paramsNext = new URLSearchParams(params);
    for (const key of SCOPE_KEYS) {
      if (next[key]) paramsNext.set(key, next[key]);
      else paramsNext.delete(key);
    }
    paramsNext.delete("page");
    setParams(paramsNext, { replace: true });
  }

  function change(key: string, value: string) {
    const current = { branch_id: branchId, course_id: courseId, batch_id: batchId, period };
    write(applyScopeChange(current, options, key, value).filters);
  }

  function clear() {
    write({ branch_id: "", course_id: "", batch_id: "" });
  }

  const scoped = scopeOptions({ branch_id: branchId, course_id: courseId, period }, options);
  const branchLabel = options.branch?.find((item) => item.id === branchId)?.label;
  const courseLabel = options.course?.find((item) => item.id === courseId)?.label;
  const batchLabel = options.batch?.find((item) => item.id === batchId)?.label;
  const parts = [branchLabel, courseLabel, batchLabel].filter(Boolean) as string[];
  const summary = parts.length ? parts.join(" · ") : "All authorized places";
  const active = parts.length > 0;

  return (
    <div className={`scope-control${open ? " is-open" : ""}${active ? " is-active" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="scope-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="scope-kicker">Working in</span>
        <span className="scope-summary">{summary}</span>
        <span className="scope-caret" aria-hidden="true" />
      </button>
      {open ? (
        <div className="scope-panel" id={panelId} role="dialog" aria-label="Choose where you are working">
          <div className="scope-panel-head">
            <strong>Place</strong>
            <p className="meta">Branch, course, and batch stay with you as you move between pages.</p>
          </div>
          {optionsError ? <ErrorState message={optionsError} onRetry={() => setAttempt((value) => value + 1)} /> : null}
          <label>
            Branch
            <select aria-label="Branch" value={branchId} onChange={(event) => change("branch_id", event.target.value)}>
              <option value="">All authorized</option>
              {(options.branch || []).map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          <label>
            Course
            <select aria-label="Course" value={courseId} onChange={(event) => change("course_id", event.target.value)}>
              <option value="">All authorized</option>
              {scoped.courses.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          <label>
            Batch
            <select aria-label="Batch" value={batchId} onChange={(event) => change("batch_id", event.target.value)}>
              <option value="">All authorized</option>
              {scoped.batches.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          <div className="scope-panel-actions">
            {active ? (
              <Button variant="text" type="button" onClick={clear}>Clear place</Button>
            ) : <span />}
            <Button variant="secondary" type="button" onClick={() => setOpen(false)}>Done</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
