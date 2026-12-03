# VAY Tutor UI and UX review and redesign specification

Date: 30 November 2026  
Status: Proposed design and implementation requirements; documentation only  
Review baseline: working tree based on `c57b3b4`, including the existing uncommitted changes

## 1. Product assessment

VAY Tutor has a useful institute-management foundation. Its strongest capabilities are the connected enquiry-to-enrollment journey, persistent student identity across batches, published assessment results, and historical records. The interface does not yet communicate that strength consistently. It frequently gives equal visual importance to everyday work, configuration, explanations, and exceptions. Several screens expose the underlying data model instead of guiding the staff member's next decision.

The redesign should make five jobs excellent: follow up with applicants, enroll the right person, manage a batch, record and publish accurate results, and explain student progress. Keep the existing capabilities, but give each operation one clear home and a consistent path through it.

**The first investment should be workflow correctness, information hierarchy, and interaction consistency.** A new colour palette alone will leave the main problems intact. Conversely, stripping all explanatory text would conceal important consequences around identity, enrollment, publication, and access.

This review proposes a quieter operational interface: visible daily actions, compact readable lists, bounded forms, contextual exceptions, and a single coherent design system. “Best” is an acceptance goal to validate with staff, not a conclusion that can be established from a successful build.

**Delivered scope:** 45 prioritized findings, proposed navigation, eight screen-layout sketches, module-level flow requirements, copy replacements, visual and accessibility rules, and an implementation sequence. Frontend build passed. The final backend run recorded 79 passes and three assertion failures before database-resource failures stopped completion. See the verification report for exact counts and gaps; the application is not certified as release-ready by this review.

### Review method and confidence

The review combines the route registry, frontend rendering and event handlers, selected API implementations, existing workflow tests, and read-only inspection of the running app. Live samples covered Dashboard, New admission, Exam register, Exam import, Scholarship results, Settings, Progress cards, and Academic performance. Most core registers in the running institute were empty; scholarship results were populated. No admissions, grades, permissions, messages, or institute settings were changed during the live inspection.

The companion [flow verification report](ui-ux-flow-verification.md) records actual test results and maps workflows to code and test evidence. API tests verify business behavior; they do not exercise browser focus, visual layout, or every frontend event handler. Source findings and live findings are distinguished below. No mobile, screen-reader, or timed staff-study result is implied by a source review.

Earlier [UI standards](ui-standards.md), [journeys](ui-journeys.md), and [modern UI tasks](modern-ui-task-list.md) are useful historical inputs. Some describe older routes, lifecycle rules, or completed work that differs from this working tree. Implementation should reconcile these documents after the new direction is adopted, instead of maintaining contradictory checklists.

## 2. What already works well

| Foundation | Evidence | Preserve in the redesign |
|---|---|---|
| Separate enquiry, admission, student, and enrollment concepts | Admissions and student modules; connected workflow tests | Preserve their distinct lifecycles while making transitions easier to understand. |
| Admission readiness drives the next action | `admissions/pages.tsx`: requirement checklist, identity confirmation, batch selection, enrollment | Keep this state-driven behavior; show it once, prominently. |
| Identity matching requires a decision | Admission matching and duplicate-resolution UI | Never silently combine people because their names match. |
| Student history survives transfer and merge | Student profile dialogs and student workflow tests | Show destination and consequences before confirming; preserve prior results. |
| Published results are distinct from drafts and pending corrections | Marksheet detail and reports | Always distinguish what staff are editing from what reports currently show. |
| Batch is already a useful operational workspace | `academics/batch.tsx`: students, teachers, syllabus, assessments | Make it a primary daily destination without duplicating those records. |
| Search and filters frequently persist in URLs | Registers, context helpers, filter matrix | Preserve Back, shared links, and scoped navigation. |
| Shared UI foundations exist | `kit`, `layouts/PageShells.tsx`, theme provider | Consolidate existing components instead of introducing another competing kit. |
| Several safeguards already exist | Shared confirmation, dirty-state hooks, permission gates, pending labels | Extend and verify these consistently rather than describing them as missing everywhere. |
| Reporting retains interpretation rules | Partial coverage, publication state, enrollment selection, ranking restrictions | Simplify presentation without hiding these limitations. |
| Local operation is a deliberate product feature | Desktop client and host architecture | Make connection and recovery understandable to institute staff. |

## 3. Users and their daily priorities

These are task personas, not new permission bundles. Continue to authorize every action and scope on the server.

| Staff member | First useful screen | Frequent work | Rare work that should not dominate |
|---|---|---|---|
| Admissions operator | Follow-ups and open applications | Find person, record contact, complete admission, confirm enrollment | Import mapping, form configuration, duplicate overrides |
| Teacher | Authorized batches and marksheets | Find batch, enter scores, submit, inspect progress | Institute setup, role configuration, syllabus migration |
| Academic coordinator | Review queue and batches | Review results, publish, manage syllabus, inspect performance | Recovery, backup, account policy |
| Branch administrator | Branch-filtered dashboard | Admissions, batches, staffing, student movement | Other-branch work, institute-wide configuration |
| Institute administrator | Institute overview | Resolve exceptions, manage access, configure academics | Per-row editing during routine reporting |
| Viewer | Authorized reports | Read results and progress | Creation and mutation controls |

Avoid a configurable dashboard builder in this scope. Start with existing authorized queues and links. A “My work” label is appropriate only when the data actually represents personal assignments.

## 4. Prioritized findings

Priority definitions: **P0** blocks confidence in a consequential workflow; **P1** materially harms frequent work; **P2** creates avoidable friction or visual inconsistency. These are product-review priorities, not security vulnerability ratings.

Evidence: **Live** means observed on the running screen; **Code** means a concrete source path or handler supports the finding. Each row describes an observed fact and a proposed remedy; user frustration or task-time impact remains a design judgment until measured.

