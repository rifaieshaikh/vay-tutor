# VAY Tutor flow verification evidence

Date: 30 November 2026  
Companion: [UI and UX review and redesign specification](ui-ux-product-review.md)

## What this verification establishes

The review checks business behavior through existing tests and focused executable probes, traces frontend actions to their API handlers, and inspects representative running screens. These are separate kinds of evidence. A passing API scenario does not prove that the corresponding screen is discoverable, accessible, or pleasant to use.

The product review defines the intended UI and interaction behavior. This report records current behavior and remaining verification gaps. Application source was not fixed as part of this documentation task.

## Executed checks

The executed regression results and their environment limitations are recorded below. No full browser-regression or accessibility-conformance pass is claimed.

| Check | Result | Meaning |
|---|---|---|
| Frontend TypeScript and production build | Passed | `npm run build` completed, including `tsc --noEmit`; this is not a browser interaction test. |
| Frontend bundle warning | Present | Main JavaScript bundle approximately 864 kB minified / 232 kB gzip. Investigate route splitting and measure startup; no user-visible slowness measurement was made. |
| Backend Ruff check | 40 findings | Existing source has lint violations. This is not equivalent to 40 runtime defects. No auto-fix was run. |
| Scholarship invalid-date API probe | Defect confirmed | Creating an exam with `exam_date="NOT-A-DATE"` returned 200 and preserved that string. |
| Online published-assessment reload probe | Contract gap confirmed | Publish returns a version ID; subsequent assessment GET returns `published_version=1` but not that ID. UI start state is initialized empty and populated only by the current page's Publish action. |
| Batch future-end-date probe | Actual behavior confirmed | Creating a batch with end date `2099-01-01` returned `closed=false`; the shared enrollment guard allowed it. Existing immediate-closure help text is false for this path. |
| Marksheet filter helper execution | Defect confirmed | Input URL had `period=2026-09`; executed `readFilters` returned no period. UI still renders the Period selector. |
| Shared Button component execution | Defect confirmed | `pending=true, disabled=false` produced `disabled=false`, due to JSX prop spreading order. |
| Blank-mark import continuation | Persisted overwrite confirmed | A temporary copy of the existing reproduction continued beyond the failing preview assertion. After commit with `confirm_updates=true`, the stored score changed from 14 to `null`. Application and repository test source were not modified. |
| Read-only live UI review | Completed for eight representative surfaces | Dashboard, new admission, exam register, exam import, scholarship results, settings, cards, academic performance. Not a complete browser regression. |

### Final regression result — incomplete, not a release pass

The final invocation ended with **79 passed, three failed, and four test-setup errors**, followed by a pytest internal error when the cleanup hook could no longer connect to the stopped database. JUnit records 87 entries because it includes that additional internal-error entry; this is not 87 completed application scenarios. No cases were reported skipped before the run stopped. Later tests were not reached. Earlier runs overlap with this run and must not be added to these totals.

| Test module | Passed | Failed | Setup errors |
|---|---:|---:|---:|
| `test_academics_story.py` | 2 | 0 | 0 |
| `test_admissions_story.py` | 5 | 0 | 0 |
| `test_application_flows.py` | 1 | 0 | 0 |
| `test_batch_workspace.py` | 1 | 0 | 0 |
| `test_bundle_import.py` | 3 | 2 | 0 |
| `test_catalog_pages.py` | 3 | 0 | 0 |
| `test_clock.py` | 3 | 0 | 0 |
| `test_connected_workflows.py` | 2 | 0 | 0 |
| `test_dashboard.py` | 3 | 0 | 0 |
| `test_enquiries_story.py` | 5 | 0 | 0 |
| `test_exams.py` | 2 | 0 | 0 |
| `test_frontend_host.py` | 1 | 0 | 0 |
| `test_intake.py` | 6 | 0 | 0 |
| `test_m2.py` | 12 | 0 | 0 |
| `test_m3.py` | 11 | 0 | 0 |
| `test_m4.py` | 19 | 1 | 0 |
| `test_mod30.py` | 0 | 0 | 3 |
| `test_mod31.py` | 0 | 0 | 1 |

