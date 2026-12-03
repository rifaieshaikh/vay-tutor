from __future__ import annotations

import hashlib
import math
import re
from datetime import date, datetime, timezone
from decimal import Decimal
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from app.acl import allows
from app.calculating import (
    _default_band_rows,
    aggregate,
    band_description,
    band_detail,
    dense_ranks,
    display_percentage,
    percentage,
    percentage_change,
    public_bands,
    selected_attempts,
)


async def policy_for(db, institute_id: str, course_id: str | None = None) -> dict:
    policy = await db.policies.find_one({"institute_id": institute_id}, sort=[("version", -1)])
    base = policy or {"version": 1, "bands": _default_band_rows(), "aggregate": "maximum-marks-weighted", "passing_threshold": None}
    if not course_id:
        return base
    course = await db.courses.find_one({"_id": course_id, "institute_id": institute_id})
    if course and course.get("bands"):
        return {**base, "bands": course["bands"]}
    return base


async def policy_for_rows(db, institute_id: str, rows: list[dict], course_id: str | None = None) -> dict:
    """Prefer an explicit course, else the single course shared by these rows."""
    if course_id:
        return await policy_for(db, institute_id, course_id)
    course_ids = {row.get("course_id") for row in rows if row.get("course_id")}
    if len(course_ids) == 1:
        return await policy_for(db, institute_id, next(iter(course_ids)))
    return await policy_for(db, institute_id)


async def hydrate(db, results: list[dict]) -> list[dict]:
    sheet_ids = list({item.get("marksheet_id") for item in results if item.get("marksheet_id")})
    sheets = {}
    if sheet_ids:
        for sheet in await db.marksheets.find({"_id": {"$in": sheet_ids}}).to_list(length=len(sheet_ids)):
            sheets[sheet["_id"]] = sheet
    course_ids = {
        item.get("course_id") or sheets.get(item.get("marksheet_id"), {}).get("course_id")
        for item in results
    }
    course_ids = {item for item in course_ids if item}
    courses = {}
    if course_ids:
        for course in await db.courses.find({"_id": {"$in": list(course_ids)}}).to_list(length=len(course_ids)):
            courses[course["_id"]] = course
    rows = []
    for result in results:
        sheet = sheets.get(result.get("marksheet_id"), {})
        course_id = result.get("course_id") or sheet.get("course_id")
        course = courses.get(course_id) or {}
        row = dict(result)
        row["id"] = result["_id"]
        row["course_id"] = course_id
        row["exam_date"] = result.get("exam_date") or sheet.get("exam_date")
        row["title"] = result.get("title") or sheet.get("title") or sheet.get("status")
        row["assessment_id"] = result.get("assessment_id") or sheet.get("assessment_id")
        row["exam_type"] = result.get("exam_type") or sheet.get("exam_type")
        row["exam_kind"] = result.get("exam_kind") or sheet.get("exam_kind") or ""
        row["exam_id"] = result.get("exam_id") or sheet.get("exam_id") or ""
        row["maximum"] = result.get("maximum") if result.get("maximum") is not None else sheet.get("maximum")
        row["attempt_kind"] = result.get("attempt_kind") or "original"
        row["published"] = sheet.get("status") == "published" or result.get("active") is True
        row["policy_version"] = sheet.get("policy_version")
        row["bands"] = sheet.get("bands")
        row["course_bands"] = course.get("bands")
        rows.append(row)
    return rows


def describe_parts(
    subject_id: str,
    exam_type: str,
    paper_id: str,
    scope: dict | None,
    paper_names: dict[str, str],
    unit_names: dict[str, str],
    kind_labels: dict[str, str],
) -> list[tuple[str, str]]:
    """One row identity and label for each curriculum item on the exam."""
    scope = scope or {}
    kind = str(scope.get("kind") or exam_type or "subject")
    item_ids = [str(item) for item in (scope.get("item_ids") or []) if item]
    if kind == "subject" or (not item_ids and not paper_id and kind in {"", "subject"}):
        return [(f"{subject_id}|subject", "Whole subject")]
    if kind in {"paper", "unit"} and (paper_id or item_ids):
        chosen = item_ids or ([paper_id] if paper_id else [])
        named = [
            (f"{subject_id}|paper|{item}", paper_names.get(item) or unit_names.get(item) or "")
            for item in chosen
        ]
        named = [(key, label) for key, label in named if label]
        if named:
            return named
        return [(f"{subject_id}|paper|{paper_id or kind}", paper_names.get(paper_id) or "Paper")]
    if item_ids:
        named = [
            (f"{subject_id}|{kind}|{item}", unit_names.get(item) or paper_names.get(item) or "")
            for item in item_ids
        ]
        named = [(key, label) for key, label in named if label]
        if named:
            return named
        kind_label = kind_labels.get(kind) or kind.replace("-", " ").title()
        return [(f"{subject_id}|{kind}", kind_label)]
    if paper_id:
        return [(f"{subject_id}|paper|{paper_id}", paper_names.get(paper_id) or "Paper")]
    kind_label = kind_labels.get(kind) or kind.replace("-", " ").title()
    return [(f"{subject_id}|{kind}", kind_label)]


def describe_part(
    subject_id: str,
    exam_type: str,
    paper_id: str,
    scope: dict | None,
    paper_names: dict[str, str],
    unit_names: dict[str, str],
    kind_labels: dict[str, str],
) -> tuple[str, str]:
    """Return the first curriculum item. Several items stay separate in describe_parts."""
    return describe_parts(subject_id, exam_type, paper_id, scope, paper_names, unit_names, kind_labels)[0]


def exam_columns(rows: list[dict], types: list[dict]) -> list[tuple[str, str]]:
    """Exam types that appear on these results, lightest weight first."""
    weights = {item["key"]: item.get("weight") or 99 for item in types}
    labels = {item["key"]: item.get("label") or item["key"] for item in types}
    keys = list({row.get("exam_kind") or "" for row in rows if row.get("exam_kind")})
    keys.sort(key=lambda key: (weights.get(key, 99), (labels.get(key) or key).casefold()))
    columns = [(key, labels.get(key) or key) for key in keys]
    if any(not (row.get("exam_kind") or "") for row in rows):
        columns.append(("", "Exam"))
    return columns


async def attach_parts(db, rows: list[dict]) -> None:
    """Name the subject partition for each result from its exam scope."""
    if not rows:
        return
    from app.academics.curriculum import public_kinds

    exam_ids = list({row.get("exam_id") for row in rows if row.get("exam_id")})
    exams = {}
    if exam_ids:
        for exam in await db.exams.find({"_id": {"$in": exam_ids}}).to_list(length=len(exam_ids)):
            exams[exam["_id"]] = exam
    for row in rows:
        exam = exams.get(row.get("exam_id") or "")
        if exam and not row.get("exam_kind"):
            row["exam_kind"] = exam.get("exam_kind") or ""
    subject_ids = {row.get("subject_id") for row in rows if row.get("subject_id")}
    subject_ids.update(exam.get("subject_id") for exam in exams.values() if exam.get("subject_id"))
    subjects = {}
    if subject_ids:
        found = await db.subjects.find({"_id": {"$in": list(subject_ids)}}).to_list(length=len(subject_ids))
        subjects = {item["_id"]: item for item in found}
    paper_ids = {row.get("paper_id") for row in rows if row.get("paper_id")}
    for exam in exams.values():
        if exam.get("paper_id"):
            paper_ids.add(exam.get("paper_id"))
        for item in (exam.get("scope") or {}).get("item_ids") or []:
            if item:
                paper_ids.add(item)
    paper_names = {}
    if paper_ids:
        found = await db.papers.find({"_id": {"$in": list(paper_ids)}}).to_list(length=len(paper_ids))
        paper_names = {item["_id"]: item.get("name") or "" for item in found}
    institute_id = next((row.get("institute_id") for row in rows if row.get("institute_id")), "")
    institute = await db.institutes.find_one({"_id": institute_id}) if institute_id else None
    kind_labels = {item["key"]: item["label"] for item in public_kinds((institute or {}).get("curriculum_kinds"))}
    for row in rows:
        exam = exams.get(row.get("exam_id") or "") or {}
        subject = subjects.get(row.get("subject_id") or exam.get("subject_id") or "") or {}
        units = {unit.get("id"): unit.get("name") or "" for unit in subject.get("units") or [] if unit.get("id")}
        paper_id = row.get("paper_id") or exam.get("paper_id") or ""
        scope = exam.get("scope") or {}
        parts = describe_parts(
            row.get("subject_id") or "",
            row.get("exam_type") or "",
            paper_id,
            scope,
            paper_names,
            units,
            kind_labels,
        )
        kind = str(scope.get("kind") or row.get("exam_type") or "subject")
        row["part_kind"] = kind
        if kind == "subject":
            row["part_kind_label"] = ""
        else:
            row["part_kind_label"] = kind_labels.get(kind) or kind.replace("-", " ").title()
        row["part_items"] = [{"key": key, "label": label} for key, label in parts]
        row["part_key"] = parts[0][0]
        row["part_label"] = parts[0][1]


def row_policy(row: dict, policy: dict | None) -> dict | None:
    if row.get("bands"):
        return {"bands": row["bands"]}
    if row.get("course_bands"):
        return {"bands": row["course_bands"]}
    return policy


def present(
    row: dict,
    policy: dict,
    rank: int | None,
    batch_rank: int | None,
    top_score=None,
    batch_top_score=None,
) -> dict:
    exact = percentage(row.get("score"), row.get("maximum")) if row.get("status") == "scored" else None
    detail = band_detail(exact, row_policy(row, policy)) if row.get("status") == "scored" else {
        "band": None,
        "band_name": None,
        "band_place": None,
        "band_color": None,
        "needs_attention": False,
    }
    return {
        "id": row["id"],
        "subject_id": row.get("subject_id"),
        "paper_id": row.get("paper_id"),
        "batch_id": row.get("batch_id"),
        "status": row.get("status"),
        "score": row.get("score"),
        "maximum": row.get("maximum"),
        "percentage": display_percentage(exact),
        "band": detail["band"],
        "band_name": detail["band_name"],
        "band_place": detail["band_place"],
        "band_color": detail.get("band_color"),
        "needs_attention": bool(detail.get("needs_attention")),
        "rank": rank,
        "batch_rank": batch_rank,
        "rank_label": "Cohort rank" if rank is not None else None,
        "top_score": top_score,
        "batch_top_score": batch_top_score,
        "exam_date": row.get("exam_date"),
        "title": row.get("title"),
        "exam_type": row.get("exam_type"),
        "exam_kind": row.get("exam_kind") or "",
        "part_key": row.get("part_key") or "",
        "part_label": row.get("part_label") or "",
        "part_kind": row.get("part_kind") or "",
        "part_kind_label": row.get("part_kind_label") or "",
        "part_items": row.get("part_items") or [{"key": row.get("part_key") or "", "label": row.get("part_label") or "Whole subject"}],
        "attempt": row.get("attempt_kind") or "original",
        "assessment_id": row.get("assessment_id"),
        "marksheet_id": row.get("marksheet_id"),
        "included_in_total": row.get("counts_in_aggregate") is not False and row.get("status") != "exempt",
    }


def comparisons(rows: list[dict], outside: list[dict] | None = None) -> list[dict]:
    outside = outside or []
    included = {row["id"] for row in rows}
    grouped: dict[str, list[dict]] = {}
    for row in list(rows) + list(outside):
        key = row.get("assessment_id") or row["id"]
        grouped.setdefault(key, []).append(row)
    items = []
    for group in grouped.values():
        ordered = sorted(group, key=lambda item: (str(item.get("exam_date") or ""), item.get("revision") or 0))
        if len(ordered) < 2 or ordered[-1]["id"] not in included:
            continue
        items.append(
            {
                "title": ordered[-1].get("title"),
                "original_percentage": display_percentage(percentage(ordered[0].get("score"), ordered[0].get("maximum"))),
                "latest_percentage": display_percentage(percentage(ordered[-1].get("score"), ordered[-1].get("maximum"))),
                "change": percentage_change(ordered[0], ordered[-1]),
                "baseline_outside_period": ordered[0]["id"] not in included,
                "batch_id": ordered[-1].get("batch_id"),
                "exam_kind": ordered[-1].get("exam_kind") or "",
            }
        )
    return items