| ID | Priority and evidence | Current problem and consequence | Required change |
|---|---|---|---|
| UX01 | P1 · Live + Code | The institute name appears in the shell and as the Dashboard title; `Overview`, Dashboard, and the institute name compete as orientation. | Use `Dashboard` as the page title, institute identity once in the shell, date as secondary context. |
| UX02 | P1 · Live + Code | New admission spans the available monitor width with oversized fields, empty Course requirements and Additional information headings, and optional details expanded. | Bound form width; render only applicable sections; collapse optional details; keep the required path visible. |
| UX03 | P1 · Live + Code | “Why this is another application” is present in the initial admission form before a repeat application has been established. | Show this field only when a matching/repeated application requires explanation. |
| UX04 | P1 · Code | Admission detail repeats readiness in the lead, next action, checklist, explanatory paragraph, and action label. | One readiness block: status, remaining requirements, and the next action. Keep source links under related records. |
| UX05 | P1 · Code | Enquiry detail can show Add follow-up and Create admission as simultaneous filled buttons. | Emphasize the normal next action; present conversion as a visible secondary action until chosen. |
| UX06 | P1 · Code | Student header and Overview repeat ID, person status, current enrollment, Edit profile, and progress entry points. | Header owns identity; Overview owns concise summary; each detailed operation has one main entry point. |
| UX07 | P1 · Live + Code | Scholarship results display 14 columns, editable phone inputs, and Edit/Preview/Send controls on every row. | Separate Results from Delivery tasks; edit a selected record; preview before sending; preserve individual sending. |
| UX08 | P0 · Code | Scholarship Send/Resend calls sending without requiring the existing preview first; reconnect can resume a pending send. | Make recipient, attachment, message, and resend status visible together before the explicit send action. After reconnect, return to that review state. |
| UX09 | P1 · Live + Code | ECR is the primary label; its list contains batches, while Marksheets and Online are peer destinations. | Rename to Exam register and explain ownership through navigation and record relationships. |
| UX10 | P1 · Code | `/ecr/exams/:examId/import` redirects to generic `/ecr/import`, dropping the exam-specific path parameter. | Preserve and validate exam context or clearly identify the operation as a general import before upload. |
| UX11 | P1 · Code | A large legacy `assessments/import.tsx` implementation remains but is not imported by the current frontend route graph. | Audit reachability before planning fixes; document supported imports and retire unreachable UI separately. Do not count old components as current features. |
| UX12 | P1 · Code | Enquiry/admission imports have seven step labels, scholarship has four, and exam imports use another flow. | Share stage layout, issue handling, progress, and completion behavior while retaining domain-specific rules. |
| UX13 | P0 · Code | Bundle import can mark missing roster members absent and replace a previously saved score when roster coverage is selected. | Present an explicit impact preview with affected people and previous scores before commit; never bury this in general instructions. |
| UX14 | P0 · Code | Batch edit says the end date is independent of closure and also says any end date immediately closes enrollment. Backend stores `closed` separately. | Reconcile all entry points with the actual lifecycle contract. Keep “Accepting enrollments” separate from dates and archive status. |
| UX15 | P1 · Code | Intake is inferred from batch name, while context uses Period and lists use Intake. | Use one display term, `Intake`; expose the derived value clearly. An independently editable intake requires explicit backend support. |
| UX16 | P1 · Code | Course subjects/papers, published syllabus, Levels, Import missing, and Backfill exams expose overlapping academic models. | One course curriculum workspace with published/draft states; move migration and repair actions into advanced tools. |
| UX17 | P1 · Code | Syllabus editor has Publish in the toolbar and Publish syllabus in a warning; a long permanent paragraph explains hierarchy, migration, and deletion. | One publish action with an unpublished-change indicator; provide contextual help at the relevant operation. |
| UX18 | P0 · Code | Teacher course assignment changes grants for teachers with accounts, while batch assignment explicitly does not grant access. | Separate teaching allocation from application access. Until backend separation is complete, show an access-change summary and label the action honestly. |
| UX19 | P1 · Code | Teacher search is inside More filters; the register uses an Administration eyebrow despite its Staff navigation home. | Inline search; consistent Teachers naming; account status as secondary information. |
| UX20 | P0 · Code | Online assessment question creation is `Add sample MCQ`, posting a fixed placeholder question. | Replace this with a real authoring form using supported APIs; keep sample generation out of the production workflow. |
| UX21 | P0 · Code | Start sitting is conditional on `lastVersionId`, set only after publishing in the current mounted page. It disappears on a fresh visit/reload. | Load a usable published version from persistent data; do not require republishing to start an attempt. |
| UX22 | P1 · Code | Online attempt creation expects a raw student ID; attempt title is status and lead shows raw ID. | Use an authorized student/enrollment picker and identifiable assessment/student headings. |
| UX23 | P1 · Code | Written grading sends `release: true` while its action says only Save grades. | Label the consequence `Save and release grades`, or split saving and release only if the API supports both. |
| UX24 | P1 · Live + Code | Progress cards show five explanatory statistic blocks even at zero students. Academic performance can show multiple empty messages. | One contextual empty state; suppress meaningless statistics and subordinate sections. |
| UX25 | P1 · Code | Cards label `missing + absent` as Absent. The distinction is only explained in small text. | Use `Missing or absent`, or display separate counts if supplied. Preserve scoring semantics. |
| UX26 | P1 · Live + Code | Academic Views navigation leads to Academic performance; Progress cards has a Students eyebrow within Reports. | Use one title per destination across sidebar, breadcrumb, page, and document title. |
| UX27 | P1 · Live + Code | Preferences includes performance bands, ranking, absence rules, timezone, theme, accent, and import retention. A global edit icon opens policy editing. | Split personal appearance, institute settings, academic policy, import retention, and operations; use section-specific edit actions. |
| UX28 | P1 · Code | Unauthorized routes and unknown paths mostly redirect to Dashboard. | Show a clear unavailable/permission/not-found state with a valid return path; avoid unexplained jumps. |
| UX29 | P1 · Code | Shared Dialog coexists with marksheet/report-local dialogs. Marksheet dialog directly closes on Escape/backdrop without a dirty prop. | Consolidate behavior; verify draft preservation for each actual caller and nested confirmation. |
| UX30 | P1 · Code | Dirty guards intercept links and popstate, but this does not establish protection for all programmatic navigation, tab changes, or Sign out. | Verify every exit path using edited forms; standardize guarding at navigation and form boundaries. |
| UX31 | P2 · Live + Code | Breadcrumbs can contain two consecutive links to the same destination, such as Assessments and Scholarship; eyebrows repeat visible context. | Keep meaningful ancestors; use non-link group labels or omit redundant levels; remove redundant eyebrows. |
| UX32 | P2 · Code | `All authorized`, `Metadata`, `Sub part types`, `Backfill exams`, and `Weight` expose internal terminology. | Use task language and keep exact implementation vocabulary in advanced help. |
| UX33 | P1 · Live + Code | Generic button/link styles and per-page overrides produce inconsistent emphasis. Back to ECR and the scholarship sample-sheet link appeared filled in live screens. | Establish one primary intent per task; explicitly style navigation and downloads as secondary/quiet. Verify computed appearance, not just JSX classes. |
| UX34 | P2 · Code | Search, sort, filter chips, and clear controls vary among registers; course/follow-up filters moved behind dialogs despite earlier standards. | One toolbar contract with explicit exceptions for heavy reports and spreadsheet work. |
| UX35 | P1 · Code | Forms is split into general/course question areas with several per-row actions and a permanent “Course pages link here” explanation. | A single form configuration workspace scoped by form and course; preview is prominent; remove implementation narration. |
| UX36 | P1 · Code | Existing field hints are not linked through `aria-describedby`; the shared shell has no visible skip-to-content control. | Associate help/error text, add a skip link, and validate keyboard/screen-reader paths across actual screens. |
| UX37 | P2 · Live + Code | Empty dashboard shows zero figures plus empty Needs attention and Recent activity headings, while meaningful shortcuts sit in a dialog. | Show a permission-aware getting-started state; in populated institutes lead with actionable work. |
| UX38 | P1 · Live + Code | Scholarship date is interpolated directly; the live record displayed a non-date value. | Validate dates on input/API and format consistently; handle legacy invalid values without presenting them as dates. |
| UX39 | P2 · Code | Client connection screen leads with installation and database terminology. | Lead with “Connect to your institute,” address, Connect, and a concise place to obtain the address. |
| UX40 | P1 · Code | Prior standards call student editing a page, but current profile opens a long edit dialog. | Use a bounded full-page editor for extensive personal/education data; keep short enrollment tasks in dialogs. |
| UX41 | P0 · Code + executed helper | Marksheets renders the Period selector, but `readFilters` omits `period`, and its URL writer explicitly drops it. A visible selection therefore does not constrain the marksheet request. | Carry the filter through to a supported API query or remove the unsupported selector. Verify that every displayed filter affects results. |
| UX42 | P1 · Code + executed component | Shared Button spreads caller props after computed `disabled`; `pending=true, disabled=false` renders an enabled button. The accent-save caller can reach this combination. | Apply computed pending/disabled state last and verify relevant callers against duplicate submission. |
| UX43 | P1 · Code | Teachers loads at most 500 records and searches them locally; scholarship entry responses are bounded at 5,000. Large registers can outgrow what is fetched. | Define server paging/search and truthful totals where needed; never present a truncated loaded set as a complete search result. |
| UX44 | P0 · Executed API regression + persistence probe | Two bundle-import tests expect a blank mark to skip the existing result, but preview says update. Continuing one isolated reproduction through commit changed an existing score of 14 to `null`. | Reconcile blank, absent, omitted-row, and unchanged semantics before trusting import. Require an exact before/after impact preview and regression coverage; do not hide the mismatch by changing the test alone. |
| UX45 | P1 · Code + failing regression | Academic views says “Top students” but includes only the highest configured band; empty copy still calls it “safe”. The existing board test expects students scoring 80% and 90% to appear, but the current default policy excludes them. | Decide whether this means highest performers or highest-band members. Use the effective band name and threshold, explain eligibility, and reconcile the test with the approved rule. Preserve scope and ranking safeguards. |