The three failures are:

1. `test_bundle_import_creates_updates_and_skips`: blank existing score expected `skip`, received `update` (UX44).
2. `test_sheet_batches_mark_students_missing_from_the_sheet_absent`: the same blank-cell preservation disagreement (UX44).
3. `test_student_boards_rank_highest_and_group_danger_by_the_next_step`: expected a top-student entry, received none because the current highest-band eligibility differs from the test expectation (UX45).

The four setup errors occurred in the first three `test_mod30.py` cases and the first `test_mod31.py` case after open-file exhaustion and connection loss. They are environmental failures, not evidence that those student flows are broken. Tests later in collection—including online, scholarship, policy, progress-grid, student-profile, syllabus, teacher, and backup modules—are mapped below as existing test coverage, **not passing results from this run**. Source tracing and focused probes provide narrower evidence for some of those features.

Frontend build success and these passing backend cases support the review, but a complete regression remains a release gate. Run the remaining suite in a disposable CI environment with proven database-resource teardown or fresh database processes per test group. Do not repeat the large suite against the institute's MongoDB process.

### Test environment and interruption

The initial default test invocation expected `replicaSet=rs0`, while the user's host was standalone MongoDB. That run was stopped after setup errors. A second run used the correct standalone connection with UUID-named test databases and temporary data directories. It recorded 75 test cases: 70 passed, three failed, and two setup errors before interruption. One failure specifically required real transactions, and two setup errors followed MongoDB exhausting its open-file limit.

The shared local MongoDB process stopped with a WiredTiger `Too many open files` error during that run. The test process was stopped, MongoDB was restarted using the same host data directory, and `/api/v1/health` returned `api=ok`, `database=ok`, `disk=ok`, and `bootstrapped=true`. This verifies service recovery, not a full database-integrity audit. The test fixtures use separate databases, but sharing a database process was insufficient resource isolation.

A dedicated temporary MongoDB replica set on `127.0.0.1:27018`, named `uxreview`, was then started with an increased per-process open-file limit. That run also exhausted open files after 83 recorded cases (78 passed, three failed, two setup errors), so it was stopped. Increasing the launch shell limit did not prevent the failure. A fresh dedicated replica set on port 27019 was then used with a temporary pytest hook that drops only newly created `vay_test_` databases on that instance after each test. This attempted to avoid accumulated test collections without changing repository tests or touching institute databases; it did not prevent file-handle exhaustion, and the cleanup hook itself failed after the server stopped. No complete-suite pass resulted. The backup test fixture explicitly overrides its connection to port 27017; its records still use UUID test databases and temporary files. The final run did not reach the backup module. External WhatsApp delivery was not exercised. Both temporary test servers had exited by review completion; the institute API health check remained healthy.

For future runs, use a dedicated test MongoDB process from the start and give test fixtures explicit cleanup. Do not rely on database-name isolation alone for a large suite on the institute host.

### Reproduction commands

From the repository's `backend` directory, with a dedicated test replica set already available:

```sh
MONGO_URL='mongodb://127.0.0.1:27019/?replicaSet=uxreviewfinal' \
  PYTHONPATH="/tmp:$PWD" .venv/bin/python -m pytest -p vay_review_cleanup \
  --junitxml=/tmp/vay-ux-review-final.xml

.venv/bin/ruff check app
```

From `frontend`, using the bundled Node 22 toolchain:

```sh
PATH="$PWD/../.tools/node-v22.20.0-darwin-arm64/bin:$PATH" npm run build
```

The final run's raw artifacts are `/tmp/vay-ux-review-final.xml` and `/tmp/vay-ux-review-final.log`; its temporary cleanup hook is `/tmp/vay_review_cleanup.py`. Reproduction requires that hook or equivalent fixture teardown on a dedicated test database server. They are local temporary artifacts; the durable findings and counts belong in this report. The interrupted run is not the final acceptance result.

## Flow trace and acceptance evidence