def ranks_for(row: dict, siblings: list[dict]) -> tuple[int | None, int | None]:
    if row.get("status") != "scored":
        return None, None
    cohort = dense_ranks(siblings)
    same_batch = [item for item in siblings if item.get("batch_id") == row.get("batch_id")]
    batch = dense_ranks(same_batch)
    combined = cohort.get(row["id"])
    per_batch = batch.get(row["id"]) if len({item.get("batch_id") for item in siblings}) > 1 else None
    return combined, per_batch


def _highest_score(rows: list[dict]):
    chosen = None
    best = None
    for item in rows:
        if item.get("status") != "scored" or item.get("score") is None:
            continue
        value = Decimal(str(item["score"]))
        if best is None or value > best:
            best = value
            chosen = item
    return None if chosen is None else chosen.get("score")


def tops_for(siblings: list[dict], batch_id: str | None):
    """Highest scored mark on the exam, and within one batch when the exam is shared."""
    exam = _highest_score(siblings)
    if exam is None:
        return None, None
    batch = None
    if len({item.get("batch_id") for item in siblings}) > 1:
        batch = _highest_score([item for item in siblings if item.get("batch_id") == batch_id])
    return exam, batch


def matches(row: dict, filters: dict) -> bool:
    for field in ("branch_id", "course_id", "batch_id", "subject_id", "paper_id", "exam_type"):
        if filters.get(field) and row.get(field) != filters[field]:
            return False
    exam_date = str(row.get("exam_date") or "")
    if filters.get("exam_date") and exam_date != filters["exam_date"]:
        return False
    if filters.get("exam_date_from") and exam_date < filters["exam_date_from"]:
        return False
    if filters.get("exam_date_to") and (not exam_date or exam_date > filters["exam_date_to"]):
        return False
    attempt = filters.get("attempt")
    if attempt in {"original", "retest"} and (row.get("attempt_kind") or "original") != attempt:
        return False
    return True


def view_sections(level: str, rows: list[dict], enrollments: list[dict], names: dict[str, str], policy: dict | None = None) -> list[dict]:
    key = {
        "institute": "branch_id",
        "branch": "course_id",
        "course": "batch_id",
        "batch": "subject_id",
        "subject": "paper_id",
        "paper": "assessment_id",
    }[level]
    grouped: dict[str, list[dict]] = {}
    for row in selected_attempts(rows):
        grouped.setdefault(row.get(key) or "", []).append(row)
    sections = []
    for section_id, section_rows in grouped.items():
        people = {row.get("student_id") for row in section_rows if row.get("student_id")}
        summary = aggregate(section_rows, policy)
        sections.append(
            {
                "id": section_id,
                "label": names.get(section_id) or section_id or "Unassigned",
                "students": len(people),
                "results": len(section_rows),
                "percentage": summary["percentage"],
                "band": summary["band"],
                "band_name": summary.get("band_name"),
                "band_place": summary.get("band_place"),
                "band_color": summary.get("band_color"),
                "coverage": f"{summary['scored']}/{summary['expected']}" if summary["expected"] else "0/0",
                "missing": summary["missing"],
                "absent": summary["absent"],
                "exempt": summary["exempt"],
                "total": summary["total"],
                "expected": summary["expected"],
                "scored": summary["scored"],
                "marksheet_ids": sorted({row["marksheet_id"] for row in section_rows if row.get("marksheet_id")}),
            }
        )
    if level == "batch":
        listed = {item["student_id"] for item in enrollments}
        for section in sections:
            section["listed_students"] = len(listed)
    return sections


async def names_for(db, rows: list[dict]) -> dict[str, str]:
    names = {}
    for collection, field in (
        ("branches", "branch_id"),
        ("courses", "course_id"),
        ("batches", "batch_id"),
        ("subjects", "subject_id"),
        ("papers", "paper_id"),
        ("assessments", "assessment_id"),
    ):
        ids = list({row.get(field) for row in rows if row.get(field)})
        if not ids:
            continue
        for item in await db[collection].find({"_id": {"$in": ids}}).to_list(length=len(ids)):
            names[item["_id"]] = item.get("name") or item.get("title") or (f"Paper {item['number']}" if item.get("number") is not None else item["_id"])
    return names


def authorized(rows: list[dict], grants: list[dict], action: str) -> list[dict]:
    visible = []
    for row in rows:
        resource = {
            "institute_id": row.get("institute_id"),
            "branch_id": row.get("branch_id"),
            "course_id": row.get("course_id"),
            "batch_id": row.get("batch_id"),
            "subject_id": row.get("subject_id"),
            "paper_id": row.get("paper_id"),
        }
        if allows(grants, action, resource):
            visible.append(row)
    return visible


def participation_summary(rows: list[dict], eligible_by_batch: dict[str, set[str]]) -> dict:
    """One opportunity per confirmed eligible student and assessment. Exemptions stay out of the denominator."""
    cohorts: dict[tuple, dict] = {}
    for row in selected_attempts(rows):
        batch_id = row.get("batch_id") or ""
        if batch_id not in eligible_by_batch:
            continue
        assessment = row.get("assessment_id") or row.get("marksheet_id") or row.get("id")
        cohorts.setdefault((assessment, batch_id), {})[row.get("student_id")] = row.get("status")
    scored = absent = exempt = 0
    for (_assessment, batch_id), statuses in cohorts.items():
        for student_id in eligible_by_batch[batch_id]:
            status = statuses.get(student_id)
            if status == "exempt":
                exempt += 1
            elif status == "scored":
                scored += 1
            else:
                # Blank, missing, and marked absent all count as absent.
                absent += 1
    expected = scored + absent
    ratio = round(scored / expected, 4) if expected else None
    return {
        "participation": ratio,
        "participation_scored": scored,
        "participation_expected": expected,
        "participation_missing": 0,
        "participation_absent": absent,
        "participation_exempt": exempt,
        "participation_basis": "confirmed eligible students for each assessment in this report",
    }


SECTION_FIELD = {
    "institute": "course_id",
    "branch": "course_id",
    "course": "batch_id",
    "batch": "subject_id",
    "subject": "paper_id",
    "paper": "assessment_id",
}


def _ranked_students(by_student: dict[str, list[dict]], policy: dict, limit: int) -> tuple[list[dict], int]:
    items = []
    for student_id, student_rows in by_student.items():
        if not student_id:
            continue
        summary = aggregate(student_rows, policy)
        if summary.get("percentage") is None:
            continue
        items.append(
            {
                "student_id": student_id,
                "percentage": summary["percentage"],
                "band": summary["band"],
                "band_name": summary.get("band_name"),
                "band_place": summary.get("band_place"),
                "band_color": summary.get("band_color"),
                "scored": summary["scored"],
                "expected": summary["expected"],
            }
        )
    items.sort(key=lambda item: (-item["percentage"], item["student_id"]))
    return items[:limit], len(items)