### Evidence anchors for consequential findings

- Batch contradiction: [batch editor](../frontend/src/academics/batch.tsx), around lines 794–820; [catalog patch](../backend/app/academics/catalog.py), around lines 1240–1271; [enrollment guard](../backend/app/enrollment.py), `batch_is_closed`. The date and `closed` are separate writes. An isolated API probe created a batch ending in 2099 and confirmed `closed=false` and an allowing enrollment guard.
- Teacher access coupling: [teacher API](../backend/app/staff/routes.py), `save_teacher_teaching` delegates to `save_teaching` for a teacher with `user_id`; that handler replaces course-specific teacher grants. This is existing behavior, not a hypothetical risk.
- Online continuity and placeholder authoring: [online screens](../frontend/src/assessments/online.tsx), `createBankMcq`, `publish`, `startAttempt`, and `canSit && lastVersionId`.
- Import consequences: [bundle import](../frontend/src/assessments/bundleImport.tsx), confirmation text around line 700 and missing-roster table around line 810.
- Send action: [scholarship exam](../frontend/src/scholarships/exam.tsx), `onSend`, `performSend`, pending-send connection effect, and independent `openPreview`.
- Route ownership and redirects: [App](../frontend/src/App.tsx), [navigation registry](../frontend/src/app/navRegistry.ts), [breadcrumbs](../frontend/src/orientation.tsx).
- Filter integrity: [marksheet helpers](../frontend/src/assessments/marksheetHelpers.ts), `FILTER_KEYS` and `readFilters`; [register](../frontend/src/assessments/marksheetsList.tsx), `write`, `load`, and `<ContextBar />`. Executing the helper with a period parameter returned no period field.
- Pending controls: [Button](../frontend/src/kit/Button.tsx), final JSX prop order; [accent field](../frontend/src/administration/settingsFields.tsx), pending plus independently computed disabled state. Executing the component confirmed the enabled pending state.
- Blank-mark overwrite: [parser](../backend/app/importing/parse.py), `_mark`, treats empty cells as absent; [bundle planner](../backend/app/importing/bundle_plan.py) skips `missing`, but the parser supplied `absent`. [Existing tests](../backend/tests/test_bundle_import.py) fail on the preview contract. An isolated continuation confirmed the changed stored score, not merely an incorrect label.
- Top-student eligibility: [reporting](../backend/app/reporting.py), `_ranked_students`; [calculation policy](../backend/app/calculating.py), `_default_band_rows` and `band_detail`; [report screen](../frontend/src/reports/views.tsx), `StandingList`; [regression](../backend/tests/test_m4.py), `test_student_boards_rank_highest_and_group_danger_by_the_next_step`. The highest band currently starts above 90%; the test expects 80% and 90% to qualify. Treat this as an unresolved product contract, not a proven arithmetic defect.