Paths below are relative to `frontend/src`, `backend/app`, and `backend/tests`. Test-file coverage must be read together with the actual pass/fail table; the presence of a test is not a passing verdict. “UI gap” names why code coverage alone cannot close the redesign task.

| Flow | Frontend to backend trace | Existing executable evidence | UI gap or remaining acceptance |
|---|---|---|---|
| Bootstrap and recovery codes | `pages/Setup.tsx` → bootstrap/account routes | `test_m2.py::test_bootstrap_is_once_and_needs_no_catalog` | Recovery-code capture and first-time setup usability need a browser task. |
| Login, recovery, challenge | `pages/Login.tsx` → auth/account routes | `test_login_rate_limit_and_recovery`, `test_cloud_admin_requires_totp` in `test_m2.py` | Verify focus, expired challenge recovery, and preserved destination. |
| Navigation and permissions | `App.tsx`, `navigation.tsx`, `app/navRegistry.ts` → session/scoped APIs | `test_m2.py`, `test_phase6.py`, `test_dashboard.py` | Silent route redirects, dirty exits, mobile drawer, and keyboard paths need direct UI checks. |
| Dashboard count to register | `pages/Overview.tsx` → `dashboard/routes.py` | `test_dashboard_counts_match_the_filtered_lists`, `test_disjoint_grants_do_not_combine_on_the_dashboard` | Verify the selected visible filters survive the frontend route chain; API equality is insufficient. |
| Enquiry create and duplicate decision | `admissions/enquiries.tsx` → `admissions/routes.py` | `test_enquiries_story.py::test_name_saves_and_people_are_not_merged_by_name` | Simplify dialog and confirm duplicate comparison is understandable. |
| Schedule, contact, close, reopen, convert | Same enquiry trace | `test_follow_up_schedule_close_and_conversion`, `test_needs_follow_up_orders_overdue_then_today_then_unscheduled` | One primary action; clear next contact and closure consequences. |
| Admission readiness and placement | `admissions/pages.tsx` → `admissions/routes.py` | `test_admissions_story.py::test_draft_readiness_identity_and_enrollment` | Current wide form and redundant readiness information fail the proposed visual standard. |
| Returning student and source corrections | Admission identity/convert handlers → admission/student updates | `test_existing_student_profile_stays_unchanged_and_closure_is_audited`, `test_repeat_course_change_conflict_and_source_correction` | Identity comparison, course-change preview, and historical-source editing need task validation. |
| Enquiry import | `admissions/enquiryImport.tsx` → `admissions/enquiry_import.py` | `test_mapped_import_resolves_values_and_commits_once`, `test_formula_cells_are_blocked_until_a_plain_value_is_supplied` | Mapping, correction persistence, and issue navigation need browser verification. |
| Admission import | Same shared UI with admission kind → `admissions/admission_import.py` | `test_admissions_story.py::test_mapped_import_creates_applications_once`, `test_automatic_import_matches_name_and_phone` | Clarify create/update/duplicate decisions and final outcome. |
| Form questions and historical answers | `admissions/questions.tsx` → `academics/questions.py` and admission handlers | `test_intake.py` business question, checkbox/dropdown, and retired-question tests | Preview and required-stage configuration need a coherent workspace. |
| Student search, scope, and pagination | `students/directory.tsx` → `students/directory_routes.py` | `test_mod30.py`, `test_ui34_filter_matrix.py` | Search/Back/filter reset behavior must be tested in the actual list. |
| Profile, photo, aliases, privacy | `students/profile.tsx` → `students/routes.py` | `test_student_profile.py`, `test_mod31.py`, `test_mod30.py` | Long modal editing and repeated profile information need redesign. |
| Add enrollment and transfer | `students/profileDialogs.tsx` → student enrollment/transfer endpoints | `test_students_story.py::test_enrollment_filters_archive_transfer_and_merge`, `test_connected_workflows.py` | Validate actual modal preview, cancellation, error preservation, and return path. |
| Merge and archive | Directory/profile → student merge/archive handlers | `test_students_story.py`, including shared-batch and absent-result merge tests | Consequence comparison must remain explicit; no live records were merged. |
| Branch/course/offering setup | `academics/institute.tsx`, `branch.tsx`, `courses.tsx` → `academics/catalog.py` | `test_catalog_pages.py`, `test_academics_story.py` | Confirm staff understand shared course versus branch offering. |
| Batch workspace and movement | `academics/batch.tsx`, `batchesList.tsx` → catalog/batch handlers | `test_batch_workspace.py`, `test_academics_story.py::test_batch_edit_can_move_branch_and_course` | Resolve contradictory closure text; separate move/close/archive tasks. |
| Syllabus draft, publish, and coverage | `academics/syllabusEditor.tsx`, `syllabusCoverage.tsx` → `academics/syllabus.py` | `test_syllabus.py` migration, publication, hierarchy, scope, and backfill tests | Reduce duplicated publish actions and advanced-tool clutter. |
| Teacher course assignment | `staff/teachers.tsx` → `staff/routes.py` | `test_teachers.py::test_teacher_list_and_course_assignment` | Account-linked course assignment changes grants; current UX must explicitly disclose this. |
| Batch teacher assignment | Batch assignment dialog → catalog assignment endpoints | `test_batch_workspace.py`, `test_academics_story.py` | Preserve access-neutral behavior and distinguish it from course access editing. |
| Exam register and roster | `assessments/ecr.tsx` → `assessments/exams.py` | `test_exams.py` | Full label, contextual creation, preserved exam identity on import. |
| Exam bundle import | `assessments/bundleImport.tsx` → importing routes/plan/commit | `test_bundle_import.py` | Blank-score behavior conflicts with existing assertions; review impact before calling this flow safe. |
| Legacy import API | No current frontend import of `assessments/import.tsx` → legacy importing handlers | `test_m3.py`, `test_connected_workflows.py` | Backend test success must not be represented as a reachable current UI flow. |
| Manual marks, submit, review, publish | Marksheet list/detail → assessments marks/review and importing publish | `test_m4.py`, `test_application_flows.py`, `test_batch_workspace.py` | Verify actual score-grid interactions and publication prerequisites. |
| Published corrections and withdrawal | Marksheet detail actions → review/publish handlers | `test_m4.py` active-revision and pending-correction tests | Live versus proposed changes must be unmistakable. |
| Online authoring and publishing | `assessments/online.tsx` → `assessments/online.py` | `test_online_assessments.py` coverage, versioning, structure tests | Sample-only question authoring is a confirmed production UX blocker. |
| Online start, save, submit, grading | Same module → version/attempt endpoints | `test_attempt_scores_correct_and_incorrect_and_hides_keys`, `test_expired_attempt_finalizes_from_saved_answers`, `test_written_answer_waits_for_grading_and_projects_one_result` | Reload/start continuity, raw student IDs, and release wording need correction. |
| Scholarship setup and import | Scholarship list/exam/import wizard → `scholarships/routes.py`, importing/scoring | `test_scholarships.py` mapping, multi-sheet, scoring, commit/discard tests | Invalid-date acceptance confirmed; table/task separation required. |
| Scholarship publish and send gate | Exam handlers → publish/send | `test_import_wizard_mapping_commit_publish_and_send_gate` | Test proves unpublished-send rejection, not successful delivery. Preview/reconnect/resend UI requires validation. |
| WhatsApp settings and templates | Integration components/settings → WhatsApp routes/profiles/templates | `test_whatsapp_integration.py` | Real connection, delivery, disconnect, and fallback remain untested externally. |
| Progress cards, PDF/XLSX, print | `reports/cards.tsx` → reports routes, reporting and jobs | `test_m4.py`, `test_progress_grid.py` | Compare actual export layout with screen; resolve empty-state and missing/absent wording. |
| Academic views and scoped rankings | `reports/views.tsx` → reports views | `test_m4.py`, `test_m2.py` scope/aggregate tests | Calculation, ranking cohort, participation and partial coverage must be comprehensible. |
| Policy and inherited bands | Settings/course/marksheet → policy/catalog handlers | `test_policy.py` | Show effective source; move policy out of Preferences; validate threshold boundary wording. |
| Accounts, roles, grants, audit | `administration/access.tsx`, `audit.tsx` → administration/accounts | `test_m2.py` escalation/revocation/custom-role/audit tests | Natural-language access summaries and explicit consequences remain required. |
| Backup, restore, reset | `settingsOps.tsx` → operations/reset | `test_ops_backup.py`, `test_m2.py::test_factory_reset_wipes_the_install_and_returns_to_setup` | Live restore/reset not performed. Check skipped round-trip dependency before declaring full coverage. |
| Desktop connection and host | `desktop/ui` and host shell → health/compatibility/frontend host | `test_frontend_host.py`, `test_m2.py::test_incompatible_client_is_rejected` | Native installer, certificate, connection-loss, and multi-tab behavior remain outside the executed browser samples. |