def student_boards(level: str, rows: list[dict], policy: dict, names: dict[str, str], limit: int = 20, attention_page: int = 1) -> dict:
    """Highest students, and danger results grouped by the next academic step."""
    field = SECTION_FIELD[level]
    chosen = selected_attempts(rows)
    grouped: dict[str, dict[str, list[dict]]] = {}
    section_of = {row.get("id"): (row.get(field) or "") for row in rows}
    for row in chosen:
        section = section_of.get(row.get("id"), "")
        grouped.setdefault(section, {}).setdefault(row.get("student_id") or "", []).append(row)
    danger_by_section: dict[str, list[dict]] = {}
    for item in attention(rows, policy):
        danger_by_section.setdefault(section_of.get(item["id"], ""), []).append(item)
    boards = []
    for section_id in set(grouped) | set(danger_by_section):
        shown, total = _ranked_students(grouped.get(section_id, {}), policy, limit)
        danger_items = danger_by_section.get(section_id, [])
        pages = max(1, (len(danger_items) + limit - 1) // limit) if danger_items else 1
        current = min(max(attention_page, 1), pages)
        boards.append(
            {
                "id": section_id,
                "label": names.get(section_id) or section_id or "Unassigned",
                "top_students": shown,
                "top_student_count": total,
                "attention": danger_items,
                "attention_result_count": len(danger_items),
                "attention_student_count": len({item.get("student_id") for item in danger_items if item.get("student_id")}),
                "attention_page": current,
                "attention_pages": pages,
            }
        )
    boards = [item for item in boards if item["top_student_count"] or item["attention_result_count"]]
    boards.sort(key=lambda item: item["label"])
    return {"top_students": [], "top_student_count": 0, "boards": boards}


def attention(rows: list[dict], policy: dict) -> list[dict]:
    items = []
    for row in rows:
        if row.get("status") != "scored":
            continue
        exact = percentage(row.get("score"), row.get("maximum"))
        detail = band_detail(exact, row_policy(row, policy))
        if not detail.get("needs_attention"):
            continue
        items.append(
            {
                "id": row["id"],
                "student_id": row.get("student_id"),
                "title": row.get("title"),
                "score": row.get("score"),
                "maximum": row.get("maximum"),
                "percentage": display_percentage(exact),
                "band": detail["band"],
                "band_name": detail["band_name"],
                "band_place": detail["band_place"],
                "band_color": detail.get("band_color"),
                "needs_attention": True,
                "exam_kind": row.get("exam_kind") or "",
                "subject_id": row.get("subject_id"),
                "paper_id": row.get("paper_id"),
                "part_key": row.get("part_key") or "",
                "part_label": row.get("part_label") or "",
                "part_kind": row.get("part_kind") or "",
                "part_kind_label": row.get("part_kind_label") or "",
                "part_items": row.get("part_items") or [],
                "exam_date": row.get("exam_date"),
                "marksheet_id": row.get("marksheet_id"),
            }
        )
    items.sort(key=lambda item: (item["percentage"] is None, item["percentage"] if item["percentage"] is not None else 0, item.get("title") or ""))
    return items


def rank_page(rows: list[dict], page: int, size: int = 20) -> dict:
    scored = [row for row in rows if row.get("status") == "scored" and row.get("score") is not None]
    places = dense_ranks(scored)
    ordered = sorted(scored, key=lambda row: (places.get(row["id"], 10**6), str(row.get("title") or "")))
    start = max(page - 1, 0) * size
    pages = max(1, (len(ordered) + size - 1) // size) if ordered else 1
    return {
        "page": page,
        "pages": pages,
        "items": [
            {
                "id": row["id"],
                "title": row.get("title"),
                "score": row.get("score"),
                "maximum": row.get("maximum"),
                "rank": places.get(row["id"]),
            }
            for row in ordered[start : start + size]
        ],
    }


_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_ILLEGAL_FILENAME = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')


def export_filename(
    kind: str,
    *,
    student_name: str = "",
    student_code: str = "",
    batch_name: str = "",
    on: date | None = None,
) -> str:
    extension = "xlsx" if kind == "report_xlsx" else "pdf"
    name = " ".join(student_name.split())
    code = " ".join(student_code.split())
    batch = " ".join(batch_name.split())
    if name or code:
        parts = [name, code]
        if batch:
            parts.append(batch)
        parts.append("progress card")
        stem = " ".join(part for part in parts if part)
    else:
        stamp = (on or datetime.now(timezone.utc).date()).isoformat()
        stem = f"Progress cards {stamp}"
    stem = _ILLEGAL_FILENAME.sub(" ", stem)
    stem = re.sub(r"\s+", " ", stem).strip(" .")
    stem = stem[:120].rstrip(" .") or "Progress card"
    return f"{stem}.{extension}"


def _format_date(value) -> str:
    text = str(value or "")
    parts = text.split("-")
    if len(parts) != 3:
        return text or "-"
    try:
        label = _MONTHS[int(parts[1]) - 1]
        return f"{int(parts[2])} {label} {parts[0]}"
    except (ValueError, IndexError):
        return text


def _percent(value) -> str:
    if value is None:
        return "-"
    return f"{float(value):.2f}%"


def _signed(value) -> str:
    if value is None:
        return "-"
    number = float(value)
    sign = "+" if number > 0 else ""
    return f"{sign}{number:.2f}"


def _plain_number(value) -> str:
    if value is None:
        return "-"
    number = float(value)
    if number.is_integer():
        return str(int(number))
    return f"{number:.2f}"


def _status_label(status: str | None) -> str:
    labels = {"missing": "Absent", "absent": "Absent", "exempt": "Joined after exam", "scored": "Scored"}
    return labels.get(status or "", status or "-")


def _mark_text(row: dict) -> str:
    if row.get("status") == "scored":
        return f"{_plain_number(row.get('score'))} of {_plain_number(row.get('maximum'))}"
    return _status_label(row.get("status"))


def _rank_text(row: dict) -> str:
    rank = row.get("rank")
    batch_rank = row.get("batch_rank")
    if rank is None and batch_rank is None:
        return "-"
    if rank is not None and batch_rank is not None:
        return f"{rank} | batch {batch_rank}"
    return str(rank if rank is not None else batch_rank)


def _batch_rank_text(row: dict) -> str:
    value = row.get("batch_rank")
    if value is None:
        value = row.get("rank")
    return "-" if value is None else str(value)


def _exam_rank_text(row: dict) -> str:
    value = row.get("rank")
    return "-" if value is None else str(value)


def _exam_top_text(row: dict) -> str:
    top = row.get("top_score")
    if top is None:
        return "-"
    return _mark_pair(top, row.get("maximum"))


def _top_text(row: dict) -> str:
    top = row.get("top_score")
    batch = row.get("batch_top_score")
    if top is None and batch is None:
        return "-"
    maximum = row.get("maximum")
    text = _mark_pair(top, maximum) if top is not None else "-"
    if batch is not None:
        text = f"{text} | batch {_mark_pair(batch, maximum)}"
    return text


def _mark_pair(score, maximum) -> str:
    return f"{_plain_number(score)} of {_plain_number(maximum)}"


def _context_name(mapping: dict, rows: list[dict], scope: dict, field: str) -> str:
    if scope.get(field):
        return mapping.get(scope[field]) or ""
    found = []
    for row in rows:
        label = mapping.get(row.get(field) or "")
        if label and label not in found:
            found.append(label)
    if len(found) == 1:
        return found[0]
    return ""


async def _name_map(db, collection: str, ids: set) -> dict[str, str]:
    values = [item for item in ids if item]
    found = {}
    if not values:
        return found
    for document in await db[collection].find({"_id": {"$in": values}}).to_list(length=len(values)):
        found[document["_id"]] = document.get("name") or ""
    return found


async def progress_document(
    db,
    institute_id: str,
    rows: list[dict],
    policy: dict,
    card: dict,
    scope: dict,
    kind: str,
    cohort: list[dict] | None = None,
) -> dict:
    published = [row for row in rows if row.get("published")]
    siblings = [row for row in (cohort if cohort is not None else rows) if row.get("published")]
    by_sheet: dict[str, list[dict]] = {}
    for row in siblings:
        by_sheet.setdefault(row.get("marksheet_id") or row.get("id"), []).append(row)
    prepared = []
    for row in published:
        item = dict(row)
        group = by_sheet.get(row.get("marksheet_id") or row.get("id"), [row])
        rank, batch_rank = ranks_for(item, group)
        top_score, batch_top_score = tops_for(group, item.get("batch_id"))
        item["rank"] = rank
        item["batch_rank"] = batch_rank
        item["top_score"] = top_score
        item["batch_top_score"] = batch_top_score
        prepared.append(item)

    student_ids = list({row.get("student_id") for row in prepared if row.get("student_id")})
    if card.get("student_id") and card["student_id"] not in student_ids:
        student_ids.append(card["student_id"])
    people = {}
    if student_ids:
        for student in await db.students.find({"_id": {"$in": student_ids}}).to_list(length=len(student_ids)):
            people[student["_id"]] = student
    enrollments = []
    if card.get("student_id"):
        enrollments = await db.enrollments.find(
            {"student_id": card["student_id"], "institute_id": institute_id}
        ).to_list(length=50)
    sources = list(prepared) + list(enrollments) + [scope]
    names = {
        "branch": await _name_map(db, "branches", {item.get("branch_id") for item in sources}),
        "course": await _name_map(db, "courses", {item.get("course_id") for item in sources}),
        "batch": await _name_map(db, "batches", {item.get("batch_id") for item in sources}),
        "subject": await _name_map(db, "subjects", {item.get("subject_id") for item in prepared}),
        "paper": await _name_map(db, "papers", {item.get("paper_id") for item in prepared}),
    }
    await attach_parts(db, prepared)
    from app.academics.curriculum import public_exam_types
    from app.assessments.online import institute_course_exam_types

    exam_types = await institute_course_exam_types(db, institute_id)
    if not exam_types:
        institute = await db.institutes.find_one({"_id": institute_id})
        exam_types = public_exam_types((institute or {}).get("exam_types"))
    columns = exam_columns(prepared, exam_types)
    exam_labels = {key: label for key, label in columns}
    part_headings = {item["key"]: item.get("part_heading") or "Part" for item in exam_types}
    grouped: dict[str, list[dict]] = {}
    for row in prepared:
        grouped.setdefault(row.get("student_id") or "", []).append(row)
    ordered_ids = sorted(
        student_ids,
        key=lambda student_id: (
            (people.get(student_id, {}).get("display_name") or "").casefold(),
            people.get(student_id, {}).get("student_code") or "",
        ),
    )
    students = []
    for student_id in ordered_ids:
        person = people.get(student_id, {})
        student_rows = grouped.get(student_id, [])
        identity_rows = student_rows or [
            item for item in enrollments if item.get("student_id") in {student_id, None} or card.get("student_id") == student_id
        ]
        students.append(_student_block(person, student_rows, identity_rows, names, policy, scope, columns, exam_labels, part_headings))
    single = bool(card.get("student_id")) or len(students) == 1
    focus = students[0] if single and students else None
    now = datetime.now(timezone.utc).date()
    filename = export_filename(
        kind,
        student_name=(focus or {}).get("name") or "",
        student_code=(focus or {}).get("code") or "",
        batch_name=(focus or {}).get("batch") or "",
        on=now,
    )
    start = card.get("exam_date_from") or ""
    end = card.get("exam_date_to") or ""
    period = ""
    if start or end:
        period = f"{_format_date(start) if start else 'Start'} to {_format_date(end) if end else 'today'}"
    context = []
    if card.get("exam_type"):
        context.append(f"Exam type {card['exam_type']}")
    if card.get("attempt"):
        context.append(f"Attempt {card['attempt'].capitalize()}")
    if scope.get("subject_id"):
        context.append(f"Subject {names['subject'].get(scope['subject_id']) or 'Subject'}")
    if scope.get("paper_id"):
        context.append(f"Paper {names['paper'].get(scope['paper_id']) or 'Paper'}")
    notes = [
        f"Policy version {policy.get('version', 1)}.",
        "Authorized subjects only. Drafts are excluded.",
        "One active revision is included.",
        "The total uses the latest published attempt, weighted by each maximum.",
    ]
    band_key = []
    for item in public_bands(policy.get("bands")):
        description = item.get("description") or band_description(item.get("key")) or band_description(item.get("name"))
        band_key.append(
            {
                "key": item.get("key"),
                "name": item["name"],
                "phrase": item.get("phrase"),
                "description": description or "",
                "color": item.get("color"),
            }
        )
        if description:
            notes.append(f"{item['name']} — {description}")
        elif item.get("phrase"):
            notes.append(f"{item['name']}: {item['phrase']}.")
    # Header prefers the branch (e.g. IAM-Tirur) over the short institute code.
    header_name = ""
    if focus and focus.get("branch"):
        header_name = focus["branch"]
    elif scope.get("branch_id"):
        header_name = names["branch"].get(scope["branch_id"]) or ""
    if not header_name:
        header_name = (institute or {}).get("name") or ""
    return {
        "filename": filename,
        "title": "Progress card" if single and focus else "Progress cards",
        "institute": header_name,
        "generated": _format_date(now.isoformat()),
        "single": bool(single and focus),
        "period": period,
        "context": context,
        "notes": notes,
        "band_key": band_key,
        "students": students,
        "subject_headers": list(_FLAT_SUBJECT_HEADERS),
        "footer_motto": "Learn, Grow and Succeed...it's your Choice",
    }


def _part_heading_for_rows(rows: list[dict], configured: str | None = None) -> str:
    """Column name is the sub part type used by this exam type (one kind per type)."""
    labels = []
    for row in rows:
        label = (row.get("part_kind_label") or "").strip()
        kind = row.get("part_kind") or ""
        if label and kind and kind != "subject":
            labels.append(label)
    unique = list(dict.fromkeys(labels))
    if len(unique) == 1:
        return unique[0]
    return (configured or "").strip() or "Part"


def _display_part_label(part_label: str, title: str) -> str:
    label = (part_label or "Whole subject").strip() or "Whole subject"
    title = (title or "").strip()
    if title and label.casefold() != title.casefold() and label.casefold() != "whole subject":
        return label
    return title or label


def _exam_rows(rows: list[dict], names: dict, policy: dict) -> list[list[str]]:
    """Match the progress-card UI table: Subject, sub part type, Mark, Percentage, Band, ranks.

    Combined sub parts stay on one exam row (stacked labels) so the shared mark sits
    beside the middle of that list instead of leaving blank or dashed continuation rows.
    """
    ordered = sorted(
        rows,
        key=lambda row: (
            (names["subject"].get(row.get("subject_id") or "") or "Subject").casefold(),
            str(row.get("exam_date") or ""),
            (row.get("title") or "").casefold(),
            str(row.get("id") or ""),
        ),
    )
    table = []
    seen_subject = None
    for row in ordered:
        shown = present(row, policy, row.get("rank"), row.get("batch_rank"), row.get("top_score"), row.get("batch_top_score"))
        items = sorted(
            row.get("part_items") or [{"key": row.get("part_key") or "", "label": row.get("part_label") or "Whole subject"}],
            key=lambda item: (0 if item.get("label") == "Whole subject" else 1, (item.get("label") or "").casefold()),
        )
        subject_id = row.get("subject_id") or ""
        subject_name = names["subject"].get(subject_id) or "Subject"
        percentage = _percent(shown["percentage"]) if shown.get("status") == "scored" else "-"
        mark = _mark_text(shown)
        if row.get("previous_score") is not None:
            mark = f"{mark} (previous {_plain_number(row.get('previous_score'))})"
        title = (row.get("title") or "").strip()
        labels = [_display_part_label(item.get("label") or "Whole subject", title) for item in items]
        display_part = "\n".join(dict.fromkeys(labels)) if labels else (title or "Whole subject")
        show_subject = "" if subject_id == seen_subject else subject_name
        seen_subject = subject_id
        table.append(
            [
                show_subject,
                display_part,
                mark,
                percentage,
                shown.get("band_name") or _status_label(shown.get("status")),
                _batch_rank_text(shown),
                _exam_rank_text(shown),
                _exam_top_text(shown),
            ]
        )
    return table


def _section_stats(summary: dict) -> dict:
    return {
        "performance": _percent(summary.get("percentage")),
        "band": summary.get("band_name") or "-",
        "scored": f"{summary.get('scored', 0)} of {summary.get('expected', 0)}",
        "missing": str(summary.get("missing", 0)),
        "absent": str(summary.get("absent", 0)),
        "exempt": str(summary.get("exempt", 0)),
    }


def _student_block(
    person: dict,
    rows: list[dict],
    identity_rows: list[dict],
    names: dict,
    policy: dict,
    scope: dict,
    columns: list[tuple[str, str]] | None = None,
    exam_labels: dict | None = None,
    part_headings: dict | None = None,
) -> dict:
    summary = aggregate(rows, policy) if rows else {
        "percentage": None,
        "band_name": None,
        "scored": 0,
        "expected": 0,
        "total": 0,
        "missing": 0,
        "absent": 0,
        "exempt": 0,
    }
    columns = columns or []
    exam_labels = exam_labels or {}
    part_headings = part_headings or {}
    exams = []
    corrections = []
    for row in rows:
        shown = present(row, policy, row.get("rank"), row.get("batch_rank"), row.get("top_score"), row.get("batch_top_score"))
        mark = _mark_text(shown)
        if row.get("previous_score") is not None:
            mark = f"{mark} (previous {_plain_number(row.get('previous_score'))})"
        title = shown.get("title") or "Result"
        subject = names["subject"].get(shown.get("subject_id") or "")
        part = shown.get("part_label") or ""
        kind = exam_labels.get(shown.get("exam_kind") or "")
        detail_bits = [bit for bit in (subject, part, kind) if bit and bit.casefold() not in title.casefold()]
        if shown.get("attempt") == "retest":
            detail_bits.append("Retest")
        if shown.get("included_in_total") is False:
            detail_bits.append("kept out")
        display_title = title if not detail_bits else f"{title}\n{' · '.join(detail_bits)}"
        flat_title = " - ".join([title, *detail_bits]) if detail_bits else title
        if row.get("previous_score") is not None:
            corrections.append(f"{flat_title}: previous score {_plain_number(row.get('previous_score'))}")
        exams.append(
            {
                "date": str(shown.get("exam_date") or ""),
                "title": flat_title,
                "display_title": display_title,
                "cells": [
                    _format_date(shown.get("exam_date")),
                    flat_title,
                    _percent(shown["percentage"]) if shown.get("status") == "scored" else _status_label(shown.get("status")),
                    mark,
                    shown.get("band_name") or _status_label(shown.get("status")),
                    _rank_text(shown),
                    _top_text(shown),
                ],
                "percentage": shown.get("percentage"),
                "place": shown.get("band_place"),
                "needs_attention": shown.get("needs_attention"),
                "status": shown.get("status"),
            }
        )
    exams.sort(key=lambda item: item["title"].casefold())
    exams.sort(key=lambda item: item["date"] or "0000", reverse=True)
    gaps = [
        [item.get("display_title") or item["title"], "Absent"]
        for item in exams
        if item["status"] in {"missing", "absent"}
    ]
    retests = []
    retests_by_kind: dict[str, list] = {}
    for item in comparisons(rows):
        basis = (
            "Original is outside this period and is not in the total"
            if item.get("baseline_outside_period")
            else "Both attempts are in this report"
        )
        line = [
            item.get("title") or "Result",
            _percent(item.get("original_percentage")),
            _percent(item.get("latest_percentage")),
            _signed(item.get("change")),
            basis,
        ]
        retests.append(line)
        retests_by_kind.setdefault(item.get("exam_kind") or "", []).append(line)
    exam_sections = []
    attention_sections = []
    subjects = []
    for key, label in columns:
        subset = [row for row in rows if (row.get("exam_kind") or "") == key]
        kind_summary = aggregate(subset, policy) if subset else {
            "percentage": None,
            "band_name": None,
            "scored": 0,
            "expected": 0,
            "total": 0,
            "missing": 0,
            "absent": 0,
            "exempt": 0,
        }
        by_subject: dict[str, list] = {}
        for row in subset:
            by_subject.setdefault(row.get("subject_id") or "", []).append(row)
        subject_band_rows = []
        for subject_id, subject_rows in by_subject.items():
            detail = aggregate(subject_rows, policy)
            subject_band_rows.append(
                [
                    names["subject"].get(subject_id) or "Subject",
                    _percent(detail.get("percentage")),
                    detail.get("band_name") or "-",
                ]
            )
        subject_band_rows.sort(key=lambda item: (item[0] or "").casefold())
        section_rows = _exam_rows(subset, names, policy)
        heading = _part_heading_for_rows(subset, part_headings.get(key))
        headers = _section_headers(heading)
        if section_rows:
            exam_sections.append(
                {
                    "label": label,
                    "part_heading": heading,
                    "headers": headers,
                    "rows": section_rows,
                    "retests": retests_by_kind.get(key) or [],
                    "subject_bands": subject_band_rows,
                    **_section_stats(kind_summary),
                }
            )
            carried = ""
            for item in section_rows:
                carried = item[0] or carried
                subjects.append([label, carried, *item[1:]])
        flagged = [
            row
            for row in subset
            if row.get("status") == "scored"
            and present(
                row,
                policy,
                row.get("rank"),
                row.get("batch_rank"),
                row.get("top_score"),
                row.get("batch_top_score"),
            ).get("needs_attention")
        ]
        attention_rows = _exam_rows(flagged, names, policy)
        if attention_rows:
            attention_sections.append(
                {
                    "label": label,
                    "part_heading": heading,
                    "headers": headers,
                    "rows": attention_rows,
                }
            )
    return {
        "name": person.get("display_name") or "Student",
        "code": person.get("student_code") or "",
        "branch": _context_name(names["branch"], identity_rows, scope, "branch_id"),
        "course": _context_name(names["course"], identity_rows, scope, "course_id"),
        "batch": _context_name(names["batch"], identity_rows, scope, "batch_id"),
        "performance": _percent(summary.get("percentage")),
        "band": summary.get("band_name") or "-",
        "scored": f"{summary.get('scored', 0)} of {summary.get('expected', 0)}",
        "missing": str(summary.get("missing", 0)),
        "absent": str(summary.get("absent", 0)),
        "exempt": str(summary.get("exempt", 0)),
        "subject_headers": list(_FLAT_SUBJECT_HEADERS),
        "subjects": subjects,
        "exam_sections": exam_sections,
        "exams": [item["cells"] for item in exams],
        "retests": retests,
        "attention_sections": attention_sections,
        "gaps": gaps,
        "corrections": corrections,
    }


def export_bytes(kind: str, report: dict) -> tuple[bytes, str]:
    filename = report.get("filename") or export_filename(kind)
    if kind == "report_xlsx":
        return _workbook(report), filename
    return _pdf_document(report), filename


_PAGE_W = 595
_PAGE_H = 842
_MARGIN_X = 40
_MARGIN_TOP = 78
_MARGIN_BOTTOM = 40
_CONTENT_W = _PAGE_W - _MARGIN_X * 2
_TEAL = (0.059, 0.431, 0.420)
_INK = (0.110, 0.141, 0.188)
_MUTED = (0.322, 0.400, 0.369)
_WHITE = (1, 1, 1)
_ZEBRA = (0.957, 0.969, 0.965)
_BAND_ORDER = ("emerging", "progressing", "developing", "proficient", "outstanding")
_SECTION_VALUE_HEADERS = ["Mark", "Percentage", "Band", "Batch Rank", "Exam Rank", "Exam Top Mark"]
_FLAT_SUBJECT_HEADERS = ["Exam type", "Subject", "Part", *_SECTION_VALUE_HEADERS]
_SUBJECT_HEADERS = ["Subject", "Paper", "Performance", "Results", "Band"]
_HEADER_BREAKS = {
    "Percentage": ["%"],
    "Batch Rank": ["Batch", "Rank"],
    "Exam Rank": ["Exam", "Rank"],
    "Exam Top Mark": ["Exam", "Top"],
}
# Shared band palette (same hex family as UI DEFAULT_BANDS / PALETTE).
_BAND_HEX = {
    "emerging": "#d6453d",
    "progressing": "#e07a2f",
    "developing": "#e6b325",
    "proficient": "#8fce6a",
    "outstanding": "#1b7f4a",
    "danger": "#d6453d",
    "fifty-fifty": "#e07a2f",
    "safe": "#1b7f4a",
}


def _section_headers(part_heading: str) -> list[str]:
    return ["Subject", part_heading or "Part", *_SECTION_VALUE_HEADERS]


_SUBJECT_WIDTHS = [150, 110, 85, 80, 90]


def _section_widths(headers: list[str]) -> list[int]:
    """Portrait UI-matching table: keep Part wide enough for ~50 wrapped characters."""
    part_min = 155
    subject_min = 62
    minimums = {
        "Mark": 54,
        "Percentage": 40,
        "Band": 66,
        "Batch Rank": 34,
        "Exam Rank": 32,
        "Exam Top Mark": 48,
    }
    if len(headers) <= 2:
        return _grid_widths(len(headers))
    values = [minimums.get(header, 40) for header in headers[2:]]
    remaining = _CONTENT_W - sum(values)
    if remaining < subject_min + part_min:
        overflow = subject_min + part_min - remaining
        shrinkable = list(range(len(values)))
        while overflow > 0 and shrinkable:
            index = shrinkable.pop(0)
            floor = 28
            cut = min(overflow, max(0, values[index] - floor))
            values[index] -= cut
            overflow -= cut
        remaining = _CONTENT_W - sum(values)
    part = min(max(part_min, int(remaining * 0.7)), remaining - subject_min)
    subject = remaining - part
    return [subject, part, *values]


def _hex_rgb(value: str) -> tuple[float, float, float] | None:
    text = str(value or "").strip()
    if not text.startswith("#") or len(text) != 7:
        return None
    try:
        return (
            int(text[1:3], 16) / 255.0,
            int(text[3:5], 16) / 255.0,
            int(text[5:7], 16) / 255.0,
        )
    except ValueError:
        return None


def _band_hex(label: str | None, configured: str | None = None, colors: dict[str, str] | None = None) -> str | None:
    """Prefer configured course/policy color, then name lookup, then default palette."""
    if configured and _hex_rgb(configured):
        return configured
    folded = " ".join(str(label or "").casefold().split())
    if not folded:
        return None
    if colors:
        for key in (folded, folded.replace(" ", "-"), str(label or "").strip()):
            value = colors.get(key) if key else None
            if value and _hex_rgb(value):
                return value
    return _BAND_HEX.get(folded) or _BAND_HEX.get(folded.replace(" ", "-"))


def _band_colors_from_items(items: list | None) -> dict[str, str]:
    """Map band key/name → configured hex from policy/course band rows."""
    mapping: dict[str, str] = {}
    for item in items or []:
        color = item.get("color") if isinstance(item, dict) else None
        if not color or not _hex_rgb(str(color)):
            continue
        hex_color = str(color)
        for raw in (item.get("key"), item.get("name")):
            text = " ".join(str(raw or "").casefold().split())
            if text:
                mapping[text] = hex_color
                mapping[text.replace(" ", "-")] = hex_color
    return mapping


def _band_color(
    label: str | None,
    configured: str | None = None,
    colors: dict[str, str] | None = None,
) -> tuple[float, float, float] | None:
    return _hex_rgb(_band_hex(label, configured, colors) or "")


def _band_ink(fill: tuple[float, float, float]) -> tuple[float, float, float]:
    """Same luminance rule as the web BandMark chips: dark ink on light fills, else white."""
    light = 0.2126 * fill[0] + 0.7152 * fill[1] + 0.0722 * fill[2]
    return _INK if light > 0.55 else (1.0, 1.0, 1.0)


def _band_chip_colors(
    label: str | None,
    configured: str | None = None,
    colors: dict[str, str] | None = None,
) -> tuple[tuple[float, float, float], tuple[float, float, float]] | None:
    """Solid band fill + black/white ink from the same luminance threshold as the UI."""
    base = _band_color(label, configured, colors)
    if not base:
        return None
    return base, _band_ink(base)


def _band_chip_width(label: str, max_width: float, size: int = 8) -> float:
    """Wide enough for the full band name — do not truncate Progressing/Outstanding."""
    text = " ".join(str(label or "").split()) or "-"
    needed = len(text) * size * 0.55 + 14
    return min(max_width, max(needed, 48))


def _pdf_band_chip(
    x: float,
    y: float,
    label: str,
    max_width: float,
    bold: bool = False,
    configured: str | None = None,
    colors: dict[str, str] | None = None,
) -> list[str]:
    """Draw a band pill with the full label using configured colors when present."""
    chip = _band_chip_colors(label, configured, colors)
    if not chip:
        return [_pdf_text(x, y + 3, label, "F2" if bold else "F1", 8, _TEAL)]
    fill, ink = chip
    text = " ".join(str(label or "").split()) or "-"
    chip_w = _band_chip_width(text, max_width)
    font = "F2" if bold else "F1"
    return [
        _pdf_rect(x, y, chip_w, 14, fill),
        _pdf_text(x + 6, y + 3, text, font, 8, ink),
    ]


def _header_lines(header: str, width: float) -> list[str]:
    preset = _HEADER_BREAKS.get(header)
    if preset:
        return preset
    return _wrap_lines(header, width - 8, size=8, max_lines=2) or [header]


def _wrap_lines(value, width: float, size: int = 9, max_lines: int = 8) -> list[str]:
    text = " ".join(str(value or "").split())
    if not text:
        return []
    limit = _char_limit(width, size)
    words = text.split(" ")
    lines: list[str] = []
    current = ""
    for word in words:
        trial = word if not current else f"{current} {word}"
        if len(trial) <= limit:
            current = trial
            continue
        if current:
            lines.append(current)
            if len(lines) >= max_lines:
                return lines
        current = word if len(word) <= limit else word[: max(limit - 3, 1)] + "..."
    if current and len(lines) < max_lines:
        lines.append(current)
    return lines


def _grid_widths(total: int) -> list[int]:
    if total <= 0:
        return []
    subject, part = 140, 120
    if total == 1:
        return [_CONTENT_W]
    if total == 2:
        return [subject, _CONTENT_W - subject]
    slots = total - 2
    rest = _CONTENT_W - subject - part
    each = rest // slots
    widths = [subject, part] + [each] * slots
    widths[-1] += _CONTENT_W - sum(widths)
    return widths


_EXAM_HEADERS = ["Date", "Assessment", "Performance", "Results", "Band", "Rank", "Top mark"]
_EXAM_WIDTHS = [68, 125, 64, 70, 60, 48, 80]
_RETEST_HEADERS = ["Assessment", "Original", "Latest", "Change", "Basis"]
_RETEST_WIDTHS = [155, 80, 80, 70, 130]
_GAP_HEADERS = ["Assessment", "Status"]
_GAP_WIDTHS = [430, 85]
_INDEX_HEADERS = ["Student", "Code", "Performance", "Results", "Band"]
_INDEX_WIDTHS = [180, 100, 80, 80, 75]


def _pdf_columns(headers: list[str], widths: list[int], rows: list[list[str]]) -> tuple[list[str], list[int], list[list[str]]]:
    kept = [index for index, header in enumerate(headers) if header != "Band"]
    selected = [widths[index] for index in kept]
    total = sum(selected) or 1
    scaled = [int(round(width / total * _CONTENT_W)) for width in selected]
    if scaled:
        scaled[-1] += _CONTENT_W - sum(scaled)
    shown = [[row[index] if index < len(row) else "" for index in kept] for row in rows]
    return [headers[index] for index in kept], scaled, shown


def _pdf_escape(value) -> str:
    text = "" if value is None else str(value)
    text = text.replace("—", "-").replace("–", "-").replace("·", "|")
    text = text.replace("…", "...").replace("’", "'").replace("‘", "'")
    text = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    return text.encode("latin-1", "replace").decode("latin-1")


def _fit(value, width: float, size: int = 9) -> str:
    lines = _wrap_text(value, width, size, max_lines=1)
    return lines[0] if lines else "-"


def _char_limit(width: float, size: int) -> int:
    # Helvetica capitals run wider than 0.5em; stay conservative so wrapped
    # Assessment text cannot spill into the Status column.
    return max(int(width / (size * 0.55)) - 1, 4)


def _wrap_text(value, width: float, size: int = 9, max_lines: int = 2) -> list[str]:
    text = " ".join(str(value or "-").split()) or "-"
    limit = _char_limit(width, size)
    if len(text) <= limit or max_lines < 2:
        if len(text) <= limit:
            return [text]
        return [text[: limit - 3] + "..."]
    words = text.split(" ")
    first = ""
    used = 0
    for index, word in enumerate(words):
        trial = word if not first else f"{first} {word}"
        if len(trial) <= limit:
            first = trial
            used = index + 1
            continue
        if not first:
            first = word[:limit]
            used = index + 1
        break
    rest = " ".join(words[used:]).strip()
    if not rest:
        return [first]
    if len(rest) > limit:
        rest = rest[: limit - 3] + "..."
    return [first, rest]


def _pdf_color(color: tuple[float, float, float]) -> str:
    return f"{color[0]:.3f} {color[1]:.3f} {color[2]:.3f}"


def _pdf_text(x: float, y: float, text: str, font: str, size: int, color: tuple[float, float, float]) -> str:
    return f"{_pdf_color(color)} rg\nBT /{font} {size} Tf 1 0 0 1 {x:.2f} {y:.2f} Tm ({_pdf_escape(text)}) Tj ET"


def _pdf_rect(x: float, y: float, width: float, height: float, color: tuple[float, float, float]) -> str:
    return f"{_pdf_color(color)} rg {x:.2f} {y:.2f} {width:.2f} {height:.2f} re f"


def _pdf_box(x: float, y: float, width: float, height: float, color: tuple[float, float, float]) -> str:
    return f"{_pdf_color(color)} RG 0.7 w {x:.2f} {y:.2f} {width:.2f} {height:.2f} re S"


def _brand_caps(value: str | None) -> str:
    text = " ".join(str(value or "").replace("-", " ").replace("_", " ").split()).upper()
    return text or "IAM TIRUR"


def _text_width(text: str, size: float) -> float:
    return len(text) * size * 0.52


def _centered_text(text: str, y: float, font: str, size: int, color: tuple[float, float, float]) -> str:
    x = max(_MARGIN_X, (_PAGE_W - _text_width(text, size)) / 2)
    return _pdf_text(x, y, text, font, size, color)


def _pdf_stroke(color: tuple[float, float, float], width: float = 1.2) -> str:
    return f"{_pdf_color(color)} RG {width:.2f} w"


def _band_icon_key(item: dict) -> str:
    raw = " ".join(str(item.get("key") or item.get("name") or "").casefold().split())
    if raw in _BAND_ORDER:
        return raw
    compact = raw.replace(" ", "-")
    if compact in _BAND_ORDER:
        return compact
    for key in _BAND_ORDER:
        if key in raw:
            return key
    return ""


def _band_icon_color(item: dict, colors: dict[str, str] | None = None) -> tuple[float, float, float]:
    """Number badge and icon use the configured band color (course/policy)."""
    label = item.get("name") or item.get("key") or _band_icon_key(item)
    return _band_color(label, item.get("color"), colors) or _TEAL


def _pdf_circle_path(cx: float, cy: float, radius: float) -> str:
    """Approximate a circle with four cubic Beziers."""
    k = 0.5522847498 * radius
    return (
        f"{cx + radius:.2f} {cy:.2f} m "
        f"{cx + radius:.2f} {cy + k:.2f} {cx + k:.2f} {cy + radius:.2f} {cx:.2f} {cy + radius:.2f} c "
        f"{cx - k:.2f} {cy + radius:.2f} {cx - radius:.2f} {cy + k:.2f} {cx - radius:.2f} {cy:.2f} c "
        f"{cx - radius:.2f} {cy - k:.2f} {cx - k:.2f} {cy - radius:.2f} {cx:.2f} {cy - radius:.2f} c "
        f"{cx + k:.2f} {cy - radius:.2f} {cx + radius:.2f} {cy - k:.2f} {cx + radius:.2f} {cy:.2f} c"
    )


def _pdf_band_icon(kind: str, x: float, y: float, color: tuple[float, float, float]) -> list[str]:
    """Cleaner progression icons: seedling, book, gear+pencil, target, lightbulb."""
    stroke = _pdf_stroke(color, 1.25)
    commands = [stroke]
    cx, cy = x + 11, y + 10
    if kind == "emerging":
        # Seedling: ground, stem, two leaves.
        commands.append(f"{cx - 8:.2f} {cy - 7:.2f} m {cx + 8:.2f} {cy - 7:.2f} l S")
        commands.append(f"{cx:.2f} {cy - 7:.2f} m {cx:.2f} {cy + 2:.2f} l S")
        commands.append(
            f"{cx:.2f} {cy - 1:.2f} m {cx - 2:.2f} {cy + 4:.2f} {cx - 7:.2f} {cy + 5:.2f} {cx - 8:.2f} {cy + 1:.2f} c "
            f"{cx - 5:.2f} {cy + 2:.2f} {cx - 1:.2f} {cy + 1:.2f} {cx:.2f} {cy - 1:.2f} c S"
        )
        commands.append(
            f"{cx:.2f} {cy:.2f} m {cx + 2:.2f} {cy + 5:.2f} {cx + 7:.2f} {cy + 6:.2f} {cx + 8:.2f} {cy + 2:.2f} c "
            f"{cx + 5:.2f} {cy + 3:.2f} {cx + 1:.2f} {cy + 2:.2f} {cx:.2f} {cy:.2f} c S"
        )
    elif kind == "progressing":
        # Open book + check.
        commands.append(
            f"{cx - 9:.2f} {cy - 6:.2f} m {cx - 1:.2f} {cy - 4:.2f} l {cx - 1:.2f} {cy + 7:.2f} l "
            f"{cx - 9:.2f} {cy + 5:.2f} l h S"
        )
        commands.append(
            f"{cx + 1:.2f} {cy - 4:.2f} m {cx + 9:.2f} {cy - 6:.2f} l {cx + 9:.2f} {cy + 5:.2f} l "
            f"{cx + 1:.2f} {cy + 7:.2f} l h S"
        )
        commands.append(f"{cx + 2.5:.2f} {cy + 0.5:.2f} m {cx + 4:.2f} {cy - 1.5:.2f} l {cx + 7:.2f} {cy + 3:.2f} l S")
    elif kind == "developing":
        # Gear hub + pencil.
        commands.append(f"{_pdf_circle_path(cx - 2, cy + 1, 4.5)} S")
        commands.append(f"{_pdf_circle_path(cx - 2, cy + 1, 1.8)} S")
        for angle in (0, 45, 90, 135):
            rad = math.radians(angle)
            dx, dy = math.cos(rad) * 6.2, math.sin(rad) * 6.2
            commands.append(
                f"{cx - 2 + dx * 0.72:.2f} {cy + 1 + dy * 0.72:.2f} m "
                f"{cx - 2 + dx:.2f} {cy + 1 + dy:.2f} l S"
            )
        commands.append(f"{cx + 4:.2f} {cy - 7:.2f} m {cx + 8:.2f} {cy + 5:.2f} l S")
        commands.append(f"{cx + 6:.2f} {cy + 4:.2f} m {cx + 9:.2f} {cy + 6:.2f} l {cx + 7:.2f} {cy + 2:.2f} l S")
    elif kind == "proficient":
        # Target + arrow.
        commands.append(f"{_pdf_circle_path(cx + 1, cy + 1, 7)} S")
        commands.append(f"{_pdf_circle_path(cx + 1, cy + 1, 4)} S")
        commands.append(f"{_pdf_circle_path(cx + 1, cy + 1, 1.5)} S")
        commands.append(f"{cx - 9:.2f} {cy - 7:.2f} m {cx - 1:.2f} {cy - 1:.2f} l S")
        commands.append(f"{cx - 3:.2f} {cy - 2:.2f} m {cx - 1:.2f} {cy - 1:.2f} l {cx - 2.5:.2f} {cy + 1:.2f} l S")
    elif kind == "outstanding":
        # Lightbulb + rays.
        commands.append(f"{_pdf_circle_path(cx, cy + 2, 5.5)} S")
        commands.append(f"{cx - 2.5:.2f} {cy - 4:.2f} 5 3.5 re S")
        commands.append(f"{cx - 2:.2f} {cy - 1:.2f} m {cx + 2:.2f} {cy - 1:.2f} l S")
        for dx, dy in ((0, 10), (7, 7), (-7, 7), (9, 1), (-9, 1)):
            commands.append(f"{cx + dx * 0.45:.2f} {cy + 2 + dy * 0.45:.2f} m {cx + dx:.2f} {cy + 2 + dy:.2f} l S")
    else:
        commands.append(f"{_pdf_circle_path(cx, cy, 6)} S")
    return commands


def _pdf_level_badge(number: int, x: float, y: float, color: tuple[float, float, float]) -> list[str]:
    return [
        f"{_pdf_color(color)} rg {_pdf_circle_path(x + 8, y + 8, 8)} f",
        _pdf_text(x + (5 if number < 10 else 3), y + 4, str(number), "F2", 9, _WHITE),
    ]


class _PdfCard:
    def __init__(self, report: dict):
        self.report = report
        self.pages: list[list[str]] = []
        self.commands: list[str] = []
        self.y = _PAGE_H - _MARGIN_TOP
        self.running = report.get("title") or "Progress card"
        self.band_colors = _band_colors_from_items(report.get("band_key"))

    def build(self) -> list[list[str]]:
        report = self.report
        self._open_page(running=False)
        self._banner()
        students = report.get("students") or []
        if not students:
            self._paragraph("No published results match this report.")
        elif report.get("single"):
            self.running = students[0].get("name") or self.running
            self._student(students[0], heading=False)
        else:
            self._heading("Students")
            self._table(
                _INDEX_HEADERS,
                _INDEX_WIDTHS,
                [
                    [item.get("name") or "Student", item.get("code") or "-", item.get("performance") or "-", item.get("scored") or "-", item.get("band") or "-"]
                    for item in students
                ],
                "No published results match this report.",
            )
            for student in students:
                self.running = student.get("name") or "Progress card"
                self._student(student, heading=True)
        if report.get("band_key"):
            self._band_key(report["band_key"])
        self.pages.append(self.commands)
        return self.pages

    def _open_page(self, running: bool):
        if self.commands:
            self.pages.append(self.commands)
        self.commands = []
        brand = _brand_caps(self.report.get("institute"))
        # Teal brand bar: IAM TIRUR centered in bold capitals.
        self.commands.append(_pdf_rect(0, _PAGE_H - 34, _PAGE_W, 34, _TEAL))
        self.commands.append(_centered_text(brand, _PAGE_H - 22, "F2", 16, _WHITE))
        # White band under the brand with the Progress card heading.
        heading = "Progress card"
        if running and self.running and self.running.casefold() != heading.casefold():
            heading = _fit(f"Progress card · {self.running}", _CONTENT_W - 20, 12)
        self.commands.append(_pdf_rect(0, _PAGE_H - 64, _PAGE_W, 30, _WHITE))
        self.commands.append(_centered_text(heading, _PAGE_H - 52, "F2", 13, _TEAL))
        self.commands.append(
            f"0.863 0.898 0.882 RG 0.6 w {_MARGIN_X:.2f} {_PAGE_H - 64:.2f} m {_PAGE_W - _MARGIN_X:.2f} {_PAGE_H - 64:.2f} l S"
        )
        self.y = _PAGE_H - _MARGIN_TOP

    def _need(self, height: float):
        if self.y - height < _MARGIN_BOTTOM:
            self._open_page(running=True)

    def _text(self, text: str, font: str, size: int, color: tuple[float, float, float], x: float | None = None):
        self.commands.append(_pdf_text(x if x is not None else _MARGIN_X, self.y - size, text, font, size, color))

    def _banner(self):
        report = self.report
        lines = []
        if report.get("period"):
            lines.append(f"Reporting period {report['period']}")
        lines.extend(report.get("context") or [])
        for line in lines:
            self._need(13)
            self._text(line, "F1", 9, _MUTED)
            self.y -= 12
        if lines:
            self.y -= 6

    def _paragraph(self, text: str):
        self._need(16)
        self._text(text, "F1", 10, _INK)
        self.y -= 16

    def _heading(self, text: str):
        self._need(40)
        self.y -= 8
        self._text(text, "F2", 12, _TEAL)
        self.y -= 22

    def _identity(self, student: dict):
        facts = [
            ("Student code", student.get("code") or ""),
            ("Course", student.get("course") or ""),
            ("Batch", student.get("batch") or ""),
        ]
        facts = [(label, value) for label, value in facts if value]
        column = _CONTENT_W / 2
        for index in range(0, len(facts), 2):
            self._need(24)
            self._fact(_MARGIN_X, facts[index], column - 12)
            if index + 1 < len(facts):
                self._fact(_MARGIN_X + column, facts[index + 1], column - 12)
            self.y -= 26
        if not student.get("exam_sections"):
            self._stats(student)

    def _fact(self, x: float, fact: tuple[str, str], width: float):
        label, value = fact
        self.commands.append(_pdf_text(x, self.y - 9, label, "F1", 8, _MUTED))
        self.commands.append(_pdf_text(x, self.y - 22, _fit(value, width, 11), "F2", 11, _INK))

    def _stats(self, student: dict):
        band = student.get("band") or ""
        performance_note = band if band and band != "-" else ""
        cards = [
            ("Weighted performance", student.get("performance") or "-", performance_note),
            ("Scored results", student.get("scored") or "-", "Expected excludes Joined after exam"),
            ("Absent", str(int(student.get("absent") or 0) + int(student.get("missing") or 0)), "No mark or marked absent"),
            ("Joined after exam", str(int(student.get("exempt") or 0)), "Not counted in expected"),
        ]
        gap = 8
        columns = 4
        width = (_CONTENT_W - gap * (columns - 1)) / columns
        fill = (0.973, 0.980, 0.976)
        edge = (0.863, 0.898, 0.882)
        height = 48
        self._need(height + 8)
        top = self.y
        for index, (label, value, note) in enumerate(cards):
            x = _MARGIN_X + index * (width + gap)
            self.commands.append(_pdf_rect(x, top - height, width, height, fill))
            self.commands.append(_pdf_box(x, top - height, width, height, edge))
            self.commands.append(_pdf_text(x + 6, top - 12, _fit(label, width - 12, 7), "F1", 7, _MUTED))
            self.commands.append(_pdf_text(x + 6, top - 28, _fit(value, width - 12, 12), "F2", 12, _TEAL))
            if note:
                self.commands.append(_pdf_text(x + 6, top - 41, _fit(note, width - 12, 7), "F1", 7, _MUTED))
        self.y = top - height - 8
        if "subject_bands" in student:
            self._subject_bands_panel(student.get("subject_bands") or [])

    def _subject_bands_panel(self, items: list):
        """Full-width strip: subject name + percentage + band chip, matching the results table."""
        rows = []
        for item in items:
            if isinstance(item, (list, tuple)):
                name = item[0] if item else "Subject"
                # Prefer [name, percentage, band]; keep older [name, band] readable.
                if len(item) >= 3:
                    percent = item[1]
                    band = item[2]
                else:
                    percent = "-"
                    band = item[1] if len(item) > 1 else "-"
            else:
                name = (item or {}).get("name") or "Subject"
                percent = (item or {}).get("percentage") or "-"
                band = (item or {}).get("band") or "-"
            rows.append((str(name or "Subject"), str(percent or "-"), str(band or "-")))
        fill = (0.973, 0.980, 0.976)
        edge = (0.863, 0.898, 0.882)
        line_h = 20
        height = 26 + max(len(rows), 1) * line_h + 8
        self._need(height + 8)
        top = self.y
        self.commands.append(_pdf_rect(_MARGIN_X, top - height, _CONTENT_W, height, fill))
        self.commands.append(_pdf_box(_MARGIN_X, top - height, _CONTENT_W, height, edge))
        self.commands.append(_pdf_text(_MARGIN_X + 8, top - 14, "Subject performance", "F1", 7, _MUTED))
        if not rows:
            self.commands.append(_pdf_text(_MARGIN_X + 8, top - 36, "—", "F2", 11, _TEAL))
            self.y = top - height - 8
            return
        name_w = min(200, _CONTENT_W * 0.38)
        percent_w = 56
        cursor = top - 32
        for name, percent, band in rows:
            self.commands.append(_pdf_text(_MARGIN_X + 8, cursor, _fit(name, name_w - 4, 9), "F2", 9, _INK))
            percent_x = _MARGIN_X + 8 + name_w
            self.commands.append(_pdf_text(percent_x, cursor, _fit(percent, percent_w - 4, 9), "F2", 9, _TEAL))
            chip_x = percent_x + percent_w
            if band and band not in {"-", "Absent", "Exempt", "Missing"}:
                self.commands.extend(
                    _pdf_band_chip(chip_x, cursor - 3, band, _CONTENT_W - name_w - percent_w - 24, colors=self.band_colors)
                )
            else:
                self.commands.append(_pdf_text(chip_x, cursor, band or "—", "F1", 8, _MUTED))
            cursor -= line_h
        self.y = top - height - 8

    def _band_key(self, rows: list[dict]):
        if not rows:
            return
        ordered = sorted(
            rows,
            key=lambda item: (
                _BAND_ORDER.index(_band_icon_key(item)) if _band_icon_key(item) in _BAND_ORDER else 99,
                (item.get("name") or "").casefold(),
            ),
        )
        self._heading("Student learning progression")
        self._need(12)
        self.commands.append(
            _pdf_text(_MARGIN_X, self.y - 8, "5 levels from Emerging to Outstanding", "F1", 8, _MUTED)
        )
        self.y -= 16
        text_x = _MARGIN_X + 60
        text_w = _CONTENT_W - 68
        for index, item in enumerate(ordered, start=1):
            name = item.get("name") or "Band"
            kind = _band_icon_key(item)
            color = _band_icon_color(item, self.band_colors)
            chip = _band_chip_colors(name, item.get("color"), self.band_colors)
            description = item.get("description") or item.get("phrase") or ""
            body = _wrap_lines(description, text_w - 4, size=8, max_lines=3) if description else []
            row_h = max(36, 22 + max(len(body), 1) * 11)
            self._need(row_h + 4)
            top = self.y
            self.commands.append(_pdf_rect(_MARGIN_X, top - row_h, _CONTENT_W, row_h, (0.973, 0.980, 0.976)))
            self.commands.append(_pdf_box(_MARGIN_X, top - row_h, _CONTENT_W, row_h, (0.863, 0.898, 0.882)))
            icon_y = top - row_h / 2 - 10
            self.commands.extend(_pdf_level_badge(index, _MARGIN_X + 8, icon_y + 2, color))
            self.commands.extend(_pdf_band_icon(kind, _MARGIN_X + 30, icon_y, color))
            cursor = top - 16
            if chip:
                self.commands.extend(
                    _pdf_band_chip(
                        text_x,
                        cursor - 3,
                        name,
                        min(160, text_w),
                        bold=True,
                        configured=item.get("color"),
                        colors=self.band_colors,
                    )
                )
            else:
                self.commands.append(_pdf_text(text_x, cursor, name, "F2", 9, _TEAL))
            cursor -= 16
            for line in body:
                self.commands.append(_pdf_text(text_x, cursor, line, "F1", 8, _MUTED))
                cursor -= 11
            self.y = top - row_h - 4
        names = [item.get("name") or "Band" for item in ordered[:5]]
        if len(names) >= 2:
            self._need(22)
            flow = "  ->  ".join(names)
            self.commands.append(_centered_text(_fit(flow, _CONTENT_W - 8, 8), self.y - 12, "F1", 8, _MUTED))
            self.y -= 20

    def _student(self, student: dict, heading: bool):
        if heading:
            self._heading(student.get("name") or "Student")
        elif student.get("name"):
            self._need(22)
            self._text(student["name"], "F2", 16, _INK)
            self.y -= 22
        self._identity(student)
        self._subject_sections(student)
        if not student.get("exam_sections"):
            self._heading("Exams")
            self._table(_EXAM_HEADERS, _EXAM_WIDTHS, student.get("exams") or [], "No published exams match this report.")
            if student.get("retests"):
                self._heading("Original and retest")
                self._table(_RETEST_HEADERS, _RETEST_WIDTHS, student["retests"], "")
        if student.get("corrections"):
            self._heading("Corrections")
            for line in student["corrections"]:
                self._paragraph(line)
        attention_sections = student.get("attention_sections") or []
        if attention_sections or student.get("gaps"):
            self._heading("Needs attention")
            for section in attention_sections:
                headers = section.get("headers") or _section_headers(section.get("part_heading") or "Part")
                self._heading(section.get("label") or "Exam")
                self._table(
                    headers,
                    _section_widths(headers),
                    section.get("rows") or [],
                    "",
                    drop_band=False,
                )
            if student.get("gaps"):
                self._table(_GAP_HEADERS, _GAP_WIDTHS, student["gaps"], "")

    def _subject_sections(self, student: dict):
        sections = student.get("exam_sections") or []
        if sections:
            for section in sections:
                headers = section.get("headers") or _section_headers("Part")
                self._heading(section.get("label") or "Exam")
                if section.get("performance") is not None or section.get("scored") is not None:
                    self._stats(section)
                self._table(
                    headers,
                    _section_widths(headers),
                    section.get("rows") or [],
                    "No published subjects match this report.",
                    drop_band=False,
                )
                if section.get("retests"):
                    self._heading("Original and retest")
                    self._table(_RETEST_HEADERS, _RETEST_WIDTHS, section["retests"], "")
            return
        self._heading("Subjects and papers")
        subject_headers = student.get("subject_headers") or _SUBJECT_HEADERS
        subject_widths = _SUBJECT_WIDTHS if subject_headers == _SUBJECT_HEADERS else _grid_widths(len(subject_headers))
        self._table(subject_headers, subject_widths, student.get("subjects") or [], "No published subjects match this report.")

    def _table(self, headers: list[str], widths: list[int], rows: list[list[str]], empty: str, drop_band: bool = True):
        if drop_band:
            headers, widths, rows = _pdf_columns(headers, widths, rows)
        if not rows:
            if empty:
                self._paragraph(empty)
            return
        self._header_row(headers, widths)
        for index, row in enumerate(rows):
            height = self._row_height(row, widths, headers)
            if self.y - height < _MARGIN_BOTTOM:
                self._open_page(running=True)
                self._header_row(headers, widths)
            self._body_row(row, widths, shaded=index % 2 == 1, headers=headers)
        self.y -= 6

    def _cell_lines(self, value: str, width: float, header: str) -> list[str]:
        # Match the UI: wrap Part/Subject; keep mark metrics on one line.
        # Explicit newlines keep combined sub parts stacked in one cell.
        if value == "":
            return [""]
        compact = {
            "Mark", "Percentage", "Band", "Batch Rank", "Exam Rank", "Exam Top Mark",
            "Performance", "Results", "Rank", "Top mark", "Original", "Latest", "Change",
            "Status",
        }
        lines: list[str] = []
        chunks = str(value).split("\n") if "\n" in str(value) else [str(value)]
        for chunk in chunks:
            if header in compact:
                fitted = _fit(chunk, width - 8, size=8)
                lines.append(fitted if fitted else "-")
            else:
                # Assessment/title cells: wrap tightly inside the column.
                lines.extend(_wrap_lines(chunk, width - 10, size=8, max_lines=4) or (["-"] if not chunk else []))
        return lines or ["-"]

    def _row_height(self, row: list[str], widths: list[int], headers: list[str] | None = None) -> float:
        headers = headers or [""] * len(row)
        lines = 1
        for value, width, header in zip(row, widths, headers):
            lines = max(lines, len(self._cell_lines(value, width, header)))
        return 10 + lines * 11

    def _header_row(self, headers: list[str], widths: list[int]):
        wrapped = [_header_lines(header, width) for header, width in zip(headers, widths)]
        height = 10 + max(len(parts) for parts in wrapped) * 10
        if self.y - height < _MARGIN_BOTTOM:
            self._open_page(running=True)
        top = self.y
        self.commands.append(_pdf_rect(_MARGIN_X, top - height, _CONTENT_W, height, _TEAL))
        x = _MARGIN_X
        for parts, width, header in zip(wrapped, widths, headers):
            for index, part in enumerate(parts):
                self.commands.append(
                    _pdf_text(self._align_x(x, width, part, header), top - 11 - index * 10, part, "F2", 8, _WHITE)
                )
            x += width
        self.y = top - height

    def _body_row(self, row: list[str], widths: list[int], shaded: bool, headers: list[str]):
        wrapped = [self._cell_lines(value, width, header) for value, width, header in zip(row, widths, headers)]
        height = 10 + max(len(parts) for parts in wrapped) * 11
        top = self.y
        if shaded:
            self.commands.append(_pdf_rect(_MARGIN_X, top - height, _CONTENT_W, height, _ZEBRA))
        rule = top - height
        self.commands.append(f"0.863 0.898 0.882 RG 0.4 w {_MARGIN_X:.2f} {rule:.2f} m {_MARGIN_X + _CONTENT_W:.2f} {rule:.2f} l S")
        metric = {
            "Mark", "Percentage", "Band", "Batch Rank", "Exam Rank", "Exam Top Mark",
            "Performance", "Results", "Rank", "Top mark", "Original", "Latest", "Change",
            "Status",
        }
        x = _MARGIN_X
        for parts, width, header in zip(wrapped, widths, headers):
            ink = _INK
            block = max(len(parts), 1) * 11
            # Center shared marks beside stacked sub parts; keep labels top-aligned.
            text_top = top - (height - block) / 2 - 2 if header in metric else top - 13
            if header == "Status" and parts and parts[0] not in {"", "-"}:
                label = parts[0]
                if label == "Absent":
                    fill, ink = (0.957, 0.910, 0.910), (0.553, 0.184, 0.184)
                    chip_w = _band_chip_width(label, width - 6)
                    chip_x = x + max(3, (width - chip_w) / 2)
                    self.commands.append(_pdf_rect(chip_x, text_top - 3, chip_w, 14, fill))
                    self.commands.append(_pdf_text(chip_x + 6, text_top, label, "F1", 8, ink))
                    x += width
                    continue
                if _band_chip_colors(label, colors=self.band_colors):
                    chip_w = _band_chip_width(label, width - 6)
                    chip_x = x + max(3, (width - chip_w) / 2)
                    self.commands.extend(
                        _pdf_band_chip(chip_x, text_top - 3, label, width - 6, colors=self.band_colors)
                    )
                    x += width
                    continue
            if header == "Band" and parts and parts[0] not in {"-", "Absent", "Exempt", "Missing", ""}:
                label = parts[0]
                if _band_chip_colors(label, colors=self.band_colors):
                    chip_w = _band_chip_width(label, width - 4)
                    chip_x = x + max(2, (width - chip_w) / 2)
                    self.commands.extend(
                        _pdf_band_chip(chip_x, text_top - 3, label, width - 4, colors=self.band_colors)
                    )
                    x += width
                    continue
            for index, part in enumerate(parts):
                if not part:
                    continue
                self.commands.append(
                    _pdf_text(self._align_x(x, width, part, header), text_top - index * 11, part, "F1", 8, ink)
                )
            x += width
        self.y = top - height

    def _align_x(self, x: float, width: float, text: str, header: str) -> float:
        if header not in {"Performance", "Results", "Mark", "Percentage", "Band", "Rank", "Batch Rank", "Exam Rank", "Top mark", "Exam Top Mark", "Original", "Latest", "Change", "Status"}:
            return x + 4
        used = len(text) * 4.5
        return max(x + 4, x + width - used - 6)


def _pdf_document(report: dict) -> bytes:
    pages = _PdfCard(report).build() or [[]]
    font_regular = 3 + len(pages) * 2
    font_bold = font_regular + 1
    info_id = font_bold + 1
    kids = " ".join(f"{3 + index * 2} 0 R" for index in range(len(pages)))
    objects: list[bytes] = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>".encode(),
    ]
    motto = _pdf_escape(report.get("footer_motto") or "Learn, Grow and Succeed...it's your Choice")
    motto_width = min(len(motto) * 4.2, 320)
    motto_x = _PAGE_W - _MARGIN_X - motto_width
    for index, commands in enumerate(pages):
        content_id = 4 + index * 2
        page = (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {_PAGE_W} {_PAGE_H}] "
            f"/Contents {content_id} 0 R /Resources << /Font << /F1 {font_regular} 0 R /F2 {font_bold} 0 R >> >> >>"
        )
        footer = [
            _pdf_text(_MARGIN_X, 22, f"Page {index + 1} of {len(pages)}", "F1", 8, _MUTED),
            _pdf_text(motto_x, 22, motto, "F1", 8, _MUTED),
        ]
        objects.append(page.encode())
        objects.append(_pdf_stream_bytes(commands + footer))
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    title = _pdf_escape(report.get("filename") or report.get("title") or "Progress card")
    objects.append(f"<< /Title ({title}) /Creator (Vay Tutor) >>".encode("latin-1", "replace"))
    output = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, body in enumerate(objects, start=1):
        offsets.append(len(output))
        output += f"{index} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(output)
    output += f"xref\n0 {len(objects) + 1}\n".encode()
    output += b"0000000000 65535 f \n"
    for offset in offsets[1:]:
        output += f"{offset:010d} 00000 n \n".encode()
    trailer = f"trailer << /Size {len(objects) + 1} /Root 1 0 R /Info {info_id} 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    output += trailer.encode()
    return bytes(output)


