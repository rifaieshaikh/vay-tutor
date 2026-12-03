import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { formatDisplayDate } from "../format";
import { RegisterPage } from "../layouts/PageShells";
import { Button, Text } from "../ui";

type Figure = { key: string; label: string; count: number; href: string; scope?: string };
type Queue = Figure & { oldest?: string };
type Activity = { id: string; action: string; record: string; context: string; at: string; href: string };
type Action = { key: string; label: string; href: string };
type Dashboard = {
  institute: { name: string; timezone: string; today: string };
  applied: Record<string, string>;
  rejected: string[];
  message: string;
  metrics: Figure[];
  queues: Queue[];
  activity: Activity[];
  activity_scope: string;
  actions: Action[];
};

const SETUP_STEPS = [
  { key: "branches", label: "Add a branch", href: "/institute", hint: "Where teaching happens" },
  { key: "courses", label: "Add a course", href: "/courses", hint: "What you teach" },
  { key: "batches", label: "Open a batch", href: "/batches", hint: "Who is enrolled now" },
] as const;

const METRIC_TITLES: Record<string, string> = {
  students: "Enrolled",
  batches: "Active batches",
  enquiries: "Open enquiries",
  admissions: "Open admissions",
  follow_ups: "Follow-ups due",
  marksheets: "Marksheets",
  imports: "Failed imports",
};

const METRIC_HINTS: Record<string, string> = {
  students: "Current enrollments",
  batches: "Still open",
  enquiries: "Not converted or closed",
  admissions: "Awaiting a batch",
  follow_ups: "Past next date",
  marksheets: "Submitted, not reviewed",
  imports: "Need another attempt",
};

const ATTENTION_KEYS = new Set(["follow_ups", "admissions", "marksheets", "imports"]);