## 5. Proposed navigation and ownership

Retain the recognizable modules. Improve their labels and ordering before inventing new dashboards or merging unlike records.

```text
Dashboard
Admissions
  Enquiries
  Applications                 current Admissions register
Students
Academics
  Batches                     daily workspace first
  Courses                     curriculum owned here
  Branches                    current Institute/branches screen
Teachers
Assessments
  Exam register               current ECR
  Marksheets
  Online assessments
  Scholarship exams
Reports
  Progress cards
  Academic performance
Administration
  Users and access
  Form questions
  Activity log                current Audit
  Settings
```

“Applications” is a proposed display rename to distinguish an application awaiting enrollment from an enrolled student. Retain existing API objects and routes; do not migrate data merely for naming. Validate this term with admissions staff before committing it globally. Until then, use Admissions consistently.

Branches should be reached directly from Academics. Institute branding and timezone belong in Settings; the underlying `/institute` route can remain during migration. Curriculum is edited from Courses; Settings owns only shared type definitions/templates. Scholarship entrants remain a separate population unless an explicit supported conversion creates an admission or student.

### Navigation rules

1. A name opens its canonical record. Batch student rows link to the same student profile as the directory, carrying a safe return destination.
2. Keep the current grouped sidebar, labelled flyouts, mobile drawer, and Jump to. Default to an expanded labelled sidebar for first-time desktop use; retain the user's preference thereafter.
3. Jump to remains page/action navigation. Do not imply student search until actual permission-aware record search exists.
4. Preserve supported scope on cross-module links. When the destination cannot apply a filter, do not silently suggest that it has.
5. Filter scope is explicit on the page. Detail pages display their record's own branch/course/batch, regardless of a previously selected list filter.
6. One global identity area is sufficient. A compact account menu can hold sign-out and device preferences; keep access to these keyboard-operable.
7. Unsupported links show an explanatory state. Do not reveal unauthorized record names in that explanation.

## 6. Target screen layouts

The following wireframes specify information order and interaction, not new product modules. Example names/counts are illustrative.

### Register

```text
[Sidebar]  Enquiries                              Import   + Add enquiry
           All | Needs follow-up | Converted
           Search name or contact…  Course [All]  More filters (2)
           42 enquiries     [Overdue ×] [High interest ×]   Clear filters
           Name             Course       Next follow-up   Interest  Stage
           Aisha K          Foundation   Today            High      Open
           ...
           1–25 of 42                                  Previous  Next
```

Keep search visible. Put a domain's frequent filter beside it, with rarer filters in a panel. Use column sorting for genuinely sortable columns, with a single alternative sort menu only when needed. Opening a record and returning restores query, filters, sort, page, and preferably scroll position.

Use 5–7 visible columns as a starting design constraint, not a reason to hide essential marks or identities. Put secondary facts under the main cell label or inside record detail. Avoid an Actions column containing an Edit icon that merely opens the same detail as the name.

### Admission completion

```text
Admissions / Applications / Aisha K
Aisha K                         Open                 More
Foundation · Application reference

Complete application   →   Confirm identity   →   Choose batch   →   Enroll

[Required information — bounded form]     [Ready to enroll]
Name       Contact                       Missing: guardian contact
Course                                   Complete details
Applicable course questions
Optional details [collapsed]

Cancel                         Save application
```

The steps reflect current server readiness, not a second lifecycle maintained only in the browser. Completed steps remain inspectable. If identity is confirmed and batch is missing, focus the batch selection action. Save an application without suggesting that saving enrolls the student. Final enrollment summarizes person, branch, course, batch, and whether an existing student will be reused.

### Student record

```text
Students / Aisha K
Aisha K   IAM-000010                       Edit profile   More
Current: Foundation · Tirur · January intake

Overview | Profile | Enrollments | Progress | Admissions | Activity

[Contact, when authorized]     [Current enrollments]
                              Foundation · January     Open batch
                              Add enrollment
[Published progress summary]  [Relevant next action, if any]
```

Combine personal information and previous education under Profile to reduce the current seven-tab strip; use subsections within that tab. Keep admission source records separate from current profile editing. Overview is a summary, not a second full editor. Enrollment selection controls progress for students with several enrollments. Do not combine unrelated courses into one misleading score.

### Batch workspace

```text
Batches / January Foundation
January Foundation     Open for enrollment       More
Tirur · Foundation · Intake January 2027

Students | Teachers | Exams | Syllabus

[Students tab]
Search student…        Current [v]             + Add existing student
Student               Code            Enrolled on       Status
...
New applicant? Open Admissions
```

Students tab owns enrollment into this batch; Teachers owns teaching allocation; Exams opens the batch's existing exam register and marksheets; Syllabus displays the published course outline. Avoid a second exam-creation model. Edit batch, move batch, close enrollment, and archive are distinct operations under More with clear consequences.

### Marksheet workspace

```text
Assessments / Marksheets / Accounting Unit 3
Accounting Unit 3      Draft                  Submit for review
Tirur · Foundation · January · 25 marks · Exam date

Results | Details
Search student…      Scored 28   Missing 2   Absent 1
Student             Code        Status       Score / 25
...
3 unsaved changes                            Cancel    Save scores
```

Draft editing emphasizes Save scores. A clean saved draft emphasizes Submit for review for a teacher, or the permitted publish action for an authorized publisher. Submitted sheets emphasize review. Pending corrections show the live revision and proposed changes explicitly. Withdrawal lives in More and explains report removal. Keep date/coverage prerequisites close to the blocked action.

### Scholarship results and delivery

```text
Scholarship exams / Talent search
Talent search      30 Nov 2026                 Import results   More
Results | Delivery

[Results]
Search participant…   Result [All]   Publication [All]
Rank   Participant       School / Class   Total / Max   Result   Publication
...

[Delivery]
Search participant…   Status [Not sent]   WhatsApp: Connected
Participant           Recipient       Status          Review and send
...
```

Selecting Review and send opens recipient + marksheet preview + message + explicit Send on WhatsApp. Sent rows offer a secondary Resend action that states they were already sent. A missing/invalid number leads to correction, not an enabled action with an eventual generic failure. Keep send state distinct from publication state. Do not add bulk messaging as part of visual cleanup.