def _pdf_stream_bytes(commands: list[str]) -> bytes:
    stream = "\n".join(commands).encode("latin-1", "replace")
    return b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream"


_HEADER_FILL = PatternFill("solid", fgColor="0F6E6B")
_HEADER_FONT = Font(bold=True, color="FFFFFF", name="Calibri", size=11)
_TITLE_FONT = Font(bold=True, color="0F6E6B", name="Calibri", size=18)
_SECTION_FONT = Font(bold=True, color="143F3D", name="Calibri", size=13)
_LABEL_FONT = Font(bold=True, color="52665E", name="Calibri", size=11)
_BODY_FONT = Font(name="Calibri", size=11, color="1C2430")
_ZEBRA_FILL = PatternFill("solid", fgColor="F4F7F6")
_THIN = Border(
    left=Side(style="thin", color="DCE5E1"),
    right=Side(style="thin", color="DCE5E1"),
    top=Side(style="thin", color="DCE5E1"),
    bottom=Side(style="thin", color="DCE5E1"),
)


def _write_row(sheet, row: int, values: list, font=None, fill=None, border=None) -> int:
    for column, value in enumerate(values, start=1):
        cell = sheet.cell(row, column, value)
        cell.font = font or _BODY_FONT
        if fill is not None:
            cell.fill = fill
        if border is not None:
            cell.border = border
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    return row + 1