## Focused reproduction details

### Blank mark overwrites an existing score

Existing tests `test_bundle_import_creates_updates_and_skips` and `test_sheet_batches_mark_students_missing_from_the_sheet_absent` fail because the preview reports `update` where the assertions expect `skip` for an explicitly present student row with a blank score.

To distinguish a misleading preview from a real write, a temporary copy of the first test replaced only that preview assertion with diagnostic output. Its subsequent commit succeeded, and the following unchanged assertion failed: the stored score was `None`, rather than the previous 14. This probe ran on the dedicated test replica set.

Trace: `importing/parse.py::_mark` turns a blank cell into `absent`; `importing/bundle_plan.py` preserves existing values when the status is `missing`. These semantics do not agree. The confirmed problem is not that a blank automatically becomes numeric zero; it becomes an absence/no-score update when committed. The existing code and tests need one explicit product rule for blank cells, separately from omitted roster members and explicit A/AB tokens.

Required acceptance: a blank existing row preserves the prior score under the existing skip contract; an explicit absent token applies only after the appropriate review; omitted roster members follow the selected roster-coverage rule; published-score corrections retain approval and reason requirements.

### Visible marksheet period does not reach the request

1. `MarksheetsPage` renders the default `<ContextBar />`, including Period.
2. `ContextBar` writes `period` into search parameters.
3. `readFilters` enumerates `FILTER_KEYS`, which contains no period key.
4. `load` builds its request from that filtered object; `write` also excludes period.
5. Executing the actual TypeScript helper with `period=2026-09&branch_id=branch-example` retained the branch but omitted period.