### Import workspace

```text
Import results                     Exam/batch context          Cancel
Upload  →  Match columns  →  Resolve issues  →  Review and save
Workbook.xlsx · 3 included sheets
[Sheet list]        [Mapping or editable preview]
                    12 rows need attention       Next issue

Back                                         Review changes
```

Share this visual structure across domain imports. Collapse intermediate panels when they require no decision, but never skip an unresolved identity or existing-score conflict. Completion is an outcome screen rather than another instructional step. If current APIs cannot resume unsaved local corrections, explicitly warn before leaving; do not claim automatic saving.

### Reports

```text
Academic performance                              More filters
Branch [Tirur]  Course [Foundation]  Intake [Jan]  Batch [All]
Institute | Branch | Course | Batch | Subject | Paper
Applied: ...                        [Apply changes, only when pending]

Published results · Scope/coverage note if partial
[Performance] [Participation] [Missing or absent]
[Comparison table]                         [Students needing attention]
How these figures are calculated [collapsed]
```

Only show meaningful statistics after successful data loading. Empty reports provide one reason and next action. Keep authorized-coverage limitations visible next to ranks and exports. A report filter should not change an already displayed report until it is applied; pending choices must be visibly distinct.

## 7. Screen and flow requirements

### Connection, setup, sign-in, and recovery

Keep the sign-in form focused on username and password, with authentication code only after a server challenge. Preserve password-manager support and recovery-code access. Setup should avoid shipping IAM as an unexplained default institute name/code; show a short code example and its purpose instead. Recovery codes must remain clearly described as one-time and shown once.

For desktop connection, use “Institute address” and “Ask your administrator for this address.” Put certificate/version/host diagnostics under actionable failure messages. Separate unreachable host, incompatible client, and authentication failure. A connection failure must not suggest that the institute has lost its records.

**Acceptance:** valid sign-in, wrong password, throttling, challenge expiration, recovery, unavailable server, and incompatible client each have a clear recovery path; retry preserves useful input; successful sign-in returns to an authorized requested destination where supported.

### Dashboard

Lead with Needs attention and a small number of existing daily shortcuts. Keep counts linked to the exact filtered list. Avoid duplicate follow-up/admission counts in both a large summary and identical queue unless one genuinely adds information. Show recent activity below current work.

An empty institute should show available setup steps derived from actual data: create course/branch, offer course, create batch, add application. Do not mark the whole application empty because the core dashboard metrics are zero when scholarship work exists. Distinguish “No core institute records yet” from a completely unused installation.

**Acceptance:** every count reconciles with the linked list for the same scope and date; zero, failure, unavailable scope, and stale data are different states; no empty section headings remain.

### Enquiries and follow-up

Keep All, Needs follow-up, and Converted as meaningful saved views; make closure discoverable through filters. Add enquiry should collect minimal identity/contact/course information and configured required questions. Show duplicate candidates only when relevant. Do not force complete admission data at first contact.

Detail should prioritize next follow-up, contact, interest, and recent activity. Separate “Record contact” from “Schedule follow-up” inside the follow-up task. Closing should state that a pending follow-up is cancelled and history is retained. Reopening must explicitly schedule a new follow-up if desired.

**Acceptance:** name-only enquiries remain supported where the API allows; shared names do not force merging; due/overdue use institute time; conversion opens the existing/new application exactly once; closed/converted records cannot appear to accept ordinary follow-up silently.

### Admissions and enrollment

Use readiness as the central organizing concept. Collapse optional fields and suppress empty question sections. Keep existing required-at-admission versus required-at-enrollment distinctions. A change of course must show which course answers and placement choices will be affected before saving.

Confirm identity before final enrollment. Use a side-by-side comparison for candidate students, emphasizing differences rather than repeating every identical field. The explicit choice to create a new identity remains available when supported, with the required reason. Preserve current student profile values when enrolling an existing student; source application corrections must not imply they edit that profile.

**Acceptance:** incomplete application saves when allowed; readiness failures identify exact missing requirements; duplicate/repeated applications explain the available choice; closed batch and invalid branch/course combinations are rejected before success is shown; double-click/retry does not create multiple enrollments.

### Students, transfer, archive, and merge

Directory should emphasize name/code, current course/batch, and enrollment status. Archive is a separate record state, not proof that enrollment ended. Offer advanced duplicate merge from More or a clearly labelled maintenance action, not the normal creation path.

Transfer preview should show source/destination batch, effective date, and where old results remain. Merge needs a comparison and impact summary: retained person, archived source, moved enrollments, conflicting results, and recovery limitations. Keep these consequence explanations; remove only repeated prose.

**Acceptance:** old results remain attached to their historical enrollment; cancelling transfer/merge changes nothing; failure preserves selections; restricted viewers cannot infer hidden contact fields; returning to a filtered directory restores its state.

### Branches, courses, batches, and curriculum

Keep one course definition shared across branches. “Offer course at branch” should choose an existing course and provide a contextual creation path only when permitted. Batch creation inherits branch/course from its origin and displays them once.

Separate batch schedule, dates, enrollment availability, and archive state. Do not make a date field secretly behave as a closure action. Course detail should provide Syllabus, Offered at, Batches, Assessment settings, and application-question access without presenting all editors on one screen.

Syllabus needs a readable tree, selected-item properties, draft/published indicator, and one publish action. Move/rename/delete belong to selected-item controls. Import missing, backfill, and template operations belong in advanced tools with preview of their actual consequences. Whole-subject selection must clearly indicate whether child selections are redundant.

**Acceptance:** adding a batch cannot create a duplicate course inadvertently; closed/archived state labels agree with actual API behavior; published syllabus remains stable while editing draft; renaming shared subjects explains its reach; import and manual exam selection see the same published syllabus.

### Teachers and access

Make Teachers a staff directory with inline search. Display teaching allocation separately from account status. For teachers with accounts, link clearly to Users and access. Do not write a blanket statement that all teacher assignment operations are access-neutral while the current course-teaching handler changes grants.

