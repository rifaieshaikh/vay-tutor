import { FormEvent, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { CONTEXT_FIELDS, Option, clearDescendants, clearIncompatible, optionFits } from "../filters";
import { StudentDialog } from "../ui";
import { FilterActions, ListToolbar, Pager } from "../academics/lists";
import { ExamMetadataCreateForm } from "./examMetadata";
import { RegisterPage } from "../layouts/PageShells";
import { DIALOG_KEYS, LABELS, Marksheet, SORT_OPTIONS, STATUS_OPTIONS, dateRangeError, formatDate, readFilters, sheetStatusLabel } from "./marksheetHelpers";

export function MarksheetsPage({ canAdd = false }: { canAdd?: boolean }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [panel, setPanel] = useState<"choose" | "add" | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filters = readFilters(params);
  const [items, setItems] = useState<Marksheet[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [options, setOptions] = useState<Record<string, Option[]>>({});
  const [error, setError] = useState("");
  const [optionsError, setOptionsError] = useState("");
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [draftQuery, setDraftQuery] = useState(filters.q);
  const [filterDraft, setFilterDraft] = useState<Record<string, string>>({});
  const [dateError, setDateError] = useState("");
  const [loading, setLoading] = useState(true);

  function write(next: Record<string, string>) {
    const query = new URLSearchParams();
    Object.entries(next).forEach(([key, value]) => {
      if (!value || (key === "page" && value === "1")) return;
      query.set(key, value);
    });
    setParams(query);
  }

  async function load(next = filters) {
    const query = new URLSearchParams();
    Object.entries(next).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    if (!query.get("page")) query.set("page", "1");
    setLoading(true);
    try {
      const page = await api<{ items: Marksheet[]; total: number; pages: number }>(`/api/v1/marksheets?${query.toString()}`);
      setItems(page.items);
      setTotal(page.total);
      setPages(page.pages);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load().catch((reasonText: Error) => setError(reasonText.message));
  }, [params]);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      ["branch", "course", "batch", "subject", "paper", "exam_type"].map(async (dimension) => {
        const page = await api<{ items: Option[] }>(`/api/v1/context/options?dimension=${dimension}`);
        return [dimension, page.items] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      setOptions(Object.fromEntries(pairs));
      setOptionsError("");
    }).catch((reason: Error) => {
      if (!cancelled) setOptionsError(reason.message || "The filter choices could not be loaded.");
    });
    return () => {
      cancelled = true;
    };
  }, [optionsAttempt]);

  useEffect(() => {
    const next = new URLSearchParams(params);
    let changed = false;
    if (options.branch) {
      const scope = () => ({
        branch_id: next.get("branch_id") || "",
        course_id: next.get("course_id") || "",
        subject_id: next.get("subject_id") || "",
      });
      if (next.get("branch_id") && !(options.branch || []).some((item) => item.id === next.get("branch_id"))) {
        next.delete("branch_id");
        next.delete("course_id");
        next.delete("batch_id");
        changed = true;
      }
      if (next.get("course_id") && !(options.course || []).some((item) => item.id === next.get("course_id") && optionFits(item, scope()))) {
        next.delete("course_id");
        next.delete("batch_id");
        changed = true;
      }
      const batch = (options.batch || []).find((item) => item.id === next.get("batch_id"));
      if (next.get("batch_id") && (!batch || !optionFits(batch, scope()))) {
        next.delete("batch_id");
        changed = true;
      }
      const subject = (options.subject || []).find((item) => item.id === next.get("subject_id"));
      if (options.subject && next.get("subject_id") && (!subject || !optionFits(subject, scope()))) {
        next.delete("subject_id");
        changed = true;
      }
      if (next.has("paper_id")) {
        next.delete("paper_id");
        changed = true;
      }
    }
    if (changed) setParams(next, { replace: true });
  }, [options, params, setParams]);

  useEffect(() => {
    if (loading) return;
    const saved = sessionStorage.getItem("vay-marksheets-scroll");
    if (!saved) return;
    sessionStorage.removeItem("vay-marksheets-scroll");
    window.scrollTo(0, Number(saved));
  }, [loading, items.length]);

  useEffect(() => {
    setDraftQuery(filters.q);
  }, [filters.q]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      if (draftQuery.trim() === filters.q) return;
      choose("q", draftQuery.trim());
    }, 300);
    return () => window.clearTimeout(handle);
  }, [draftQuery]);

  function openFilters() {
    setFilterDraft(Object.fromEntries(DIALOG_KEYS.map((key) => [key, filters[key] || ""])));
    setDateError("");
    setFiltersOpen(true);
  }

  function editDraft(key: string, value: string) {
    setDateError("");
    setFilterDraft((current) => {
      const merged = { ...current, [key]: value };
      if (key === "branch_id") {
        merged.course_id = "";
        merged.batch_id = "";
      }
      if (key === "course_id") merged.batch_id = "";
      let next = clearIncompatible(merged, options, key).filters;
      if (!value && key === "subject_id") next = clearDescendants(next, key).filters;
      return Object.fromEntries(DIALOG_KEYS.map((field) => [field, next[field] || ""]));
    });
  }

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    const problem = dateRangeError(filterDraft.exam_date_from || "", filterDraft.exam_date_to || "");
    if (problem) {
      setDateError(problem);
      return;
    }
    const next: Record<string, string> = { ...filters, page: "1" };
    for (const key of DIALOG_KEYS) next[key] = filterDraft[key] || "";
    write(next);
    setFiltersOpen(false);
  }

  function choose(key: string, value: string) {
    const merged = { ...filters, [key]: value, page: "1" };
    if (key === "branch_id") {
      merged.course_id = "";
      merged.batch_id = "";
    }
    if (key === "course_id") merged.batch_id = "";
    let next = clearIncompatible(merged, options, key).filters;
    if (!value && key === "subject_id") next = clearDescendants(next, key).filters;
    write(next);
  }

  function optionLabel(dimension: string, id?: string | null) {
    if (!id) return "";
    return options[dimension]?.find((option) => option.id === id)?.label || "";
  }

  function labelFor(key: string, value: string) {
    if (key === "status") return STATUS_OPTIONS.find((option) => option.id === value)?.label || value;
    if (key === "exam_type") return optionLabel("exam_type", value) || value;
    const dimension = CONTEXT_FIELDS.find(([field]) => field === key)?.[2];
    return (dimension && optionLabel(dimension, value)) || value;
  }

  function placeFor(sheet: Marksheet) {
    return [optionLabel("branch", sheet.branch_id), optionLabel("course", sheet.course_id)].filter(Boolean).join(" · ");
  }

  function metaFor(sheet: Marksheet) {
    const batches = (sheet.batch_ids || []).map((id) => optionLabel("batch", id)).filter(Boolean);
    return [optionLabel("subject", sheet.subject_id), batches.join(", ")].filter(Boolean).join(" · ");
  }

  const chipKeys = ["q", ...DIALOG_KEYS].filter((key) => filters[key]);
  function clearFilters() {
    setDraftQuery("");
    write({ sort: filters.sort });
  }
  const page = Number(filters.page) || 1;
  const rangeFrom = total === 0 ? 0 : (page - 1) * 8 + 1;
  const rangeTo = Math.min(total, (page - 1) * 8 + items.length);
  const kept = new URLSearchParams(params);
  kept.delete("open");
  const listQuery = kept.toString();
  if (params.get("open")) {
    return <Navigate to={`/marksheets/${params.get("open")}${listQuery ? `?${listQuery}` : ""}`} replace />;
  }

  return (
    <RegisterPage
      eyebrow="After import"
      title="Marksheets"
      actions={canAdd ? (
        <button type="button" onClick={() => { setError(""); setPanel("choose"); }}>Add marksheet</button>
      ) : null}
    >
      <p className="page-lead">A draft stays off progress cards until it is published.</p>
      {optionsError ? <p className="error" role="alert">{optionsError} <button type="button" className="quiet" onClick={() => setOptionsAttempt((value) => value + 1)}>Try again</button></p> : null}
      <ListToolbar
        searchLabel="Search marksheets"
        placeholder="Assessment or student"
        query={draftQuery}
        onQuery={setDraftQuery}
        onSearch={() => choose("q", draftQuery.trim())}
        sort={filters.sort || "title"}
        sortOptions={SORT_OPTIONS}
        onSort={(value) => choose("sort", value === "title" ? "" : value)}
        onOpenFilters={openFilters}
        summary={loading ? "Loading marksheets…" : error ? "Marksheets could not be loaded." : total === 0 ? "0 marksheets" : `${rangeFrom}–${rangeTo} of ${total}`}
        chips={chipKeys.map((key) => ({ key, label: key === "q" ? `Search: ${filters[key]}` : `${LABELS[key]}: ${labelFor(key, filters[key])}` }))}
        onRemove={(key) => {
          if (key === "q") setDraftQuery("");
          choose(key, "");
        }}
        onClear={clearFilters}
        filtered={chipKeys.length > 0}
      />
      {filtersOpen ? (
        <StudentDialog title="Filters" onClose={() => setFiltersOpen(false)}>
          <form className="form-grid" onSubmit={applyFilters}>
            <label>Branch
              <select aria-label="Branch" value={filterDraft.branch_id || ""} onChange={(event) => editDraft("branch_id", event.target.value)}>
                <option value="">Any branch</option>
                {(options.branch || []).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>Course
              <select aria-label="Course" value={filterDraft.course_id || ""} onChange={(event) => editDraft("course_id", event.target.value)}>
                <option value="">Any course</option>
                {(options.course || []).filter((option) => optionFits(option, filterDraft)).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>Batch
              <select aria-label="Batch" value={filterDraft.batch_id || ""} onChange={(event) => editDraft("batch_id", event.target.value)}>
                <option value="">Any batch</option>
                {(options.batch || []).filter((option) => optionFits(option, filterDraft)).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>Status
              <select aria-label="Status" value={filterDraft.status || ""} onChange={(event) => editDraft("status", event.target.value)}>
                <option value="">Any status</option>
                {STATUS_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>Subject
              <select aria-label="Subject" value={filterDraft.subject_id || ""} onChange={(event) => editDraft("subject_id", event.target.value)}>
                <option value="">Any subject</option>
                {(options.subject || []).filter((option) => optionFits(option, filterDraft)).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>Exam type
              <select aria-label="Exam type" value={filterDraft.exam_type || ""} onChange={(event) => editDraft("exam_type", event.target.value)}>
                <option value="">Any exam type</option>
                {(options.exam_type || []).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>Exam from
              <input aria-label="Exam from" type="date" value={filterDraft.exam_date_from || ""} onChange={(event) => editDraft("exam_date_from", event.target.value)} />
            </label>
            <label>Exam to
              <input aria-label="Exam to" type="date" value={filterDraft.exam_date_to || ""} onChange={(event) => editDraft("exam_date_to", event.target.value)} />
            </label>
            {dateError ? <p className="error span-2" role="alert">{dateError}</p> : null}
            <FilterActions onReset={() => { setFilterDraft({}); setDateError(""); }} onClose={() => setFiltersOpen(false)} />
          </form>
        </StudentDialog>
      ) : null}
      {panel === "choose" ? (
        <StudentDialog title="Add a marksheet" onClose={() => setPanel(null)}>
          <div className="choice-list">
            <button type="button" className="choice" onClick={() => setPanel("add")}>
              <strong>Enter here</strong>
              <span>Create a draft with the batch roster, then enter marks.</span>
            </button>
            <button type="button" className="choice" onClick={() => navigate("/ecr")}>
              <strong>Upload from exam register</strong>
              <span>Record the exam on the batch register, then upload its marklist.</span>
            </button>
          </div>
        </StudentDialog>
      ) : null}
      {panel === "add" ? (
        <StudentDialog title="New draft marksheet" onClose={() => setPanel(null)}>
          <ExamMetadataCreateForm
            onClose={() => setPanel("choose")}
            onCreated={(marksheetId) => navigate(`/marksheets/${marksheetId}`)}
          />
        </StudentDialog>
      ) : null}
      {error && panel !== "add" ? <p className="error" role="alert">{error}</p> : null}
      {!loading && items.length === 0 ? <p>{chipKeys.length ? "No marksheets match these filters. Clear them to see the full list." : "No marksheets yet."}</p> : null}
      {items.length > 0 ? (
        <div className="table-wrap">
          <table className="people-table">
            <caption className="sr-only">Marksheets for the current filters</caption>
            <thead>
              <tr>
                <th>Marksheet</th>
                <th>Place</th>
                <th>Status</th>
                <th>Exam date</th>
              </tr>
            </thead>
            <tbody>
              {items.map((sheet) => {
                const place = placeFor(sheet);
                const meta = metaFor(sheet);
                const dateLabel = formatDate(sheet.exam_date);
                return (
                  <tr key={sheet.id}>
                    <td>
                      <div className="person-cell">
                        <Link
                          to={`/marksheets/${sheet.id}${listQuery ? `?${listQuery}` : ""}`}
                          onClick={() => sessionStorage.setItem("vay-marksheets-scroll", String(window.scrollY))}
                        >
                          {sheet.title}
                        </Link>
                        {meta ? <span className="meta">{meta}</span> : null}
                      </div>
                    </td>
                    <td>{place || "—"}</td>
                    <td><span className={`status-pill is-${sheet.status || "draft"}`}>{sheetStatusLabel(sheet)}</span></td>
                    <td className="nowrap">{dateLabel}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <Pager from={rangeFrom} to={rangeTo} total={total} page={page} pages={pages} onPage={(nextPage) => write({ ...filters, page: nextPage <= 1 ? "" : String(nextPage) })} />
    </RegisterPage>
  );
}
