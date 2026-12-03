# UI-36 — Staff workflow runbook

Staff must execute these timed walks. Engineering prepares fixtures and records targets; developer walkthroughs do **not** close UI-36.

## Roles and fixtures

Prepare before the session (local or staging):

| Role | Permissions needed | Use for |
|---|---|---|
| Admissions staff | enquiry + admission + enroll | Journey A / B |
| Academic staff | marksheet view/upload/publish + batch | Journey C / D |
| Restricted viewer | branch-scoped view only | Wrong-turn / scope checks |

Fixture notes (non-PII labels):

- One branch, two courses, two batches (current + historical enrollment cases).
- At least one enquiry with due follow-up (`follow_up=due` on Overview).
- One draft marksheet and one published marksheet on the same batch.
- Optional: scholarship exam with two entries for WhatsApp send dry-run (no live send required).

Record baseline targets **before** the session (minutes and step counts):

| Journey | Baseline minutes | Baseline steps | Revised target minutes |
|---|---|---|---|
| A Enquiry → admission → enrollment | | | |
| B Direct / returning-student admission | | | |
| C Batch → student → progress card | | | |
| D Marks entry/import → publish → report | | | |

## Journey scripts

### A — Enquiry → admission → enrollment

1. Open Overview → Needs attention / Enquiries due.
2. Add or open enquiry; schedule or record follow-up.
3. Convert to admission; complete required form questions.
4. Enroll into branch/batch; land on student record.
5. Confirm enrollment visible on Students with context filters.

**Recoverable failure:** submit admission with a required field blank; confirm values retained and field error shown.

### B — Direct / returning-student admission

1. Create admission without enquiry.
2. Resolve identity if a similar student exists (merge preview path if offered).
3. Enroll; confirm no duplicate student created incorrectly.

### C — Batch → student → progress

1. Open Batches with ContextBar set.
2. Open batch → student → Progress / card.
3. Change period/batch context; confirm empty reasons vs data.

### D — Marks → publish → report

1. Open Marksheets or ECR; enter or import marks.
2. Publish; open student card / academic view / PDF export with the same filters.
3. Confirm UI counts match export scope labels.

**Recoverable failure:** delete an import history row (confirm dialog); cancel once, then confirm.

## Session record (staff)

| Field | Value |
|---|---|
| Date | |
| Facilitator | |
| Participants / roles | |
| Environment | |
| Journey | A / B / C / D |
| Completion time | |
| Navigation steps | |
| Wrong turns | |
| Assistance needed | |
| Blocking issues | |
| Decision (pass / retest) | |

Attach this sheet to UI-36 evidence. Blocking issues stay open until retested.
