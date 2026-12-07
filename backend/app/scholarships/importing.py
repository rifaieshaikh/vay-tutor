"""Parse and validate scholarship import workbooks into draft rows."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from openpyxl import load_workbook

from app.deps import new_id
from app.errors import AppError
from app.security import name_key, phone_key

SUBJECT_MAX = 80
GK_MAX = 20
TOTAL_MAX = SUBJECT_MAX + GK_MAX
MAX_ROWS = 2000
HEADER_SCAN_ROWS = 25

MAPPABLE_FIELDS = (
    "name",
    "roll_number",
    "phone",
    "class_label",
    "stream",
    "subject_marks",
    "gk_marks",
    "subject_correct",
    "gk_correct",
    "moderation",
    "total_marks",
)

MARK_PER_QUESTION_RE = re.compile(r"\((\d+)\s*marks?\)", re.IGNORECASE)

# Status / result columns are not mapped to student fields; used to auto-exclude rows.
STATUS_ALIASES = {
    "scholarship",
    "status",
    "result",
    "qualified",
    "eligibility",
    "remark",
    "remarks",
}

HEADER_ALIASES = {
    "name": "name",
    "name of student": "name",
    "student name": "name",
    "student": "name",
    "candidate": "name",
    "candidate name": "name",
    "roll number": "roll_number",
    "roll no": "roll_number",
    "roll no.": "roll_number",
    "roll": "roll_number",
    "reg no": "roll_number",
    "reg no.": "roll_number",
    "register no": "roll_number",
    "admission no": "roll_number",
    "mobile": "phone",
    "mobile number": "phone",
    "mobile no": "phone",
    "mobile no.": "phone",
    "phone": "phone",
    "phone number": "phone",
    "contact": "phone",
    "contact no": "phone",
    "contact no.": "phone",
    "contact number": "phone",
    "whatsapp": "phone",
    "whatsapp no": "phone",
    "whatsapp number": "phone",
    "school name": "school_name",
    "school": "school_name",
    "stream": "stream",
    "+2 stream": "stream",
    "class": "class_label",
    "class / division": "class_label",
    "division": "class_label",
    "subject marks": "subject_marks",
    "subject mark": "subject_marks",
    "subject": "subject_marks",
    "accountancy": "subject_marks",
    "gk marks": "gk_marks",
    "gk mark": "gk_marks",
    "gk": "gk_marks",
    "general knowledge": "gk_marks",
    "mark": "total_marks",
    "marks": "total_marks",
    "total": "total_marks",
    "total mark": "total_marks",
    "total marks": "total_marks",
    "score": "total_marks",
    "grand total": "total_marks",
}


def normalize_header_label(value: Any) -> str:
    text = re.sub(r"\s+", " ", str(value or "").strip())
    text = text.replace("_", " ")
    return text


def header_key(value: Any) -> str:
    text = normalize_header_label(value).casefold()
    text = text.replace(".", " ")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def suggest_field(header_label: str) -> str:
    key = header_key(header_label)
    if key in STATUS_ALIASES:
        return ""
    # Serial numbers are not roll numbers.
    if key in {"sl no", "sl", "s no", "sno", "si no", "no", "number", "#"}:
        return ""

    if key in {"moderation", "moderation marks", "moderation mark"} or key.endswith(" moderation"):
        return "moderation"

    if "correct answer" in key or key in {"correct answers", "answer", "answers"}:
        if "gk" in key or "general knowledge" in key:
            return "gk_correct"
        if "subject" in key or "accountancy" in key:
            return "subject_correct"
        return ""

    # Two-row headers like "SUBJECT(4 Marks) Mark" / "GK (2 Marks) Mark".
    if "mark" in key and "moderation" not in key:
        if "gk" in key or "general knowledge" in key:
            return "gk_marks"
        if "subject" in key or "accountancy" in key:
            return "subject_marks"

    suggested = HEADER_ALIASES.get(key, "")
    if not suggested:
        # Fuzzy: header contains a known alias token.
        # Prefer longer aliases so "subject marks" wins over bare "mark".
        for alias, field in sorted(HEADER_ALIASES.items(), key=lambda item: -len(item[0])):
            if alias in key or key in alias:
                suggested = field
                break
    if suggested == "school_name":
        return ""
    return suggested if suggested in MAPPABLE_FIELDS else ""


def parse_mark_per_question(header_label: str) -> int | None:
    match = MARK_PER_QUESTION_RE.search(normalize_header_label(header_label))
    if not match:
        return None
    value = int(match.group(1))
    return value if value > 0 else None


def detect_mark_weights(headers: list[dict[str, Any]]) -> dict[str, int]:
    """Read subject/GK marks-per-question from headers like SUBJECT(4 Marks)."""
    subject_per: int | None = None
    gk_per: int | None = None
    for header in headers:
        label = header.get("label") or ""
        key = header_key(label)
        per = parse_mark_per_question(label)
        if per is None:
            continue
        if "gk" in key or "general knowledge" in key:
            gk_per = per
        elif "subject" in key or "accountancy" in key:
            subject_per = per
    weights: dict[str, int] = {}
    if subject_per:
        weights["subject"] = subject_per
    if gk_per:
        weights["gk"] = gk_per
    return weights


def infer_mark_weights_from_rows(
    raw_rows: list[dict[str, Any]],
    mapping: dict[str, Any],
) -> dict[str, int]:
    """Fallback: Mark ÷ Correct Answer when headers omit (N Marks)."""
    weights: dict[str, int] = {}

    def col(cells: list[str], field: str) -> str:
        index = mapping.get(field)
        if index is None:
            return ""
        try:
            index = int(index)
        except (TypeError, ValueError):
            return ""
        if index < 0 or index >= len(cells):
            return ""
        return str(cells[index] or "").strip()

    for field_mark, field_correct, key in (
        ("subject_marks", "subject_correct", "subject"),
        ("gk_marks", "gk_correct", "gk"),
    ):
        if mapping.get(field_mark) is None or mapping.get(field_correct) is None:
            continue
        for raw in raw_rows:
            cells = raw.get("cells") or []
            mark_text = col(cells, field_mark)
            correct_text = col(cells, field_correct)
            if not mark_text or not correct_text:
                continue
            try:
                mark = int(float(mark_text))
                correct = int(float(correct_text))
            except ValueError:
                continue
            if correct > 0 and mark > 0 and mark % correct == 0:
                weights[key] = mark // correct
                break
    return weights


def is_status_header(header_label: str) -> bool:
    key = header_key(header_label)
    return key in STATUS_ALIASES or "qualif" in key or key.endswith("status")


def _carry_forward_labels(values: list[Any]) -> list[Any]:
    """Fill blanks left by merged group headers (e.g. SUBJECT spanning Correct Answer + Mark)."""
    filled: list[Any] = []
    last = None
    for cell in values:
        label = normalize_header_label(cell)
        if label:
            last = cell
            filled.append(cell)
        else:
            filled.append(last)
    return filled


def compose_header_labels(top_values: list[Any], sub_values: list[Any] | None) -> list[str]:
    """Combine a group-header row with an optional sub-header row into one label per column."""
    width = max(len(top_values), len(sub_values or []))
    top = _carry_forward_labels(list(top_values) + [None] * (width - len(top_values)))
    sub = list(sub_values or []) + [None] * (width - len(sub_values or []))
    labels: list[str] = []
    for index in range(width):
        top_label = normalize_header_label(top[index])
        sub_label = normalize_header_label(sub[index])
        if top_label and sub_label and header_key(top_label) != header_key(sub_label):
            labels.append(f"{top_label} {sub_label}")
        else:
            labels.append(top_label or sub_label)
    return labels


def is_subheader_row(values: list[Any]) -> bool:
    """True when the row is a second header line (Correct Answer / Mark) rather than a student."""
    labels = [normalize_header_label(cell) for cell in values if normalize_header_label(cell)]
    if len(labels) < 2:
        return False
    if any(suggest_field(label) == "name" for label in labels):
        return False
    if any(re.fullmatch(r"[-+]?\d+(\.\d+)?", label) for label in labels):
        return False
    keys = {header_key(label) for label in labels}
    tokens = {
        "mark",
        "marks",
        "correct answer",
        "correct answers",
        "sl no",
        "sl",
        "s no",
        "sno",
        "si no",
    }
    if keys & tokens:
        return True
    if any("correct answer" in key for key in keys):
        return True
    return False


def _suggest_mapping_from_headers(headers: list[dict[str, Any]]) -> dict[str, int]:
    """Map fields to column indexes; prefer later TOTAL when duplicates exist."""
    suggested: dict[str, int] = {}
    for header in headers:
        field = suggest_field(header["label"])
        if not field:
            continue
        if field not in suggested or field == "total_marks":
            suggested[field] = int(header["index"])
    return suggested


def cell_value(cell: Any) -> str:
    if cell is None:
        return ""
    if isinstance(cell, datetime):
        return cell.date().isoformat()
    if isinstance(cell, float) and cell.is_integer():
        return str(int(cell))
    return str(cell).strip()


def normalize_stream(value: str) -> str | None:
    key = (value or "").strip().casefold()
    if key in {"commerce", "commorce", "com"}:
        return "commerce"
    if key in {"science", "sci"}:
        return "science"
    if not key:
        return None
    return None


def parse_marks(value: Any, maximum: int, *, required: bool = True) -> tuple[int | None, str | None]:
    if value is None or value == "":
        if required:
            return None, f"Enter marks (0–{maximum})."
        return None, None
    try:
        number = int(float(str(value).strip()))
    except ValueError:
        return None, "Marks must be a number."
    if number < 0 or number > maximum:
        return None, f"Marks must be between 0 and {maximum}."
    return number, None


def soft_phone(value: str) -> tuple[str, str | None]:
    phone = " ".join((value or "").split())
    if not phone:
        return "", None
    if len(phone) > 30:
        return phone[:30], "Phone is too long."
    digits = phone_key(phone)
    if not digits:
        return phone, "Enter a valid phone number."
    if len(digits) == 10 and digits[0] in "6789":
        return phone, None
    if 11 <= len(digits) <= 15:
        return phone, None
    return phone, "Enter a 10-digit Indian mobile, or an international number with 11–15 digits."


def looks_like_header_cell(value: Any) -> bool:
    text = normalize_header_label(value)
    if not text or len(text) > 48:
        return False
    if re.fullmatch(r"[-+]?\d+(\.\d+)?", text):
        return False
    return True


def score_header_row(values: list[Any]) -> int:
    labels = [normalize_header_label(cell) for cell in values if normalize_header_label(cell)]
    if len(labels) < 2:
        return -1
    # Title rows are usually one long merged cell.
    if len(labels) == 1 and len(labels[0]) > 40:
        return -1
    score = 0
    mapped = 0
    for label in labels:
        if not looks_like_header_cell(label):
            score -= 2
            continue
        score += 1
        field = suggest_field(label)
        if field:
            mapped += 1
            score += 3
        if is_status_header(label):
            score += 2
    if mapped == 0:
        return score - 5
    return score + mapped * 2


def _parse_optional_count(value: Any, *, field: str, maximum: int = 200) -> tuple[int | None, str | None]:
    if value is None or str(value).strip() == "":
        return None, None
    try:
        number = int(float(str(value).strip()))
    except ValueError:
        return None, f"{field} must be a number."
    if number < 0 or number > maximum:
        return None, f"{field} must be between 0 and {maximum}."
    return number, None


def validate_row_fields(
    *,
    name: str,
    roll_number: str,
    school_name: str,
    stream: str,
    class_label: str,
    subject_marks: Any,
    gk_marks: Any,
    phone: str = "",
    total_marks: Any = "",
    subject_correct: Any = "",
    gk_correct: Any = "",
    moderation: Any = "",
    subject_mark_per_question: int | None = None,
    gk_mark_per_question: int | None = None,
    subject_max: int = SUBJECT_MAX,
    gk_max: int = GK_MAX,
    qualification_percent: int | None = None,
) -> tuple[dict[str, Any], list[dict[str, str]]]:
    from app.scholarships.scoring import score_entry

    issues: list[dict[str, str]] = []
    name_text = " ".join((name or "").split())
    roll_text = " ".join((roll_number or "").split())
    school_text = " ".join((school_name or "").split())
    class_text = " ".join((class_label or "").split())
    stream_raw = " ".join((stream or "").split())
    phone_text, phone_issue = soft_phone(phone)
    subject_cap = max(1, int(subject_max or SUBJECT_MAX))
    gk_cap = max(1, int(gk_max or GK_MAX))
    total_cap = subject_cap + gk_cap

    if not name_text:
        issues.append({"field": "name", "message": "Enter a name."})
    elif len(name_text) > 120:
        issues.append({"field": "name", "message": "Name is too long."})
        name_text = name_text[:120]

    if len(roll_text) > 60:
        issues.append({"field": "roll_number", "message": "Roll number is too long."})
        roll_text = roll_text[:60]

    if not school_text:
        issues.append({"field": "school_name", "message": "Choose a school for this import."})
    elif len(school_text) > 160:
        issues.append({"field": "school_name", "message": "School name is too long."})
        school_text = school_text[:160]

    stream_value = normalize_stream(stream_raw)
    if stream_raw and stream_value is None:
        issues.append({"field": "stream", "message": "Stream must be Commerce or Science."})

    if len(class_text) > 40:
        issues.append({"field": "class_label", "message": "Class is too long."})
        class_text = class_text[:40]

    total_raw = "" if total_marks is None else str(total_marks).strip()
    subject_raw = "" if subject_marks is None else str(subject_marks).strip()
    gk_raw = "" if gk_marks is None else str(gk_marks).strip()
    moderation_raw = "" if moderation is None else str(moderation).strip()

    subject_correct_value, subject_correct_issue = _parse_optional_count(
        subject_correct, field="Subject correct answers"
    )
    if subject_correct_issue:
        issues.append({"field": "subject_correct", "message": subject_correct_issue})
    gk_correct_value, gk_correct_issue = _parse_optional_count(gk_correct, field="GK correct answers")
    if gk_correct_issue:
        issues.append({"field": "gk_correct", "message": gk_correct_issue})

    moderation_value, moderation_issue = _parse_optional_count(
        moderation_raw, field="Moderation", maximum=total_cap
    )
    if moderation_issue:
        issues.append({"field": "moderation", "message": moderation_issue})
    if moderation_value is None and not moderation_issue:
        moderation_value = 0

    subject_value: int | None = None
    gk_value: int | None = None
    sheet_total: int | None = None
    total: int | None = None
    marks_mode = "components"
    scored: dict[str, Any] = {}

    if total_raw and not subject_raw and not gk_raw:
        total, total_issue = parse_marks(total_raw, total_cap, required=True)
        if total_issue:
            issues.append({"field": "total_marks", "message": total_issue})
        else:
            # Single mark column (common in school result sheets): keep total; subject/GK blank→0.
            subject_value = 0
            gk_value = 0
            marks_mode = "total"
            sheet_total = total
            scored = score_entry(
                0,
                0,
                {
                    "subject_max": subject_cap,
                    "gk_max": gk_cap,
                    "qualification_percent": qualification_percent,
                    "subject_mark_per_question": subject_mark_per_question,
                    "gk_mark_per_question": gk_mark_per_question,
                },
                marks_mode="total",
                raw_total=total,
                moderation=moderation_value or 0,
                subject_mark_per_question=subject_mark_per_question,
                gk_mark_per_question=gk_mark_per_question,
            )
    else:
        subject_value, subject_issue = parse_marks(subject_raw, subject_cap, required=True)
        if subject_issue:
            issues.append({"field": "subject_marks", "message": subject_issue})
        gk_value, gk_issue = parse_marks(gk_raw, gk_cap, required=False)
        if gk_issue:
            issues.append({"field": "gk_marks", "message": gk_issue})
        if gk_value is None and not gk_issue:
            gk_value = 0
        if total_raw:
            sheet_total, sheet_total_issue = parse_marks(total_raw, total_cap, required=False)
            if sheet_total_issue:
                issues.append({"field": "total_marks", "message": sheet_total_issue})
            elif (
                sheet_total is not None
                and subject_value is not None
                and gk_value is not None
                and not moderation_raw
            ):
                # If moderation cell is blank, infer from final TOTAL − (subject + GK).
                inferred = sheet_total - subject_value - gk_value
                if inferred > 0:
                    moderation_value = inferred
        if subject_value is not None and gk_value is not None:
            scored = score_entry(
                subject_value,
                gk_value,
                {
                    "subject_max": subject_cap,
                    "gk_max": gk_cap,
                    "qualification_percent": qualification_percent,
                    "subject_mark_per_question": subject_mark_per_question,
                    "gk_mark_per_question": gk_mark_per_question,
                },
                marks_mode="components",
                moderation=moderation_value or 0,
                subject_mark_per_question=subject_mark_per_question,
                gk_mark_per_question=gk_mark_per_question,
            )
            total = scored.get("total_marks")

    if phone_issue:
        issues.append({"field": "phone", "message": phone_issue})

    return (
        {
            "name": name_text,
            "name_key": name_key(name_text) if name_text else "",
            "roll_number": roll_text,
            "school_name": school_text,
            "stream": stream_value or (stream_raw.casefold() if stream_raw else ""),
            "class_label": class_text,
            "subject_marks": subject_value,
            "gk_marks": gk_value,
            "subject_correct": subject_correct_value,
            "gk_correct": gk_correct_value,
            "moderation": moderation_value or 0,
            "sheet_total": sheet_total,
            "total_marks": total,
            "marks_mode": marks_mode,
            "subject_mark_per_question": scored.get("subject_mark_per_question")
            or subject_mark_per_question,
            "gk_mark_per_question": scored.get("gk_mark_per_question") or gk_mark_per_question,
            "subject_moderation_share": scored.get("subject_moderation_share"),
            "gk_moderation_share": scored.get("gk_moderation_share"),
            "moderated_subject": scored.get("moderated_subject"),
            "moderated_gk": scored.get("moderated_gk"),
            "percentage": scored.get("percentage"),
            "qualified": scored.get("qualified"),
            "phone": phone_text,
            "issues": issues,
        },
        issues,
    )


def io_bytes(payload: bytes):
    import io

    return io.BytesIO(payload)


def exclude_status_value(value: str) -> bool:
    """Legacy helper — status text no longer excludes rows (qualification is %-based)."""
    return False


def _row_included_from_status(cells: list[str], status_index: int | None) -> bool:
    # Status column is ignored for eligibility; include all non-empty data rows.
    # Empty junk (no cells with content) is already skipped by the inspector.
    del cells, status_index
    return True


def _inspect_worksheet(sheet, *, sheet_name: str) -> dict[str, Any] | None:
    all_rows: list[tuple[int, list[Any]]] = []
    for row_number, values in enumerate(sheet.iter_rows(values_only=True), start=1):
        all_rows.append((row_number, list(values or [])))
    if not all_rows:
        return None

    best_index = 0
    best_score = -10_000
    scan_limit = min(HEADER_SCAN_ROWS, len(all_rows))
    for i in range(scan_limit):
        score = score_header_row(all_rows[i][1])
        if score > best_score:
            best_score = score
            best_index = i
    if best_score < 2:
        return None

    header_row_number, header_values = all_rows[best_index]
    data_start = best_index + 1
    sub_values: list[Any] | None = None
    if data_start < len(all_rows) and is_subheader_row(all_rows[data_start][1]):
        sub_values = all_rows[data_start][1]
        data_start += 1

    composed = compose_header_labels(header_values, sub_values)
    headers: list[dict[str, Any]] = []
    status_index: int | None = None
    for index, label in enumerate(composed):
        if not label:
            continue
        headers.append({"index": index, "label": label})
        if is_status_header(label) and status_index is None:
            status_index = index
    suggested = _suggest_mapping_from_headers(headers)
    mark_weights = detect_mark_weights(headers)

    raw_rows: list[dict[str, Any]] = []
    for row_number, values in all_rows[data_start:]:
        if not any(cell_value(cell) for cell in values):
            continue
        if is_subheader_row(values):
            continue
        if score_header_row(values) >= best_score and best_score >= 4:
            continue
        cells = [cell_value(cell) for cell in values]
        raw_rows.append(
            {
                "source_row": row_number,
                "cells": cells,
                "included": _row_included_from_status(cells, status_index),
            }
        )

    if not raw_rows or not headers:
        return None

    if not mark_weights:
        mark_weights = infer_mark_weights_from_rows(raw_rows, suggested)

    sample = [
        {"source_row": raw["source_row"], "cells": raw["cells"], "included": raw["included"]}
        for raw in raw_rows[:5]
    ]

    return {
        "id": new_id(),
        "name": sheet_name,
        "included": True,
        "headers": headers,
        "header_row": header_row_number,
        "suggested_mapping": suggested,
        "column_mapping": dict(suggested),
        "status_column_index": status_index,
        "mark_weights": mark_weights,
        "raw_rows": raw_rows,
        "sample_rows": sample,
        "rows": [],
        "defaults": {
            "school_name": "",
            "exam_date": "",
            "class_label": "",
            "stream": "",
        },
    }


def inspect_workbook(payload: bytes) -> dict[str, Any]:
    """Back-compat helper: inspect the first usable sheet only."""
    workbook = inspect_workbook_sheets(payload)
    sheets = workbook.get("sheets") or []
    if not sheets:
        raise AppError(422, "scholarship.empty", "No student rows were found in that sheet.")
    first = sheets[0]
    return {
        "headers": first["headers"],
        "header_row": first["header_row"],
        "suggested_mapping": first["suggested_mapping"],
        "status_column_index": first.get("status_column_index"),
        "raw_rows": first["raw_rows"],
    }


def inspect_workbook_sheets(payload: bytes) -> dict[str, Any]:
    try:
        # Not read_only: we need full sheet access for multi-sheet parsing.
        book = load_workbook(io_bytes(payload), data_only=True, read_only=False)
    except Exception as exc:  # noqa: BLE001
        raise AppError(422, "scholarship.file", "Could not read that Excel file.") from exc

    sheets: list[dict[str, Any]] = []
    total_rows = 0
    for sheet_name in book.sheetnames:
        sheet = book[sheet_name]
        inspected = _inspect_worksheet(sheet, sheet_name=sheet_name)
        if inspected is None:
            continue
        total_rows += len(inspected["raw_rows"])
        if total_rows > MAX_ROWS:
            raise AppError(
                422,
                "scholarship.too_many_rows",
                f"This workbook has more than {MAX_ROWS} student rows across sheets. Split it and upload again.",
            )
        sheets.append(inspected)
    if not sheets:
        raise AppError(
            422,
            "scholarship.empty",
            "No usable sheets with Name/Mark columns were found in that workbook.",
        )
    return {"sheets": sheets}


def sheet_setup_ready(sheet: dict[str, Any]) -> bool:
    if not sheet.get("included", True):
        return True
    defaults = sheet.get("defaults") or {}
    return mapping_complete(sheet.get("column_mapping") or {}) and bool(
        (defaults.get("school_name") or "").strip()
    )


def flatten_sheet_rows(sheets: list[dict[str, Any]]) -> list[dict[str, Any]]:
    flat: list[dict[str, Any]] = []
    for sheet in sheets:
        if not sheet.get("included", True):
            continue
        for row in sheet.get("rows") or []:
            flat.append(
                {
                    **row,
                    "sheet_id": sheet.get("id"),
                    "sheet_name": sheet.get("name") or "",
                }
            )
    return assign_ranks_to_rows(flat)


def rebuild_sheet_rows(
    sheet: dict[str, Any],
    *,
    subject_max: int = SUBJECT_MAX,
    gk_max: int = GK_MAX,
    qualification_percent: int | None = None,
    subject_mark_per_question: int | None = None,
    gk_mark_per_question: int | None = None,
) -> dict[str, Any]:
    next_sheet = dict(sheet)
    if not sheet.get("included", True):
        next_sheet["rows"] = []
        return next_sheet
    if not sheet_setup_ready(sheet):
        next_sheet["rows"] = []
        return next_sheet
    weights = sheet.get("mark_weights") or {}
    next_sheet["rows"] = build_rows_from_raw(
        raw_rows=sheet.get("raw_rows") or [],
        mapping=sheet.get("column_mapping") or {},
        defaults=sheet.get("defaults") or {},
        existing_rows=sheet.get("rows") or [],
        subject_max=subject_max,
        gk_max=gk_max,
        qualification_percent=qualification_percent,
        subject_mark_per_question=subject_mark_per_question or weights.get("subject"),
        gk_mark_per_question=gk_mark_per_question or weights.get("gk"),
    )
    return next_sheet


def mapping_complete(mapping: dict[str, Any]) -> bool:
    if mapping.get("name") is None:
        return False
    has_split = mapping.get("subject_marks") is not None
    has_total = mapping.get("total_marks") is not None
    return has_split or has_total


def build_rows_from_raw(
    *,
    raw_rows: list[dict[str, Any]],
    mapping: dict[str, Any],
    defaults: dict[str, Any],
    existing_rows: list[dict[str, Any]] | None = None,
    subject_max: int = SUBJECT_MAX,
    gk_max: int = GK_MAX,
    qualification_percent: int | None = None,
    subject_mark_per_question: int | None = None,
    gk_mark_per_question: int | None = None,
) -> list[dict[str, Any]]:
    if not mapping_complete(mapping):
        raise AppError(
            422,
            "scholarship.mapping",
            "Map Name and either Subject Marks (and optional GK) or a Total/Mark column.",
        )
    school = " ".join((defaults.get("school_name") or "").split())
    default_class = " ".join((defaults.get("class_label") or "").split())
    default_stream = " ".join((defaults.get("stream") or "").split())
    by_source = {row.get("source_row"): row for row in (existing_rows or [])}

    built: list[dict[str, Any]] = []
    for raw in raw_rows:
        cells = raw.get("cells") or []

        def col(field: str) -> str:
            index = mapping.get(field)
            if index is None:
                return ""
            try:
                index = int(index)
            except (TypeError, ValueError):
                return ""
            if index < 0 or index >= len(cells):
                return ""
            return str(cells[index] or "").strip()

        prior = by_source.get(raw.get("source_row")) or {}
        stream_value = col("stream") or default_stream
        class_value = col("class_label") or default_class
        moderation_value = col("moderation")
        if "moderation" in prior and prior.get("moderation") is not None and moderation_value == "":
            # Preserve an edited moderation when the sheet cell was blank.
            moderation_value = prior.get("moderation")
        elif "moderation" in prior and mapping.get("moderation") is None:
            moderation_value = prior.get("moderation")
        fields, _issues = validate_row_fields(
            name=col("name"),
            roll_number=col("roll_number"),
            school_name=school,
            stream=stream_value,
            class_label=class_value,
            subject_marks=col("subject_marks"),
            gk_marks=col("gk_marks"),
            phone=col("phone"),
            total_marks=col("total_marks"),
            subject_correct=col("subject_correct"),
            gk_correct=col("gk_correct"),
            moderation=moderation_value,
            subject_mark_per_question=subject_mark_per_question,
            gk_mark_per_question=gk_mark_per_question,
            subject_max=subject_max,
            gk_max=gk_max,
            qualification_percent=qualification_percent,
        )
        if "included" in prior:
            included = bool(prior.get("included"))
        else:
            included = bool(raw.get("included", True))
        built.append(
            {
                "id": prior.get("id") or new_id(),
                "source_row": raw.get("source_row"),
                "included": included,
                **fields,
            }
        )
    return assign_ranks_to_rows(built)


def revalidate_row(
    row: dict[str, Any],
    defaults: dict[str, Any] | None = None,
    *,
    subject_max: int = SUBJECT_MAX,
    gk_max: int = GK_MAX,
    qualification_percent: int | None = None,
) -> dict[str, Any]:
    defaults = defaults or {}
    school = row.get("school_name") or defaults.get("school_name") or ""
    stream = row.get("stream")
    if stream in (None, "") and defaults.get("stream"):
        stream = defaults.get("stream")
    class_label = row.get("class_label")
    if class_label in (None, "") and defaults.get("class_label"):
        class_label = defaults.get("class_label")
    # If subject/gk are both 0 but total is set, treat as total-only row.
    total_only = ""
    subject = row.get("subject_marks") if row.get("subject_marks") is not None else ""
    gk = row.get("gk_marks") if row.get("gk_marks") is not None else ""
    sheet_total = row.get("sheet_total")
    if (
        row.get("marks_mode") == "total"
        or (
            row.get("total_marks") is not None
            and (subject in ("", 0, "0"))
            and (gk in ("", 0, "0"))
        )
    ):
        total_only = row.get("sheet_total")
        if total_only in (None, ""):
            total_only = row.get("total_marks")
        subject = ""
        gk = ""
    elif sheet_total not in (None, ""):
        total_only = sheet_total
    fields, _issues = validate_row_fields(
        name=row.get("name") or "",
        roll_number=row.get("roll_number") or "",
        school_name=school,
        stream=stream or "",
        class_label=class_label or "",
        subject_marks=subject,
        gk_marks=gk,
        phone=row.get("phone") or "",
        total_marks=total_only,
        subject_correct=row.get("subject_correct"),
        gk_correct=row.get("gk_correct"),
        moderation=row.get("moderation"),
        subject_mark_per_question=row.get("subject_mark_per_question"),
        gk_mark_per_question=row.get("gk_mark_per_question"),
        subject_max=subject_max,
        gk_max=gk_max,
        qualification_percent=qualification_percent,
    )
    return {**row, **fields}


def assign_ranks_to_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Competition ranking by total_marks (ties share rank; next rank skips)."""
    result = [dict(row) for row in rows]
    for row in result:
        row["rank"] = None
    scored = [
        (index, row)
        for index, row in enumerate(rows)
        if row.get("total_marks") is not None and row.get("included", True)
    ]
    scored.sort(
        key=lambda item: (
            -int(item[1].get("total_marks") or 0),
            (item[1].get("name_key") or ""),
            item[0],
        )
    )
    last_total = object()
    last_rank = 0
    for position, (index, row) in enumerate(scored, start=1):
        total = row.get("total_marks")
        if total != last_total:
            last_rank = position
            last_total = total
        result[index]["rank"] = last_rank
    return result


def assign_ranks_to_entries(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return assign_ranks_to_rows([{**row, "included": True} for row in entries])