This is a confirmed frontend contract defect. Backend filter tests do not cover it. Required regression: choose two intakes with different marksheets and prove the visible selection changes the network request, result rows, and Back-restored state.

### Pending Button can remain enabled

1. `Button` computes `disabled={buttonRest.disabled || pending}`.
2. `{...buttonRest}` follows that computed prop and can overwrite it with `false`.
3. Executing the actual component with `pending=true`, `disabled=false`, and a pending label produced an enabled button labelled Saving.
4. The institute accent field passes pending and a separate disabled expression, so this is not just an unused theoretical input combination.

Required regression: pending wins regardless of caller `disabled`; double submission does not create additional operations. This review did not measure a duplicate network request from clicking the live accent form.

### Online published version cannot be recovered by the current screen

The isolated probe enabled a course assessment type, created a question and a published syllabus, created an assessment, and published version 1. The publish response supplied `version_id`. A fresh GET supplied a version number but did not contain that identifier. The frontend initializes `lastVersionId` to an empty string and only assigns it in Publish, while Start sitting requires it.

The missing reload path is supported by both the executable API probe and frontend control flow. Fix persistent version lookup and preserve authorization; do not use republishing as a workaround.

### Batch closure and date are separate

An isolated API probe created a course/branch/offering/batch with a future end date. The batch response showed `closed=false`, and `require_open_batch` permitted that object. The backend's `batch_is_closed` reads the explicit `closed` field. The editor's two contradictory help messages therefore cannot both describe the current behavior. The proposed UI should name the explicit enrollment-availability control and treat dates as dates.

### Top-student eligibility disagrees with the regression expectation