The target is two independent tasks: “Assign teaching” and “Manage app access.” This needs backend work for the account-linked course-assignment path. Until then, label that operation as managing teaching access and show exactly which course/subject access is added or removed. Batch assignments retain their separate access-neutral behavior.

**Acceptance:** staff can predict whether an operation changes login access; ending a batch assignment does not silently revoke unrelated grants; permission scope and broad existing grants are visible to the authorized administrator; failed removal leaves an actionable error beside the unchanged assignment.

### Exams and marksheets

Exam register owns planned/recorded exam identity and eligible batches. Marksheet owns scores, review, and publication. Keep both views, but make their connection explicit: exam row → marksheet; marksheet detail → originating exam/batch. “Online” must be fully labelled Online assessments.

On marksheets, show draft/pending/live state rather than generic procedural paragraphs. Keep name/code frozen or otherwise identifiable in wide score entry. Numeric marks, absent, missing, and joined-after-exam remain distinct. Put source file, uploader/reviewer, revision, and technical metadata under Details by default; show them in the register only when that register is intentionally a review queue.

**Acceptance:** the same exam is not recreated accidentally by changing entry path; draft changes stay off reports; submitted edits and corrections retain correct approval behavior; rejecting an update preserves the live revision; withdrawing explains that reports will change; errors retain entered scores.

### Imports

Support enquiry, application, exam-bundle, and scholarship imports with a consistent shell. Do not expose the unreachable legacy import screen as another supported option. Keep sheet inclusion distinct from selecting the sheet currently being inspected.

Match columns shows suggested mappings and sample values. Resolve issues prioritizes blockers and identity ambiguities, with sheet/row/field location and a next-issue action. Review distinguishes create, update, unchanged, excluded, rejected, and affected published scores. Explain roster-wide absence replacement explicitly when selected.

Completion names what actually happened: “Created 24 applications” or “Saved 3 draft marksheets,” with direct links and downloadable issue/outcome reports where available. Scholarship participant entries should not be described in a way that suggests they became institute student records.

**Acceptance:** returning between steps preserves edits; excluded sheets/rows are not committed; retries are safe; formula/ambiguous identity/invalid-score issues cannot silently become successful rows; a correction states whether published results will change immediately or await approval; failure and partial success are not shown as universal success.

### Online assessment authoring, sitting, and grading

Treat the current online UI as incomplete for polished daily use even if its backend tests pass. A fixed sample-question action and session-local start button are concrete blockers.

Organize authoring into Details and coverage, Questions, Publish, and Attempts. Use supported question formats only; a real question form needs prompt, options where applicable, correct answer, maximum score, and validation. Existing backend capability does not mean every format already has a usable editor. Selecting a question should show its content before adding it to a paper/section.

A published assessment should remain startable after navigation/reload using a persistent version reference. Select a student by name/code and authorized enrollment. Attempt pages show assessment, student, status, and saved-answer state. Confirm submission with unanswered counts when appropriate. Separate taking an attempt from staff grading visually and preserve existing role boundaries. Do not imply a student self-service portal exists.

**Acceptance:** no production task requires a raw database ID; reopening a published assessment does not require republishing; questions remain stable for an existing published version; draft answers survive supported save/resume; grading explicitly communicates release; answer keys remain unavailable before the permitted release state.

### Scholarship workflow and WhatsApp

Use New exam → Import → Review drafts → Publish → Review and send. Results and Delivery share records but show different columns and controls. Exam settings should use a real date control and validated threshold/maximum fields. Reserve red styling for destructive action; ordinary publishing is consequential but should not visually resemble deletion.

Show WhatsApp connection near Delivery, with connection management in Settings. Missing service, disconnected session, invalid recipient, failed send, and successful send need different states. If fallback opens a chat link, explain that opening the chat did not send the attachment. Connection success alone is not delivery success.

**Acceptance:** cannot send unpublished results; preview matches the chosen participant; edited recipient is explicit; resend is deliberate; reconnection returns to review; a failed send never displays Sent; no bulk-send behavior is introduced by this redesign.

### Progress cards and academic performance

Progress cards is a directory of reportable enrollments, not a duplicate student-management list. Make the distinction between student count and enrollment rows clear. Cards should open with the originating enrollment and filters preserved. Browser printing and generated PDF/XLSX exports must represent the same published data and scope.

Academic performance should prioritize a comparison and the students requiring attention. Explain denominators and partial coverage where they affect interpretation; place the detailed formula in expandable help. Label missing/absent honestly. No data must never be displayed as 0% performance.

**Acceptance:** counts, totals, ranking cohort, selected attempt, dates, and publication state reconcile with the source marksheets; drafts and withdrawn results are excluded appropriately; partial access does not produce an apparently institute-wide rank; exported content matches the displayed report; generation failure preserves the selected report.

### Administration, forms, and operations

Users and access should initially show Users, with Roles as a separate section. An access editor should read like “Teacher can enter and submit marks in Tirur / Foundation / January.” Keep the actual role/grant model behind this summary; role-template edits must explain whether existing grants change.

Form questions should scope by Enquiry/Application/Course, support preview, and show required stage. Use a small row menu for editing/reordering/retirement; preserve keyboard alternatives to any drag interaction. Explain that retiring a question preserves historical answers at the point of retirement.

Settings should separate Appearance, Institute, Academic policy, Academic types/templates, WhatsApp, and Backup and recovery. Move policy facts out of Preferences. Keep restore and factory reset in a clearly separated danger area. Backup has normal emphasis; restore describes replacement of accounts and records; reset retains typed confirmation.

**Acceptance:** Back/reload preserves the settings section; section actions affect only the section they name; access changes cannot exceed delegable scope; audit is immutable and readable; restore/reset consequences are visible before confirmation; recovery failures never appear as successful completion.

## 8. Copy reduction and terminology

The rule is: keep a sentence if it changes a decision, explains an exception, or states a consequence. Otherwise use structure, a field label, or nothing. Removing redundant prose must never remove accessible names or essential instructions.

