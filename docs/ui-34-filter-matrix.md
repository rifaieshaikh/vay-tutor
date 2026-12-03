# UI-34 — Filter / sort / pagination matrix

Engineering evidence and remaining gaps for `docs/modern-ui-task-list.md` UI-34.

## Automated coverage (30 November 2026)

| Scenario | Test | Status |
|---|---|---|
| Students batch / subject / exam_type / attempt filters; enrollment=current; invalid enrollment/date range; card empty reasons; PDF scope labels | `backend/tests/test_m4.py::test_report_filters_reach_the_list_card_and_export` | Pass (existing) |
| Card date/subject filters + owned export | `backend/tests/test_m4.py::test_cleared_score_card_filters_and_owned_export` | Pass (existing) |
| Student directory scope / disjoint grants | `backend/tests/test_mod30.py::test_student_directory_keeps_scope_identity_and_edits` | Pass (existing) |
| Marksheet list: exam_type, status, subject, batch, date window, search, title/date sort, pagination, empty combo | `backend/tests/test_ui34_filter_matrix.py::test_marksheet_list_filters_sort_and_pagination` | Added |
| Student sort ties (equal %), null performance last/segregated, code asc/desc | `backend/tests/test_ui34_filter_matrix.py::test_student_sort_ties_null_performance_and_code_direction` | Added |
| Institute accent API round-trip (supports themed verification fixtures) | `backend/tests/test_ui34_filter_matrix.py::test_institute_accent_round_trip` | Added |
| Dashboard counts match filtered lists | `backend/tests/test_dashboard.py::test_dashboard_counts_match_the_filtered_lists` | Pass (existing) |

Run (requires Mongo available to the app settings):

```bash
cd backend && .venv/bin/python -m pytest tests/test_ui34_filter_matrix.py tests/test_m4.py::test_report_filters_reach_the_list_card_and_export -q
```

Note: on 30 November 2026 this environment had no reachable Mongo replica set (`ServerSelectionTimeoutError`), so the new tests were authored against existing fixtures but not executed here.

## Browser checklist (QA)

For each register with a ContextBar / More filters control, record route, role, fixture, and pass/fail:

1. Apply More filters → URL updates → chips appear → reload keeps state → Back restores prior URL.
2. Cancel discards draft without URL change; Reset clears draft only.
3. Clear filters vs Clear context behave as in `docs/ui-standards.md`.
4. Failed option load shows error + retry (not an empty institute).
5. No-match copy is distinct from empty institute.

Registers: Overview, Students, Marksheets, ECR, Progress cards, Academic views, Batches, Enquiries, Admissions, Teachers, Access, Audit.

## Explicit gaps (UI-34 stays open until closed)

- Full per-route browser matrix with screenshots for every register.
- Export ID/order parity beyond students/card PDF checks already covered.
- Disjoint-grant UI walkthrough on every filtered register (API scope covered for students).