export function OverviewPage() {
  const [params, setParams] = useSearchParams();
  const [board, setBoard] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const requestId = useRef(0);
  const loadedView = useRef("");
  const branchId = params.get("branch_id") || "";
  const courseId = params.get("course_id") || "";
  const batchId = params.get("batch_id") || "";
  const period = params.get("period") || "";
  const key = `${branchId}|${courseId}|${batchId}|${period}|${attempt}`;
  const chipsActive = Boolean(branchId || courseId || batchId || period);

  useEffect(() => {
    const search = new URLSearchParams();
    if (branchId) search.set("branch_id", branchId);
    if (courseId) search.set("course_id", courseId);
    if (batchId) search.set("batch_id", batchId);
    if (period) search.set("period", period);
    const view = `${branchId}|${courseId}|${batchId}|${period}`;
    const current = ++requestId.current;
    setLoading(true);
    api<Dashboard>(`/api/v1/dashboard?${search.toString()}`)
      .then((result) => {
        if (current !== requestId.current) return;
        loadedView.current = view;
        setBoard(result);
        setError("");
        setStale(false);
      })
      .catch((reason: Error) => {
        if (current !== requestId.current) return;
        setError(reason.message);
        if (loadedView.current === view) setStale(true);
        else {
          setBoard(null);
          setStale(false);
        }
      })
      .finally(() => {
        if (current !== requestId.current) return;
        setLoading(false);
      });
  }, [key, branchId, courseId, batchId, period]);

  function clearContext() {
    const next = new URLSearchParams(params);
    for (const name of ["branch_id", "course_id", "batch_id", "period"] as const) next.delete(name);
    setParams(next);
  }

  const rejected = board?.rejected || [];
  const ready = !loading && rejected.length === 0 && board?.metrics && board.queues ? board : null;
  const waiting = (ready?.queues || []).reduce((sum, item) => sum + item.count, 0);
  const figuresAreZero = Boolean(ready && ready.metrics.length > 0 && ready.metrics.every((item) => item.count === 0));
  const queuesAreClear = Boolean(ready && ready.queues.length > 0 && waiting === 0);
  const noAccess = Boolean(ready && ready.metrics.length === 0 && ready.queues.length === 0);
  const emptyInstitute = Boolean(ready && !chipsActive && figuresAreZero && queuesAreClear && ready.activity.length === 0);
  const noMatch = Boolean(ready && chipsActive && figuresAreZero && waiting === 0 && ready.activity.length === 0);
  const today = board?.institute?.today || "";
  const quickActions = board?.actions || [];
  const glanceCards = [...(ready?.metrics || []), ...(ready?.queues || [])];
  const attentionCount = glanceCards
    .filter((item) => ATTENTION_KEYS.has(item.key) && item.count > 0)
    .reduce((sum, item) => sum + item.count, 0);

  return (
    <RegisterPage
      className={emptyInstitute ? "overview overview-empty" : "overview"}
      busy={loading && !board}
      title="Dashboard"
    >
      {today ? <Text role="meta" className="overview-today">{formatDisplayDate(today)}</Text> : null}
      {stale && error ? <p className="error" role="alert">{error} The figures below may be out of date.</p> : null}
      {!stale && error ? <p className="error" role="alert">{error}</p> : null}
      {error ? <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>Try again</Button> : null}
      {rejected.length > 0 ? (
        <p className="error" role="alert">
          {board?.message}{" "}
          <Button variant="text" onClick={clearContext}>Clear filters</Button>
        </p>
      ) : null}
      {loading ? <OverviewSkeleton /> : null}
      {noAccess ? <p>Nothing on this dashboard is available to you.</p> : null}
      {noMatch ? (
        <section className="overview-section overview-start" aria-labelledby="no-match">
          <h2 id="no-match">Nothing in this scope</h2>
          <p>No records match the branch, course, or batch chosen under Working in.</p>
          <Button variant="secondary" onClick={clearContext}>Clear place</Button>
        </section>
      ) : null}

      {emptyInstitute ? (
        <section className="overview-start" aria-labelledby="getting-started">
          <p className="overview-start-kicker">First setup</p>
          <h2 id="getting-started">Build the academic structure</h2>
          <p className="overview-start-lead">
            Add a branch, a course, and a batch. After that, enquiries, admissions, and marks have somewhere to land.
          </p>
          <ol className="overview-setup">
            {SETUP_STEPS.map((step, index) => (
              <li key={step.key}>
                <span className="overview-setup-index" aria-hidden="true">{index + 1}</span>
                <div className="overview-setup-copy">
                  <Link to={step.href}>{step.label}</Link>
                  <span className="meta">{step.hint}</span>
                </div>
              </li>
            ))}
          </ol>
          {quickActions.length > 0 ? (
            <div className="overview-start-aside">
              <p className="meta">Or jump into a day-one task</p>
              <div className="overview-shortcuts">
                {quickActions.map((item) => (
                  <Button key={item.key} variant="quiet" to={item.href}>{item.label}</Button>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {ready && !emptyInstitute && !noAccess && !noMatch ? (
        <div className="overview-board">
          {glanceCards.length > 0 ? (
            <section className="overview-section" aria-labelledby="at-a-glance">
              <div className="overview-section-head">
                <h2 id="at-a-glance">At a glance</h2>
                {chipsActive ? <p className="meta">Scoped to Working in</p> : attentionCount > 0 ? <p className="meta">{attentionCount} need attention</p> : <p className="meta">Queues are clear</p>}
              </div>
              <ul className="overview-metric-grid">
                {glanceCards.map((item) => {
                  const oldest = typeof (item as Queue).oldest === "string" ? (item as Queue).oldest : "";
                  const hint = oldest
                    ? `Oldest ${formatDisplayDate(oldest)}`
                    : item.scope || METRIC_HINTS[item.key] || "Open the matching list";
                  return (
                    <li key={item.key}>
                      <Link
                        className={`overview-metric-card${ATTENTION_KEYS.has(item.key) && item.count > 0 ? " is-attention" : ""}`}
                        to={item.href}
                      >
                        <span className="overview-metric-label">{METRIC_TITLES[item.key] || item.label}</span>
                        <strong className="overview-metric-count">{item.count}</strong>
                        <span className="overview-metric-hint">{hint}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          <div className="overview-columns">
            <section className="overview-panel" aria-labelledby="recent-activity">
              <div className="overview-section-head">
                <h2 id="recent-activity">Recent activity</h2>
                {ready.activity_scope ? <p className="meta">{ready.activity_scope}</p> : null}
              </div>
              {ready.activity.length === 0 ? (
                <p className="meta">No recent activity.</p>
              ) : (
                <ul className="overview-activity">
                  {ready.activity.map((item) => (
                    <li key={item.id}>
                      <time dateTime={item.at}>{item.at}</time>
                      <div className="overview-activity-main">
                        <span className="overview-activity-action">{item.action}</span>
                        {item.href ? <Link to={item.href}>{item.record}</Link> : <span className="overview-activity-record">{item.record}</span>}
                        {item.context ? <span className="overview-activity-context">{item.context}</span> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {quickActions.length > 0 ? (
              <aside className="overview-panel overview-panel-actions" aria-labelledby="quick-actions">
                <h2 id="quick-actions">Start</h2>
                <ul className="overview-action-grid">
                  {quickActions.map((item) => (
                    <li key={item.key}>
                      <Link className="overview-action-card" to={item.href}>
                        <strong>{item.label}</strong>
                        <span>{actionHint(item.key)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </aside>
            ) : null}
          </div>
        </div>
      ) : null}
    </RegisterPage>
  );
}

function actionHint(key: string) {
  if (key === "enquiry") return "Capture a new lead";
  if (key === "admission") return "Start an enrollment file";
  if (key === "marks") return "Open marksheets to enter or review";
  return "Continue";
}

function OverviewSkeleton() {
  return (
    <div aria-hidden="true" className="overview-skeleton">
      <div className="overview-metric-grid is-loading">
        <div /><div /><div /><div />
      </div>
      <div className="overview-section is-loading" />
      <div className="overview-columns">
        <div className="overview-section is-loading" />
        <div className="overview-section is-loading" />
      </div>
    </div>
  );
}