| Current wording or presentation | Proposed wording or treatment |
|---|---|
| ECR | Exam register; expand to Exam conduct register in help if useful locally. |
| Online | Online assessments |
| Academic Views | Academic performance |
| All authorized | All branches / All courses / All batches, still restricted by permission |
| Period and Intake used for the same concept | Intake, after verifying the exact filter semantics |
| After import above Marksheets | Remove; manual entry exists too. |
| Metadata / Edit metadata | Exam details / Edit exam details |
| Person status: Active | Active badge only where distinction from enrollment matters |
| Course heading followed by Course field in a tiny section | One labelled Course field |
| Course requirements with no questions | Do not render the section |
| “Course pages link here” | Remove |
| “Import results, preview marksheets, and send one student at a time…” | Remove from populated record header; retain individual-send guidance inside Delivery when needed. |
| “No sections match…” after “No published results…” | One empty report state |
| “Scored marks ÷ corresponding maxima” on an empty dashboard | Hide until applicable; explain calculation in help. |
| Absent for missing plus absent | Missing or absent |
| “Why this is another application” on every new application | Show `Reason for another application` only for that exception. |
| “Save grades” when releasing results | Save and release grades |
| Sub part types | Syllabus item types |
| Weight meaning display order | Display order |
| Backfill exams | Link existing exams to syllabus; advanced action with impact preview |
| Auto-publish in coverage dialog | Publish and select, if that is the exact operation |
| Add sample MCQ | Replace the prototype action with Add question |
| Raw student/version IDs | Names and public student codes; version number where useful |
| “Connect to the host” | Connect to your institute |

Keep short consequence messages: “Previous results stay with the original batch”; “Reports continue to show published scores until this update is approved”; “Restore replaces institute records and accounts.” Place them in the relevant confirmation or affected state, not across every screen.

## 9. Visual and interaction system

### Layout and density

Keep Source Sans 3 and the recognizable teal accent. The current visual problems do not justify a font replacement. Use a neutral page canvas, a deliberate content region, subtle separators, and minimal nested boxes. Avoid decorative hero sections and metric cards that push daily work down.

Use a bounded 640–800px form region, with a contextual summary beside it only on wide screens. Registers and score grids may use the full remaining width. Keep contact/identity fields readable rather than stretching them across a very wide monitor. Form labels should remain comfortably readable; current `.form-grid label` overrides should be reconciled with the stated typography standards.

Suggested starting tokens: 4/8/12/16/24/32px spacing; 24–28px page titles; 18–20px section titles; 15–16px normal text and controls; 14–15px dense tables. Use 40–44px ordinary controls and enough row spacing for reliable scanning. These are proposed design values, not measured current values. Validate against actual long names and dense marksheets before finalizing.

### Actions and forms

- One visually dominant action per active task region. Rare/destructive actions go in More, with explicit confirmation at the consequential step.
- Save, Continue, Enroll, Publish, and Send name different outcomes; do not use Save for all of them.
- Disabled actions need an adjacent reason when the reason is not apparent from the form.
- Pending state disables duplicate submission and describes the operation. Failure preserves entered values.
- Short bounded tasks use dialogs. Long record editing and spreadsheet work use pages. Avoid stacked editors; a confirmation may temporarily overlay a task with correct focus ownership.
- A field's required status and error are visible. Link hints and errors programmatically. Focus the first invalid field after validation while preserving the rest of the form.
- Use the same discard handling for Cancel, Escape, backdrop, internal navigation, browser Back, and sign-out. Verify actual caller behavior, not just the presence of a hook.

### Tables and filtering

Use a single shared toolbar, pager, empty/error state, and sorting language. Avoid permanently editable grids outside genuine data-entry modes. Make the record name the primary link and keep routine row actions quiet.

Inline filters apply immediately on operational lists; advanced report choices apply together. Scope can be compacted when a page is already within a known batch, but it must remain visible. Do not repeat the same selection as a full context bar, summary strip, and fact panel. Hidden advanced selections still appear in the applied-filter summary.

### Responsive behavior and accessibility

Treat lookup, follow-up, record review, and small corrections as first-class mobile tasks. Dense imports and marksheets may retain contained horizontal scrolling, but their task controls and row identity must stay usable. Do not silently remove score/status information to make a table fit.

Target WCAG 2.2 AA: keyboard operation, visible unobscured focus, appropriate labels/status announcements, sufficient contrast, text resize, and reflow. AA target-size requirements include exceptions; use 44px as the product's preferred ordinary touch target, not a claim that AA universally requires it. Verify 200% text resize and narrow reflow, with explicit handling for genuinely two-dimensional data tables. See the [W3C WCAG 2.2 quick reference](https://www.w3.org/WAI/WCAG22/quickref/).

Test light, dark, high-contrast, and custom accent states. Preserve text labels alongside status colour. Add skip-to-content. Check all dialog implementations until consolidated; correct ARIA attributes alone are not sufficient proof of usable keyboard behavior.

## 10. Implementation sequence and acceptance gates

Every task below remains proposed. No checkbox is marked complete by this documentation.

| Phase | Work and dependencies | Definition of done |
|---|---|---|
| 1 · Correct consequential ambiguity | UX08, UX10, UX13–14, UX18, UX20–23, UX38, UX41–42, UX44. Product and backend decisions precede cosmetic simplification. | Blank imports obey the agreed preservation rule; batch rules agree across UI/API/tests; sending is explicit; visible filters apply; pending actions cannot repeat; exam context survives; online workflows have real authoring and persistent start state; teaching/access consequences are honest. |
| 2 · Establish one reference journey | Shared header/toolbar/form/dialog patterns, then enquiry → application → enrollment → student. | Populated desktop and mobile prototype; no duplicate identity entry; one readiness block; required and optional data separated; errors preserve work. |
| 3 · Improve daily academic work | Batch → exam → marksheet → review → published progress; depends on phase 1 contracts. | Context survives the full route chain; score editing is efficient; publication states and report reconciliation are verified. |
| 4 · Standardize imports and scholarship | Shared import stages and issue pattern; Results/Delivery split. | Each import passes its domain-specific edge cases; preview/recipient/send state agree; completion links to actual results. |
| 5 · Simplify reports and administration | Reports, Teachers, Users/access, Forms, Settings, desktop connection. | Clear ownership and terminology; no empty-statistic clutter; section-specific saves; maintenance actions separated from daily work. |
| 6 · Verify the complete experience | Full regression, populated usability study, accessibility and responsive checks. | Evidence recorded per flow and per role; no unresolved critical task blocker; remaining issues have owners and explicit priority. |