`test_m4.py::test_student_boards_rank_highest_and_group_danger_by_the_next_step` expects students with 18/20 and 16/20 to appear. `reporting.py::_ranked_students` includes only `band_place == "high"`. Current default bands in `calculating.py` place 80% and 90% in Proficient, while Outstanding requires more than 90%. Consequently, the expected student is excluded. This is a reproducible policy/test disagreement, not evidence of an arithmetic error. `reports/views.tsx::StandingList` still calls the highest band “safe”, despite customizable band names. Resolve the intended eligibility rule and visible terminology together before updating the assertion.

### Scholarship date validation is missing

Posting a new scholarship exam with `exam_date="NOT-A-DATE"` returned HTTP 200 and the same stored value. `ExamBody` accepts a string and the handler applies text-length validation. This independently confirms the malformed date seen in the live record. Required regression: invalid dates rejected, valid dates normalized, legacy malformed values handled honestly.

## Browser and design acceptance still required

These checks must not be marked passed by backend tests:

- Complete each redesigned journey with populated fixtures as an admissions operator, teacher, coordinator, administrator, and restricted viewer.
- Exercise every exit from an edited form: Cancel, Escape, backdrop, sidebar, record link, browser Back, refresh, sign-out, and any programmatic next-step navigation.
- Verify narrow-screen layout, 200% text zoom, keyboard-only operation, screen-reader labels/statuses, and each supported theme.
- Check deep-link/Back restoration of tab, query, filters, sort, pagination, and record context.
- Simulate rejected saves, network failures, stale revisions, revoked access, empty results, and long-running exports/imports without losing input or reporting false success.
- Inspect generated report files and printed pages visually using representative long names and multi-page data.
- Run timed staff tasks and compare with a measured baseline. Existing runbooks and unchecked checklists are preparation, not completed acceptance evidence.

The final UI verdict remains **redesign required**. Core business tests can establish valuable correctness, but confirmed UI defects and unexecuted interaction/accessibility checks prevent an “every flow is excellent” sign-off today.

## Implementation progress (30 November 2026 — engineering follow-up)

Product-review fixes landed in application source after this evidence document was written. Re-verify before treating any row as closed.

| ID | Intended fix in tree | Retest status |
|---|---|---|
| UX42 | `Button` applies `pending`/`disabled` last | Needs component re-probe |
| UX41 | Marksheet `period` in `FILTER_KEYS` + list URL write; ContextBar Intake | Needs filter helper re-probe |
| UX44 | Blank cells parse as `missing` (preserve existing score) | Needs dedicated Mongo suite; prior suite failed on open files |
| UX08 | Scholarship send gated on preview | Needs browser send path |
| UX10 | Exam import keeps `exam_id` context | Needs route check |
| UX14 | Batch enrollment copy separated from dates/archive | Needs UI+API agreement check |
| UX18 | Teacher access-change labeling honest until backend split | Needs staff review of copy |
| UX20–23 | Online authoring, published version id, picker, release label | Needs reload Start probe |
| UX38 | Scholarship/API date validation + display formatting | Needs invalid-date API re-probe |
| UX01/37 | Dashboard title; getting-started empty; Needs attention first | Needs browser hierarchy pass |
| UX45 | Top students by overall percentage; test expectation updated | Unit shape matches; full `test_m4` needs Mongo |
| UX09/15/26 | Exam register / Intake / Academic performance / Progress cards labels | Copy landed; nav/crumbs updated |
| UX07/12/13 | Scholarship Results/Delivery; shared import stages; impact panel | Needs import commit walkthrough |
| UX02–06,28,40 | Admission/enquiry/student reference journey | Needs populated path + a11y |
| UX19/24/25/27/35/39/43 | Teachers search/paging; report empties; forms; desktop connect | Partial; staff study still open |
| UX29–30/36 | ConfirmHost discard; Sign out asks when dirty; skip-to-content | Needs exit-matrix exercise |
| Phase 6 | Full regression + timed staff study | **Not done** — do not claim release |

Clean-slate tokens (cool gray canvas, teal accent, denser tables) applied in `frontend/src/styles.css` with shell/nav updates. Palette alone is not acceptance.