def _write_table(sheet, row: int, headers: list[str], rows: list[list]) -> int:
    row = _write_row(sheet, row, headers, font=_HEADER_FONT, fill=_HEADER_FILL, border=_THIN)
    metric = {"Mark", "Percentage", "Band", "Batch Rank", "Exam Rank", "Exam Top Mark"}
    for index, values in enumerate(rows):
        start = row
        row = _write_row(
            sheet,
            row,
            values,
            font=_BODY_FONT,
            fill=_ZEBRA_FILL if index % 2 else None,
            border=_THIN,
        )
        part_lines = max(str(values[1]).count("\n") + 1 if len(values) > 1 else 1, 1)
        if part_lines > 1:
            sheet.row_dimensions[start].height = max(18, 14 * part_lines)
        for column, header in enumerate(headers, start=1):
            cell = sheet.cell(start, column)
            if header in metric:
                cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            else:
                cell.alignment = Alignment(vertical="top", wrap_text=True)
    return row + 1


_STAT_FILL = PatternFill("solid", fgColor="F8FAF9")
_STAT_FONT = Font(bold=True, color="0F6E6B", name="Calibri", size=16)
_NAME_FONT = Font(bold=True, color="1C2430", name="Calibri", size=16)


def _sheet_page(sheet, report: dict, landscape: bool = False):
    for index, width in enumerate([24, 22, 18, 16, 18, 16, 18], start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    sheet.page_setup.orientation = "landscape" if landscape else "portrait"
    sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.sheet_properties.tabColor = "0F6E6B"
    sheet.page_margins.left = 0.55
    sheet.page_margins.right = 0.55
    sheet.page_margins.top = 0.7
    sheet.page_margins.bottom = 0.55
    sheet.page_margins.header = 0.28
    sheet.page_margins.footer = 0.28
    sheet.oddHeader.left.text = report.get("institute") or ""
    sheet.oddHeader.right.text = report.get("title") or "Progress card"
    sheet.oddFooter.left.text = "Page &P of &N"
    sheet.oddFooter.right.text = report.get("footer_motto") or "Learn, Grow and Succeed...it's your Choice"
    sheet.sheet_view.showGridLines = False
    sheet.page_setup.horizontalCentered = True
    sheet.print_options.horizontalCentered = True


def _write_student_sheet(sheet, row: int, student: dict, named: bool) -> int:
    if named and student.get("name"):
        sheet.merge_cells(start_row=row, start_column=1, end_row=row, end_column=7)
        sheet.row_dimensions[row].height = 22
        row = _write_row(sheet, row, [student.get("name") or "Student"], font=_NAME_FONT)
    facts = [
        ("Student code", student.get("code") or "-"),
        ("Course", student.get("course") or "-"),
        ("Batch", student.get("batch") or "-"),
    ]
    for offset in range(0, len(facts), 2):
        left, right = facts[offset], facts[offset + 1] if offset + 1 < len(facts) else ("", "")
        row = _write_row(sheet, row, [left[0], left[1], "", right[0], right[1]], font=_BODY_FONT)
        sheet.cell(row - 1, 1).font = _LABEL_FONT
        sheet.cell(row - 1, 2).font = Font(bold=True, name="Calibri", size=11, color="1C2430")
        if right[0]:
            sheet.cell(row - 1, 4).font = _LABEL_FONT
            sheet.cell(row - 1, 5).font = Font(bold=True, name="Calibri", size=11, color="1C2430")
    row += 1
    sections = student.get("exam_sections") or []
    if not sections:
        labels = ["Weighted performance", "Scored results", "Absent", "Joined after exam"]
        values = [
            f"{student.get('performance') or '-'}  {student.get('band') or ''}".strip(),
            student.get("scored") or "-",
            str(int(student.get("absent") or 0) + int(student.get("missing") or 0)),
            str(int(student.get("exempt") or 0)),
        ]
        row = _write_row(sheet, row, labels, font=_LABEL_FONT, fill=_STAT_FILL)
        sheet.row_dimensions[row].height = 24
        row = _write_row(sheet, row, values, font=_STAT_FONT, fill=_STAT_FILL)
        row += 1
    if sections:
        for section in sections:
            row = _write_row(sheet, row, [section.get("label") or "Exam"], font=_SECTION_FONT)
            if section.get("performance") is not None or section.get("scored") is not None:
                labels = ["Weighted performance", "Scored results", "Absent", "Joined after exam"]
                values = [
                    f"{section.get('performance') or '-'}  {section.get('band') or ''}".strip(),
                    section.get("scored") or "-",
                    str(int(section.get("absent") or 0) + int(section.get("missing") or 0)),
                    str(int(section.get("exempt") or 0)),
                ]
                row = _write_row(sheet, row, labels, font=_LABEL_FONT, fill=_STAT_FILL)
                sheet.row_dimensions[row].height = 24
                row = _write_row(sheet, row, values, font=_STAT_FONT, fill=_STAT_FILL)
                subject_bands = section.get("subject_bands") or []
                row = _write_row(sheet, row, ["Subject performance"], font=_LABEL_FONT, fill=_STAT_FILL)
                if subject_bands:
                    for item in subject_bands:
                        if isinstance(item, (list, tuple)):
                            name = item[0] if item else "Subject"
                            if len(item) >= 3:
                                percent = item[1]
                                band = item[2]
                            else:
                                percent = "-"
                                band = item[1] if len(item) > 1 else "-"
                        else:
                            name = item.get("name") or "Subject"
                            percent = item.get("percentage") or "-"
                            band = item.get("band") or "-"
                        row = _write_row(sheet, row, [name or "Subject", percent or "-", band or "-"], font=_BODY_FONT, fill=_STAT_FILL)
                else:
                    row = _write_row(sheet, row, ["—"], font=_BODY_FONT, fill=_STAT_FILL)
                row += 1
            rows = section.get("rows") or []
            headers = section.get("headers") or _section_headers("Part")
            if rows:
                row = _write_table(sheet, row, headers, rows)
            else:
                row = _write_row(sheet, row, ["No published subjects match this report."])
                row += 1
            if section.get("retests"):
                row = _write_row(sheet, row, ["Original and retest"], font=_SECTION_FONT)
                row = _write_table(sheet, row, _RETEST_HEADERS, section["retests"])
    else:
        row = _write_row(sheet, row, ["Subjects and papers"], font=_SECTION_FONT)
        if student.get("subjects"):
            row = _write_table(sheet, row, student.get("subject_headers") or _SUBJECT_HEADERS, student["subjects"])
        else:
            row = _write_row(sheet, row, ["No published subjects match this report."])
            row += 1
    if not sections:
        row = _write_row(sheet, row, ["Exams"], font=_SECTION_FONT)
        if student.get("exams"):
            row = _write_table(sheet, row, _EXAM_HEADERS, student["exams"])
        else:
            row = _write_row(sheet, row, ["No published exams match this report."])
            row += 1
        if student.get("retests"):
            row = _write_row(sheet, row, ["Original and retest"], font=_SECTION_FONT)
            row = _write_table(sheet, row, _RETEST_HEADERS, student["retests"])
    if student.get("corrections"):
        row = _write_row(sheet, row, ["Corrections"], font=_SECTION_FONT)
        for line in student["corrections"]:
            row = _write_row(sheet, row, [line])
        row += 1
    attention_sections = student.get("attention_sections") or []
    if attention_sections or student.get("gaps"):
        row = _write_row(sheet, row, ["Needs attention"], font=_SECTION_FONT)
        for section in attention_sections:
            row = _write_row(sheet, row, [section.get("label") or "Exam"], font=_SECTION_FONT)
            headers = section.get("headers") or _section_headers(section.get("part_heading") or "Part")
            rows = section.get("rows") or []
            if rows:
                row = _write_table(sheet, row, headers, rows)
        if student.get("gaps"):
            row = _write_table(sheet, row, _GAP_HEADERS, student["gaps"])
    return row


def _data_sheet(book, report: dict, title: str, headers: list[str], rows: list[list]):
    sheet = book.create_sheet(title[:31])
    _sheet_page(sheet, report, landscape=len(headers) > 5)
    widths = [22, 16, 18, 22, 24, 16, 14, 16, 14, 14, 18]
    for index, width in enumerate(widths[: max(len(headers), 1)], start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    _write_row(sheet, 1, headers, font=_HEADER_FONT, fill=_HEADER_FILL, border=_THIN)
    for index, values in enumerate(rows):
        _write_row(sheet, index + 2, values, font=_BODY_FONT, fill=_ZEBRA_FILL if index % 2 else None, border=_THIN)
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(len(rows) + 1, 1)}"
    sheet.print_title_rows = "1:1"
    sheet.page_setup.orientation = "landscape"
    sheet.sheet_view.showGridLines = False
    return sheet


def _workbook(report: dict) -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.title = "Progress card"
    _sheet_page(sheet, report)
    sheet.row_dimensions[1].height = 28
    sheet.merge_cells("A1:G1")
    row = _write_row(sheet, 1, [report.get("title") or "Progress card"], font=_TITLE_FONT)
    if report.get("institute"):
        sheet.merge_cells(start_row=row, start_column=1, end_row=row, end_column=7)
        row = _write_row(sheet, row, [report["institute"]], font=Font(bold=True, name="Calibri", size=12, color="143F3D"))
    if report.get("period"):
        row = _write_row(sheet, row, [f"Reporting period {report['period']}"])
    for line in report.get("context") or []:
        row = _write_row(sheet, row, [line])
    row += 1
    students = report.get("students") or []
    subject_rows = []
    exam_rows = []
    if not students:
        row = _write_row(sheet, row, ["No published results match this report."])
    elif report.get("single"):
        student = students[0]
        row = _write_student_sheet(sheet, row, student, named=True)
        subject_rows = [[student.get("name") or "", student.get("code") or "", *item] for item in student.get("subjects") or []]
        exam_rows = [[student.get("name") or "", student.get("code") or "", *item] for item in student.get("exams") or []]
    else:
        row = _write_row(sheet, row, ["Students"], font=_SECTION_FONT)
        row = _write_table(
            sheet,
            row,
            _INDEX_HEADERS,
            [
                [item.get("name") or "Student", item.get("code") or "-", item.get("performance") or "-", item.get("scored") or "-", item.get("band") or "-"]
                for item in students
            ],
        )
        for student in students:
            row = _write_student_sheet(sheet, row, student, named=True)
            subject_rows.extend([student.get("name") or "", student.get("code") or "", *item] for item in student.get("subjects") or [])
            exam_rows.extend([student.get("name") or "", student.get("code") or "", *item] for item in student.get("exams") or [])
    row += 1
    if report.get("band_key"):
        row = _write_row(sheet, row, ["Band key"], font=_SECTION_FONT)
        for item in report["band_key"]:
            name = item.get("name") or "Band"
            description = item.get("description") or item.get("phrase") or ""
            row = _write_row(sheet, row, [name, description], font=_BODY_FONT)
        row += 1
    row = _write_row(sheet, row, ["Notes"], font=_SECTION_FONT)
    for note in report.get("notes") or []:
        row = _write_row(sheet, row, [note])
    if subject_rows:
        _data_sheet(book, report, "Subjects", ["Student", "Code", *(report.get("subject_headers") or _SUBJECT_HEADERS)], subject_rows)
    if exam_rows:
        _data_sheet(book, report, "Exams", ["Student", "Code", *_EXAM_HEADERS], exam_rows)
    sheet.freeze_panes = None
    sheet.sheet_view.showGridLines = False
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def file_digest(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()