### Scope and engineering dependencies

Most hierarchy, copy, layout, navigation, and action-emphasis work is frontend work using existing data. Do not label backend-dependent changes as visual polish. Specifically investigate persistent online version lookup, question editing support, teacher assignment/access separation, consistent batch eligibility, invalid legacy scholarship dates, and any large-list pagination/search required by real data volumes.

One workflow component should own each business action, even if several contextual links open it. Share selection and validation logic rather than maintaining different create/edit forms for the same entity. Migrate the remaining local dialogs and legacy button styling incrementally; avoid a broad rewrite before the reference journey is validated.

Keep existing URLs working through deliberate redirects that preserve meaningful parameters. Do not add fees, attendance, payroll, scheduling engines, parent portals, bulk messaging, or a general dashboard builder to this redesign. The objective is excellence in the capabilities already present.

## 11. How to decide whether each flow is good enough

Each flow needs four separate verdicts: business correctness, interaction completion, visual clarity, and accessibility. An API pass is evidence for the first verdict only. Record pass/fail/blocked/not-tested rather than averaging away a serious defect.

Use realistic fixtures with multiple branches, shared course names, two students with the same name, multiple enrollments, a closed and an archived batch, long names, missing contact details, draft/submitted/published/corrected marks, and scholarship send failures. Keep fixtures outside the live institute.

Run task-based sessions with admissions staff, a teacher, a coordinator, and an administrator. Suggested initial study: at least five participants across these roles. Capture baseline completion time, navigation reversals, help requests, invalid actions, and lost edits before comparing the redesigned flow. Do not invent improvement percentages without a baseline.

| Task | Required correctness | Required experience |
|---|---|---|
| Add enquiry and schedule contact | One person/episode as intended, correct date and activity | Operator sees the next follow-up without opening several sections. |
| Enroll a returning student | Reuses identity, creates correct enrollment, preserves profile | No unnecessary retyping; identity decision and final batch are explicit. |
| Transfer a student | Prior results retained; destination valid | Source/destination/date visible before confirmation. |
| Record and publish marks | Correct scores/statuses; publication controls reports | Teacher/coordinator can identify the next action without reading a tutorial. |
| Correct a published result | Live revision persists until permitted approval | Before/after and pending state are unmistakable. |
| Import imperfect workbook | No silent misassignment or unintended overwrite | Blockers are locatable; corrections persist; outcome counts are credible. |
| Start a published online assessment after reload | Uses existing persistent published version | Student found by name/code; no republish workaround. |
| Send scholarship result | Correct published attachment and recipient | Review and send are one coherent task; failed delivery is recoverable. |
| Compare performance and export | Same scope/data across screen and output | User understands denominator, publication, and partial coverage. |
| Assign teacher and manage access | Teaching and login consequences are correct | Operator can explain what changed before confirming. |
| Restore or recover | Correct isolated target and outcome | Replacement consequences, progress, and failure recovery are clear. |

Release targets: every critical scenario completes with correct persisted data; no lost edits in the tested exit/retry cases; no unintended message or access change; everyday tasks are discoverable without a facilitator; all critical controls work by keyboard; supported viewport/theme checks have recorded evidence. A visually attractive screenshot cannot substitute for these gates.

## 12. Coverage inventory

This inventory prevents omitted screens; the verification report supplies behavioral evidence. Routes are the current routes, not proposed replacements.

| Area | Current surfaces included | Main outcome to validate |
|---|---|---|
| Entry | Bootstrap/setup, recovery codes, login, challenge, recovery, global load/error | Reach the intended authorized workspace. |
| Shell | Sidebar groups/rail/drawer, Jump to, breadcrumbs, sign-out, fallback redirects | Navigate and return without losing scope or edits. |
| Dashboard | `/` | Accurate scoped work queues and empty/stale states. |
| Enquiries | `/students/enquiries`, `/:enquiryId`, `/import`; add/edit/follow-up/close/reopen/convert | Follow up and create one correct application. |
| Admissions | `/students/admissions`, `/new`, `/:admissionId`, `/import`; identity/placement/correction/closure | Complete and enroll with the right identity. |
| Students | `/students`, `/:studentId`; profile/photo/aliases/education/enrollments/transfer/archive/merge/history | Maintain one understandable longitudinal record. |
| Institute and branches | `/institute`, `/institute/branches/:branchId`; offering and batch dialogs | Configure one shared course at valid branches. |
| Courses | `/courses`, `/:courseId`; syllabus, subjects/items, bands, assessment types, form links | Publish coherent academic configuration. |
| Batches | `/batches`, `/:batchId`; edit/move/close/archive, student and teacher tasks | Run the batch while preserving history. |
| Teachers | `/teachers`, `/:teacherId`; creation and course assignment | Manage teaching with explicit account/access implications. |
| Exam register | `/ecr`, `/:batchId`; exam form and marksheet links | Record exams for the intended eligible batches. |
| Exam imports | `/ecr/import`; legacy `/import` and exam-specific redirect | Import safely with preserved context and truthful outcome. |
| Marksheets | `/marksheets`, `/:marksheetId`; creation, scores, details, bands, submit/publish/reject/correct/withdraw | Publish accurate results under the right authority. |
| Online | `/online-assessments`, `/:assessmentId`, `/online-attempts/:attemptId` | Author, publish, start/resume, submit, grade, release. |
| Scholarship | `/scholarship`, `/:examId`, `/:examId/import`, `/:examId/imports/:importId` | Import, publish, preview, send/resend the correct result. |
| Reports | `/cards`, card preview/print/export, `/views`, report filters and levels | Explain published results with honest scope. |
| Access | `/access`, `/:userId`; roles, grants, account changes | Apply and explain correct permissions. |
| Audit | `/audit` | Find and interpret immutable changes. |
| Forms | `/forms`; general/course questions, preview, order, retirement | Collect only relevant information at the right stage. |
| Settings | `/settings`; preferences, policy, curriculum/types, operations, WhatsApp/templates | Configure without mixed ownership or hidden consequences. |
| Desktop | Client connection, host tabs, host operations entry points | Connect/recover with understandable states. |

The implementation team should use this specification together with the verification report. A flow remains unfinished whenever its UI is confusing despite correct APIs, or its polished interface conceals a failing business path.
