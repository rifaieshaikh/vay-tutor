"""Scholarship exams, XLSX import, marksheet images, and WhatsApp send."""

from __future__ import annotations

import hashlib
import io
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, File, Request, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from pydantic import BaseModel, Field

from app.deps import current_user, db, institute_resource, new_id, require, settings, write_audit
from app.errors import AppError
from app.integrations.whatsapp import engine as wa_engine
from app.integrations.whatsapp.profiles import (
    SCHOLARSHIP_MARKSHEET_KEY,
    SCHOLARSHIP_MARKSHEET_NOT_QUALIFIED_KEY,
)
from app.scholarships.importing import (
    GK_MAX,
    SUBJECT_MAX,
    assign_ranks_to_entries,
    assign_ranks_to_rows,
    flatten_sheet_rows,
    inspect_workbook_sheets,
    rebuild_sheet_rows,
    revalidate_row,
    sheet_setup_ready,
)
from app.scholarships.marksheet import RENDER_VERSION, caption_for, render_marksheet
from app.scholarships.scoring import (
    exam_scoring_defaults,
    infer_marks_mode,
    normalize_exam_settings,
    score_entry,
)
from app.security import name_key, phone_key

router = APIRouter(prefix="/api/v1")


class ExamBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    exam_date: str = ""
    notes: str = ""


class ExamPatch(BaseModel):
    title: str | None = None
    exam_date: str | None = None
    notes: str | None = None
    subject_max: int | None = None
    gk_max: int | None = None
    subject_mark_per_question: int | None = None
    gk_mark_per_question: int | None = None
    qualification_percent: int | None = None
    # Accepted but ignored — moderation is per student from the sheet / entry edit.
    subject_moderation: int | None = None
    gk_moderation: int | None = None


class EntryPatch(BaseModel):
    name: str | None = None
    roll_number: str | None = None
    school_name: str | None = None
    stream: str | None = None
    class_label: str | None = None
    subject_marks: int | None = None
    gk_marks: int | None = None
    subject_correct: int | None = None
    gk_correct: int | None = None
    moderation: int | None = None
    phone: str | None = None


class PublishBody(BaseModel):
    entry_ids: list[str] = Field(default_factory=list)


class SendBody(BaseModel):
    phone: str = Field(min_length=8, max_length=30)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _text(value: str | None, limit: int, field: str) -> str:
    text = " ".join((value or "").split())
    if len(text) > limit:
        raise AppError(422, "scholarship.field", f"{field} is too long.", field=field)
    return text


def _exam_date(value: str | None) -> str:
    """A scholarship exam date is blank or a real calendar date written YYYY-MM-DD."""
    text = (value or "").strip()
    if not text:
        return ""
    try:
        if len(text) != 10:
            raise ValueError
        return datetime.strptime(text, "%Y-%m-%d").date().isoformat()
    except ValueError:
        raise AppError(
            422, "scholarship.exam_date", "Enter the exam date as a real date (YYYY-MM-DD).", field="exam_date"
        ) from None


def _stream(value: str, *, allow_empty: bool = False) -> str:
    from app.scholarships.importing import normalize_stream

    text = " ".join((value or "").split())
    if not text:
        if allow_empty:
            return ""
        raise AppError(422, "scholarship.stream", "Stream must be Commerce or Science.", field="stream")
    key = normalize_stream(text)
    if key:
        return key
    raise AppError(422, "scholarship.stream", "Stream must be Commerce or Science.", field="stream")


def _marks(value, field: str, maximum: int) -> int:
    from app.scholarships.importing import parse_marks

    number, issue = parse_marks(value, maximum)
    if issue or number is None:
        raise AppError(422, "scholarship.marks", issue or f"Enter {field}.", field=field)
    return number


def _valid_phone(value: str) -> str:
    phone = _text(value, 30, "phone")
    digits = phone_key(phone)
    if not digits:
        raise AppError(422, "scholarship.phone", "Enter a valid phone number.", field="phone")
    if len(digits) == 10 and digits[0] in "6789":
        return phone
    if 11 <= len(digits) <= 15:
        return phone
    raise AppError(
        422,
        "scholarship.phone",
        "Enter a 10-digit Indian mobile number, or an international number with 11–15 digits.",
        field="phone",
    )


RENDERED_FIELDS = (
    "name",
    "roll_number",
    "school_name",
    "stream",
    "class_label",
    "subject_marks",
    "gk_marks",
    "moderated_subject",
    "moderated_gk",
    "total_marks",
    "qualified",
)


def _exam_public(row: dict, entry_count: int = 0) -> dict:
    settings = normalize_exam_settings(row)
    return {
        "id": row["_id"],
        "title": row.get("title") or "",
        "exam_date": row.get("exam_date") or "",
        "notes": row.get("notes") or "",
        "subject_max": settings["subject_max"],
        "gk_max": settings["gk_max"],
        "subject_mark_per_question": settings["subject_mark_per_question"],
        "gk_mark_per_question": settings["gk_mark_per_question"],
        "subject_moderation": 0,
        "gk_moderation": 0,
        "qualification_percent": settings["qualification_percent"],
        "entry_count": entry_count,
        "created_at": row.get("created_at").isoformat() if row.get("created_at") else None,
    }


def _entry_public(row: dict) -> dict:
    raw_subject = row.get("subject_marks")
    raw_gk = row.get("gk_marks")
    moderated_subject = row.get("moderated_subject")
    moderated_gk = row.get("moderated_gk")
    if moderated_subject is None:
        moderated_subject = raw_subject
    if moderated_gk is None:
        moderated_gk = raw_gk
    return {
        "id": row["_id"],
        "exam_id": row["exam_id"],
        "name": row.get("name") or "",
        "roll_number": row.get("roll_number") or "",
        "school_name": row.get("school_name") or "",
        "stream": row.get("stream") or "",
        "class_label": row.get("class_label") or "",
        "subject_marks": raw_subject,
        "gk_marks": raw_gk,
        "subject_correct": row.get("subject_correct"),
        "gk_correct": row.get("gk_correct"),
        "moderation": int(row.get("moderation") or 0),
        "subject_moderation_share": row.get("subject_moderation_share"),
        "gk_moderation_share": row.get("gk_moderation_share"),
        "subject_mark_per_question": row.get("subject_mark_per_question"),
        "gk_mark_per_question": row.get("gk_mark_per_question"),
        "moderated_subject": moderated_subject,
        "moderated_gk": moderated_gk,
        "sheet_total": row.get("sheet_total"),
        "total_marks": row.get("total_marks"),
        "percentage": row.get("percentage"),
        "qualified": row.get("qualified"),
        "marks_mode": row.get("marks_mode") or "components",
        "rank": row.get("rank"),
        "phone": row.get("phone") or "",
        "status": row.get("status") or "draft",
        "send_status": row.get("send_status") or "not_sent",
        "last_sent_at": row.get("last_sent_at").isoformat() if row.get("last_sent_at") else None,
        "last_error": row.get("last_error") or "",
        "marksheet_file_id": row.get("marksheet_file_id"),
    }


def _import_defaults(defaults: dict | None) -> dict:
    defaults = defaults or {}
    return {
        "school_name": defaults.get("school_name") or "",
        "exam_date": defaults.get("exam_date") or "",
        "class_label": defaults.get("class_label") or "",
        "stream": defaults.get("stream") or "",
    }


def _sheet_public(sheet: dict) -> dict:
    rows = sheet.get("rows") or []
    included = [item for item in rows if item.get("included")]
    invalid = [item for item in included if item.get("issues")]
    mapping = sheet.get("column_mapping") or {}
    return {
        "id": sheet.get("id"),
        "name": sheet.get("name") or "",
        "included": bool(sheet.get("included", True)),
        "headers": sheet.get("headers") or [],
        "header_row": sheet.get("header_row"),
        "column_mapping": mapping,
        "suggested_mapping": sheet.get("suggested_mapping") or {},
        "mark_weights": sheet.get("mark_weights") or {},
        "defaults": _import_defaults(sheet.get("defaults")),
        "setup_ready": sheet_setup_ready(sheet),
        "raw_row_count": len(sheet.get("raw_rows") or []),
        "sample_rows": sheet.get("sample_rows") or [],
        "row_count": len(rows),
        "included_count": len(included),
        "invalid_count": len(invalid),
        "rows": rows,
    }


def _import_public(row: dict) -> dict:
    sheets = row.get("sheets") or []
    # Legacy single-sheet imports.
    if not sheets and (row.get("raw_rows") or row.get("headers")):
        sheets = [
            {
                "id": "legacy",
                "name": "Sheet1",
                "included": True,
                "headers": row.get("headers") or [],
                "header_row": row.get("header_row"),
                "column_mapping": row.get("column_mapping") or {},
                "suggested_mapping": row.get("column_mapping") or {},
                "defaults": row.get("defaults") or {},
                "raw_rows": row.get("raw_rows") or [],
                "sample_rows": (row.get("raw_rows") or [])[:5],
                "rows": row.get("rows") or [],
            }
        ]
    flat_rows = row.get("rows") or flatten_sheet_rows(sheets)
    included = [item for item in flat_rows if item.get("included")]
    invalid = [item for item in included if item.get("issues")]
    active = [sheet for sheet in sheets if sheet.get("included", True)]
    mapping_ready = bool(active) and all(sheet_setup_ready(sheet) for sheet in active)
    return {
        "id": row["_id"],
        "exam_id": row["exam_id"],
        "filename": row.get("filename") or "",
        "state": row.get("state") or "needs_setup",
        "sheets": [_sheet_public(sheet) for sheet in sheets],
        "mapping_ready": mapping_ready,
        "row_count": len(flat_rows),
        "raw_row_count": sum(len(sheet.get("raw_rows") or []) for sheet in active),
        "included_count": len(included),
        "invalid_count": len(invalid),
        "rows": flat_rows,
        "created_at": row.get("created_at").isoformat() if row.get("created_at") else None,
        "committed_at": row.get("committed_at").isoformat() if row.get("committed_at") else None,
        "discarded_at": row.get("discarded_at").isoformat() if row.get("discarded_at") else None,
    }


async def _ensure_exam_settings(request: Request, exam: dict) -> dict:
    defaults = exam_scoring_defaults()
    missing = [key for key in defaults if exam.get(key) is None]
    if not missing:
        return exam
    settings = normalize_exam_settings(exam)
    await db(request).scholarship_exams.update_one({"_id": exam["_id"]}, {"$set": settings})
    exam.update(settings)
    return exam


def _score_fields_for_entry(entry: dict, exam: dict) -> dict:
    mode = infer_marks_mode(
        subject_marks=entry.get("subject_marks"),
        gk_marks=entry.get("gk_marks"),
        total_marks=entry.get("sheet_total") if entry.get("sheet_total") is not None else entry.get("total_marks"),
        marks_mode=entry.get("marks_mode"),
    )
    raw_total = None
    if mode == "total":
        raw_total = entry.get("sheet_total")
        if raw_total is None:
            raw_total = entry.get("total_marks")
    return score_entry(
        entry.get("subject_marks") or 0,
        entry.get("gk_marks") or 0,
        exam,
        marks_mode=mode,
        raw_total=raw_total,
        moderation=entry.get("moderation") or 0,
        subject_mark_per_question=entry.get("subject_mark_per_question"),
        gk_mark_per_question=entry.get("gk_mark_per_question"),
    )


async def _recompute_exam_results(request: Request, exam_id: str, exam: dict | None = None) -> None:
    if exam is None:
        exam = await db(request).scholarship_exams.find_one({"_id": exam_id})
    if exam is None:
        return
    exam = await _ensure_exam_settings(request, exam)
    rows = await db(request).scholarship_entries.find({"exam_id": exam_id}).to_list(length=5000)
    scored_rows = []
    for row in rows:
        scored = {**row, **_score_fields_for_entry(row, exam)}
        scored_rows.append(scored)
    ranked = assign_ranks_to_entries(scored_rows)
    for row in ranked:
        await db(request).scholarship_entries.update_one(
            {"_id": row["_id"]},
            {
                "$set": {
                    "marks_mode": row.get("marks_mode"),
                    "moderation": row.get("moderation") or 0,
                    "subject_moderation_share": row.get("subject_moderation_share"),
                    "gk_moderation_share": row.get("gk_moderation_share"),
                    "subject_mark_per_question": row.get("subject_mark_per_question"),
                    "gk_mark_per_question": row.get("gk_mark_per_question"),
                    "moderated_subject": row.get("moderated_subject"),
                    "moderated_gk": row.get("moderated_gk"),
                    "total_marks": row.get("total_marks"),
                    "percentage": row.get("percentage"),
                    "qualified": row.get("qualified"),
                    "rank": row.get("rank"),
                    "marksheet_file_id": None,
                }
            },
        )


def _import_summary(row: dict) -> dict:
    payload = _import_public(row)
    payload.pop("rows", None)
    return payload


async def _owned_import(request: Request, actor: dict, import_id: str) -> dict:
    item = await db(request).scholarship_imports.find_one(
        {"_id": import_id, "institute_id": actor["institute_id"]}
    )
    if item is None:
        raise AppError(404, "not_found", "That record was not found.")
    return item


async def _owned_exam(request: Request, actor: dict, exam_id: str) -> dict:
    exam = await db(request).scholarship_exams.find_one(
        {"_id": exam_id, "institute_id": actor["institute_id"]}
    )
    if exam is None:
        raise AppError(404, "not_found", "That record was not found.")
    return exam


async def _owned_entry(request: Request, actor: dict, entry_id: str) -> dict:
    entry = await db(request).scholarship_entries.find_one(
        {"_id": entry_id, "institute_id": actor["institute_id"]}
    )
    if entry is None:
        raise AppError(404, "not_found", "That record was not found.")
    return entry


@router.get("/scholarship-exams")
async def list_exams(request: Request) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    rows = (
        await db(request)
        .scholarship_exams.find({"institute_id": actor["institute_id"]})
        .sort([("exam_date", -1), ("created_at", -1)])
        .to_list(length=500)
    )
    counts: dict[str, int] = {}
    if rows:
        pipeline = [
            {"$match": {"exam_id": {"$in": [row["_id"] for row in rows]}}},
            {"$group": {"_id": "$exam_id", "count": {"$sum": 1}}},
        ]
        for item in await db(request).scholarship_entries.aggregate(pipeline).to_list(length=500):
            counts[item["_id"]] = item["count"]
    return {"items": [_exam_public(row, counts.get(row["_id"], 0)) for row in rows]}


@router.post("/scholarship-exams")
async def create_exam(request: Request, body: ExamBody) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    title = _text(body.title, 120, "title")
    if not title:
        raise AppError(422, "scholarship.title", "Enter a title.", field="title")
    exam = {
        "_id": new_id(),
        "institute_id": actor["institute_id"],
        "title": title,
        "exam_date": _exam_date(body.exam_date),
        "notes": _text(body.notes, 500, "notes"),
        **exam_scoring_defaults(),
        "created_at": _now(),
        "created_by": actor["_id"],
    }
    await db(request).scholarship_exams.insert_one(exam)
    await write_audit(request, actor, "scholarship.exam.create", None, exam, institute_resource(actor))
    return _exam_public(exam, 0)


@router.get("/scholarship-exams/import-template")
async def import_template(request: Request):
    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    book = Workbook()
    sheet = book.active
    sheet.title = "Scholarship"
    sheet.append(
        ["Name", "Roll Number", "Mobile", "Class", "Stream", "Subject Marks", "GK Marks"]
    )
    sheet.append(["Sample Student", "R001", "9876543210", "+2", "Commerce", 72, 18])
    buffer = io.BytesIO()
    book.save(buffer)
    buffer.seek(0)
    return StreamingResponse(
        buffer,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="scholarship-import-template.xlsx"'},
    )


@router.get("/scholarship-exams/{exam_id}")
async def get_exam(request: Request, exam_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    exam = await _ensure_exam_settings(request, await _owned_exam(request, actor, exam_id))
    count = await db(request).scholarship_entries.count_documents({"exam_id": exam_id})
    return _exam_public(exam, count)


@router.patch("/scholarship-exams/{exam_id}")
async def patch_exam(request: Request, exam_id: str, body: ExamPatch) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    exam = await _ensure_exam_settings(request, await _owned_exam(request, actor, exam_id))
    updates: dict = {}
    if body.title is not None:
        title = _text(body.title, 120, "title")
        if not title:
            raise AppError(422, "scholarship.title", "Enter a title.", field="title")
        updates["title"] = title
    if body.exam_date is not None:
        updates["exam_date"] = _exam_date(body.exam_date)
    if body.notes is not None:
        updates["notes"] = _text(body.notes, 500, "notes")

    settings = normalize_exam_settings(exam)
    scoring_changed = False
    if body.subject_max is not None:
        if body.subject_max < 1:
            raise AppError(422, "scholarship.subject_max", "Subject max must be at least 1.", field="subject_max")
        settings["subject_max"] = int(body.subject_max)
        scoring_changed = True
    if body.gk_max is not None:
        if body.gk_max < 1:
            raise AppError(422, "scholarship.gk_max", "GK max must be at least 1.", field="gk_max")
        settings["gk_max"] = int(body.gk_max)
        scoring_changed = True
    if body.subject_mark_per_question is not None:
        if body.subject_mark_per_question < 1:
            raise AppError(
                422,
                "scholarship.subject_mark_per_question",
                "Subject marks per question must be at least 1.",
                field="subject_mark_per_question",
            )
        settings["subject_mark_per_question"] = int(body.subject_mark_per_question)
        scoring_changed = True
    if body.gk_mark_per_question is not None:
        if body.gk_mark_per_question < 1:
            raise AppError(
                422,
                "scholarship.gk_mark_per_question",
                "GK marks per question must be at least 1.",
                field="gk_mark_per_question",
            )
        settings["gk_mark_per_question"] = int(body.gk_mark_per_question)
        scoring_changed = True
    if body.qualification_percent is not None:
        if body.qualification_percent < 0 or body.qualification_percent > 100:
            raise AppError(
                422,
                "scholarship.qualification_percent",
                "Qualification percent must be between 0 and 100.",
                field="qualification_percent",
            )
        settings["qualification_percent"] = int(body.qualification_percent)
        scoring_changed = True
    # Exam-level moderation is no longer applied; keep stored values at 0.
    settings["subject_moderation"] = 0
    settings["gk_moderation"] = 0

    if scoring_changed:
        updates.update(settings)
    if not updates:
        count = await db(request).scholarship_entries.count_documents({"exam_id": exam_id})
        return _exam_public(exam, count)

    await db(request).scholarship_exams.update_one({"_id": exam_id}, {"$set": updates})
    exam.update(updates)
    if scoring_changed:
        await _recompute_exam_results(request, exam_id, exam)
    await write_audit(
        request,
        actor,
        "scholarship.exam.patch",
        None,
        {"exam_id": exam_id, "scoring_changed": scoring_changed},
        institute_resource(actor),
    )
    count = await db(request).scholarship_entries.count_documents({"exam_id": exam_id})
    return _exam_public(exam, count)


@router.get("/scholarship-exams/{exam_id}/entries")
async def list_entries(request: Request, exam_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    exam = await _ensure_exam_settings(request, await _owned_exam(request, actor, exam_id))
    rows = (
        await db(request)
        .scholarship_entries.find({"exam_id": exam_id, "institute_id": actor["institute_id"]})
        .sort([("rank", 1), ("name_key", 1)])
        .to_list(length=5000)
    )
    if any(row.get("qualified") is None for row in rows):
        await _recompute_exam_results(request, exam_id, exam)
        rows = (
            await db(request)
            .scholarship_entries.find({"exam_id": exam_id, "institute_id": actor["institute_id"]})
            .sort([("rank", 1), ("name_key", 1)])
            .to_list(length=5000)
        )
    return {"items": [_entry_public(row) for row in rows]}


class ImportRowPatch(BaseModel):
    id: str
    included: bool | None = None
    name: str | None = None
    roll_number: str | None = None
    phone: str | None = None
    stream: str | None = None
    class_label: str | None = None
    subject_marks: int | float | str | None = None
    gk_marks: int | float | str | None = None
    subject_correct: int | float | str | None = None
    gk_correct: int | float | str | None = None
    moderation: int | float | str | None = None


class ImportDefaultsPatch(BaseModel):
    school_name: str | None = None
    exam_date: str | None = None
    class_label: str | None = None
    stream: str | None = None


class ImportSheetPatch(BaseModel):
    id: str
    included: bool | None = None
    column_mapping: dict[str, int | None] | None = None
    defaults: ImportDefaultsPatch | None = None


class ImportPatch(BaseModel):
    sheets: list[ImportSheetPatch] = Field(default_factory=list)
    # Legacy single-sheet fields (still accepted).
    column_mapping: dict[str, int | None] | None = None
    defaults: ImportDefaultsPatch | None = None
    rows: list[ImportRowPatch] = Field(default_factory=list)


@router.get("/scholarship-exams/{exam_id}/imports")
async def list_imports(request: Request, exam_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    await _owned_exam(request, actor, exam_id)
    rows = (
        await db(request)
        .scholarship_imports.find({"exam_id": exam_id, "institute_id": actor["institute_id"]})
        .sort([("created_at", -1)])
        .to_list(length=100)
    )
    return {"items": [_import_summary(row) for row in rows]}


@router.get("/scholarship-exams/{exam_id}/schools")
async def list_schools(request: Request, exam_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    await _owned_exam(request, actor, exam_id)
    pipeline = [
        {"$match": {"institute_id": actor["institute_id"], "school_name": {"$nin": ["", None]}}},
        {"$group": {"_id": "$school_name"}},
        {"$sort": {"_id": 1}},
        {"$limit": 500},
    ]
    rows = await db(request).scholarship_entries.aggregate(pipeline).to_list(length=500)
    return {"items": [row["_id"] for row in rows if row.get("_id")]}


@router.post("/scholarship-exams/{exam_id}/imports")
async def upload_import(request: Request, exam_id: str, file: UploadFile = File(...)) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    exam = await _owned_exam(request, actor, exam_id)
    filename = file.filename or "import.xlsx"
    if not filename.lower().endswith((".xlsx", ".xlsm")):
        raise AppError(422, "scholarship.file", "Upload an Excel .xlsx file.")
    payload = await file.read()
    if not payload:
        raise AppError(422, "scholarship.file", "The uploaded file is empty.")
    if len(payload) > 25 * 1024 * 1024:
        raise AppError(422, "scholarship.file", "That file is too large.")
    inspected = inspect_workbook_sheets(payload)
    sheets = inspected["sheets"]
    for sheet in sheets:
        sheet["defaults"] = {
            "school_name": "",
            "exam_date": exam.get("exam_date") or "",
            "class_label": "",
            "stream": "",
        }

    file_id = new_id()
    folder = Path(settings(request).data_dir) / "files"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{file_id}.xlsx"
    path.write_bytes(payload)
    await db(request).files.insert_one(
        {
            "_id": file_id,
            "institute_id": actor["institute_id"],
            "kind": "scholarship_import_xlsx",
            "sha256": hashlib.sha256(payload).hexdigest(),
            "path": str(path),
            "filename": filename,
            "created_at": _now(),
            "scope": {"institute_id": actor["institute_id"]},
            "exam_id": exam_id,
        }
    )
    import_id = new_id()
    state = "needs_setup"
    flat_rows: list = []
    doc = {
        "_id": import_id,
        "institute_id": actor["institute_id"],
        "exam_id": exam_id,
        "filename": filename,
        "file_id": file_id,
        "state": state,
        "sheets": sheets,
        "rows": flat_rows,
        "created_at": _now(),
        "created_by": actor["_id"],
        "committed_at": None,
        "discarded_at": None,
    }
    await db(request).scholarship_imports.insert_one(doc)
    await write_audit(
        request,
        actor,
        "scholarship.import.upload",
        None,
        {
            "exam_id": exam_id,
            "import_id": import_id,
            "sheets": len(sheets),
            "rows": sum(len(sheet.get("raw_rows") or []) for sheet in sheets),
        },
        institute_resource(actor),
    )
    return _import_public(doc)


@router.get("/scholarship-imports/{import_id}")
async def get_import(request: Request, import_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    item = await _owned_import(request, actor, import_id)
    return _import_public(item)


def _apply_defaults_patch(defaults: dict, patch: ImportDefaultsPatch) -> dict:
    next_defaults = dict(defaults or {})
    if patch.school_name is not None:
        next_defaults["school_name"] = _text(patch.school_name, 160, "school_name")
    if patch.exam_date is not None:
        next_defaults["exam_date"] = _exam_date(patch.exam_date)
    if patch.class_label is not None:
        next_defaults["class_label"] = _text(patch.class_label, 40, "class_label")
    if patch.stream is not None:
        next_defaults["stream"] = (
            _stream(patch.stream, allow_empty=True) if patch.stream.strip() else ""
        )
    return next_defaults


def _apply_mapping_patch(mapping: dict, patch: dict[str, int | None]) -> dict[str, int]:
    cleaned: dict[str, int] = {}
    for field, index in patch.items():
        if index is None:
            continue
        cleaned[field] = int(index)
    return cleaned


@router.patch("/scholarship-imports/{import_id}")
async def patch_import(request: Request, import_id: str, body: ImportPatch) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    item = await _owned_import(request, actor, import_id)
    if item.get("state") not in {"needs_setup", "needs_review"}:
        raise AppError(422, "scholarship.import.locked", "This import can no longer be edited.")

    sheets = list(item.get("sheets") or [])
    if not sheets and (item.get("raw_rows") or item.get("headers")):
        sheets = [
            {
                "id": "legacy",
                "name": "Sheet1",
                "included": True,
                "headers": item.get("headers") or [],
                "header_row": item.get("header_row"),
                "column_mapping": item.get("column_mapping") or {},
                "suggested_mapping": item.get("column_mapping") or {},
                "defaults": item.get("defaults") or {},
                "raw_rows": item.get("raw_rows") or [],
                "sample_rows": (item.get("raw_rows") or [])[:5],
                "rows": item.get("rows") or [],
            }
        ]

    exam = await _ensure_exam_settings(
        request, await _owned_exam(request, actor, item["exam_id"])
    )
    exam_settings = normalize_exam_settings(exam)
    subject_max = exam_settings["subject_max"]
    gk_max = exam_settings["gk_max"]

    by_id = {sheet["id"]: dict(sheet) for sheet in sheets}
    rebuild_ids: set[str] = set()

    sheet_patches = list(body.sheets or [])
    if not sheet_patches and (body.defaults is not None or body.column_mapping is not None) and sheets:
        # Legacy: patch the first sheet.
        sheet_patches = [
            ImportSheetPatch(
                id=sheets[0]["id"],
                defaults=body.defaults,
                column_mapping=body.column_mapping,
            )
        ]

    for patch in sheet_patches:
        sheet = by_id.get(patch.id)
        if sheet is None:
            raise AppError(422, "scholarship.import.sheet", "That sheet was not found in this import.")
        if patch.included is not None:
            sheet["included"] = bool(patch.included)
            rebuild_ids.add(patch.id)
        if patch.defaults is not None:
            sheet["defaults"] = _apply_defaults_patch(sheet.get("defaults") or {}, patch.defaults)
            rebuild_ids.add(patch.id)
        if patch.column_mapping is not None:
            sheet["column_mapping"] = _apply_mapping_patch(sheet.get("column_mapping") or {}, patch.column_mapping)
            rebuild_ids.add(patch.id)
        by_id[patch.id] = sheet

    next_sheets = []
    for sheet in sheets:
        current = by_id[sheet["id"]]
        if sheet["id"] in rebuild_ids:
            current = rebuild_sheet_rows(
                current,
                subject_max=subject_max,
                gk_max=gk_max,
                qualification_percent=exam_settings["qualification_percent"],
                subject_mark_per_question=exam_settings["subject_mark_per_question"],
                gk_mark_per_question=exam_settings["gk_mark_per_question"],
            )
        next_sheets.append(current)

    flat_rows = flatten_sheet_rows(next_sheets)
    if body.rows:
        by_row = {row["id"]: row for row in flat_rows}
        for patch in body.rows:
            row = by_row.get(patch.id)
            if row is None:
                raise AppError(422, "scholarship.import.row", "That row was not found in this import.")
            if patch.included is not None:
                row["included"] = bool(patch.included)
            if patch.name is not None:
                row["name"] = patch.name
            if patch.roll_number is not None:
                row["roll_number"] = patch.roll_number
            if patch.phone is not None:
                row["phone"] = patch.phone
            if patch.stream is not None:
                row["stream"] = patch.stream
            if patch.class_label is not None:
                row["class_label"] = patch.class_label
            if patch.subject_marks is not None:
                row["subject_marks"] = patch.subject_marks
            if patch.gk_marks is not None:
                row["gk_marks"] = patch.gk_marks
            if patch.subject_correct is not None:
                row["subject_correct"] = patch.subject_correct
            if patch.gk_correct is not None:
                row["gk_correct"] = patch.gk_correct
            if patch.moderation is not None:
                row["moderation"] = patch.moderation
            defaults = next(
                (
                    sheet.get("defaults") or {}
                    for sheet in next_sheets
                    if sheet.get("id") == row.get("sheet_id")
                ),
                {},
            )
            by_row[patch.id] = revalidate_row(
                row,
                defaults,
                subject_max=subject_max,
                gk_max=gk_max,
                qualification_percent=exam_settings["qualification_percent"],
            )
        # Write row edits back into their sheets.
        sheet_rows: dict[str, list] = {sheet["id"]: [] for sheet in next_sheets}
        for row in flat_rows:
            updated = by_row.get(row["id"], row)
            sid = updated.get("sheet_id")
            if sid in sheet_rows:
                clean = {k: v for k, v in updated.items() if k not in {"sheet_id", "sheet_name"}}
                sheet_rows[sid].append(clean)
        for sheet in next_sheets:
            # Keep per-row included flags from the patch (entries helper forces included=True).
            sheet["rows"] = assign_ranks_to_rows(sheet_rows.get(sheet["id"], []))
        flat_rows = flatten_sheet_rows(next_sheets)

    active = [sheet for sheet in next_sheets if sheet.get("included", True)]
    if not active:
        state = "needs_setup"
    elif all(sheet_setup_ready(sheet) for sheet in active):
        state = "needs_review"
    else:
        state = "needs_setup"

    await db(request).scholarship_imports.update_one(
        {"_id": import_id},
        {"$set": {"sheets": next_sheets, "rows": flat_rows, "state": state}},
    )
    item.update({"sheets": next_sheets, "rows": flat_rows, "state": state})
    return _import_public(item)


def _scholarship_import_impact(item: dict, existing_rows: list[dict]) -> dict:
    """How many draft entries would be created vs updated — same matching rules as commit."""
    by_roll = {
        (row.get("roll_number") or "").casefold(): row
        for row in existing_rows
        if (row.get("roll_number") or "").strip()
    }
    by_name_school = {
        ((row.get("name_key") or ""), (row.get("school_name") or "").casefold()): row
        for row in existing_rows
    }
    included = [row for row in (item.get("rows") or []) if row.get("included")]
    created = 0
    updated = 0
    for row in included:
        key_name = row.get("name_key") or name_key(row.get("name") or "")
        roll = row.get("roll_number") or ""
        school = row.get("school_name") or ""
        match = by_roll.get(roll.casefold()) if roll else None
        if match is None:
            match = by_name_school.get((key_name, school.casefold()))
        if match:
            updated += 1
        else:
            created += 1
    return {"included": len(included), "created": created, "updated": updated}


@router.get("/scholarship-imports/{import_id}/impact")
async def scholarship_import_impact(request: Request, import_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    item = await _owned_import(request, actor, import_id)
    if item.get("state") not in {"needs_review", "committed"}:
        raise AppError(422, "scholarship.import.locked", "Finish mapping and review before previewing impact.")
    existing_rows = await db(request).scholarship_entries.find({"exam_id": item["exam_id"]}).to_list(length=5000)
    return _scholarship_import_impact(item, existing_rows)


@router.post("/scholarship-imports/{import_id}/commit")
async def commit_import(request: Request, import_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    item = await _owned_import(request, actor, import_id)
    if item.get("state") != "needs_review":
        raise AppError(422, "scholarship.import.locked", "Finish mapping and review before creating the draft.")
    sheets = item.get("sheets") or []
    active = [sheet for sheet in sheets if sheet.get("included", True)]
    if active and not all(sheet_setup_ready(sheet) for sheet in active):
        raise AppError(422, "scholarship.import.setup", "Finish school and mapping for every included sheet.")

    exam_id = item["exam_id"]
    exam = await _ensure_exam_settings(request, await _owned_exam(request, actor, exam_id))
    exam_settings = normalize_exam_settings(exam)
    subject_max = exam_settings["subject_max"]
    gk_max = exam_settings["gk_max"]

    included = [row for row in (item.get("rows") or flatten_sheet_rows(sheets)) if row.get("included")]
    revalidated = []
    for row in included:
        defaults = next(
            (sheet.get("defaults") or {} for sheet in sheets if sheet.get("id") == row.get("sheet_id")),
            item.get("defaults") or {},
        )
        revalidated.append(
            revalidate_row(row, defaults, subject_max=subject_max, gk_max=gk_max)
        )
    included = assign_ranks_to_entries(revalidated)
    invalid = [row for row in included if row.get("issues")]
    if invalid:
        raise AppError(
            422,
            "scholarship.import.invalid",
            f"Fix {len(invalid)} included row{'s' if len(invalid) != 1 else ''} before creating the draft.",
        )
    if not included:
        raise AppError(422, "scholarship.import.empty", "Include at least one student row.")

    exam_dates = [
        (sheet.get("defaults") or {}).get("exam_date") or ""
        for sheet in active
        if (sheet.get("defaults") or {}).get("exam_date")
    ]
    exam_updates: dict = {}
    if exam_dates:
        exam_updates["exam_date"] = _exam_date(exam_dates[0])
    for sheet in active:
        weights = sheet.get("mark_weights") or {}
        if weights.get("subject"):
            exam_updates["subject_mark_per_question"] = int(weights["subject"])
        if weights.get("gk"):
            exam_updates["gk_mark_per_question"] = int(weights["gk"])
        if exam_updates.get("subject_mark_per_question") and exam_updates.get("gk_mark_per_question"):
            break
    if exam_updates:
        await db(request).scholarship_exams.update_one({"_id": exam_id}, {"$set": exam_updates})
        exam.update(exam_updates)

    existing_rows = await db(request).scholarship_entries.find({"exam_id": exam_id}).to_list(length=5000)
    by_roll = {
        (row.get("roll_number") or "").casefold(): row
        for row in existing_rows
        if (row.get("roll_number") or "").strip()
    }
    by_name_school = {
        ((row.get("name_key") or ""), (row.get("school_name") or "").casefold()): row
        for row in existing_rows
    }
    created = 0
    updated = 0
    for row in included:
        key_name = row.get("name_key") or name_key(row.get("name") or "")
        roll = row.get("roll_number") or ""
        school = row.get("school_name") or ""
        phone = row.get("phone") or ""
        match = by_roll.get(roll.casefold()) if roll else None
        if match is None:
            match = by_name_school.get((key_name, school.casefold()))
        raw_subject = row.get("subject_marks") or 0
        raw_gk = row.get("gk_marks") or 0
        scored = score_entry(
            raw_subject,
            raw_gk,
            exam,
            marks_mode=row.get("marks_mode"),
            raw_total=row.get("sheet_total") if row.get("marks_mode") == "total" else None,
            moderation=row.get("moderation") or 0,
            subject_mark_per_question=row.get("subject_mark_per_question"),
            gk_mark_per_question=row.get("gk_mark_per_question"),
        )
        fields = {
            "name": row.get("name") or "",
            "name_key": key_name,
            "roll_number": roll,
            "school_name": school,
            "stream": row.get("stream") or "",
            "class_label": row.get("class_label") or "",
            "subject_marks": raw_subject,
            "gk_marks": raw_gk,
            "subject_correct": row.get("subject_correct"),
            "gk_correct": row.get("gk_correct"),
            "sheet_total": row.get("sheet_total"),
            **scored,
            "rank": row.get("rank"),
            "status": "draft",
            "marksheet_file_id": None,
            "source_row": row.get("source_row"),
            "sheet_name": row.get("sheet_name") or "",
            "import_id": import_id,
        }
        if phone:
            fields["phone"] = phone
            fields["phone_key"] = phone_key(phone)
        if match:
            await db(request).scholarship_entries.update_one({"_id": match["_id"]}, {"$set": fields})
            match.update(fields)
            updated += 1
        else:
            doc = {
                "_id": new_id(),
                "institute_id": actor["institute_id"],
                "exam_id": exam_id,
                **fields,
                "phone": phone,
                "phone_key": phone_key(phone) if phone else "",
                "send_status": "not_sent",
                "last_sent_at": None,
                "last_error": "",
                "created_at": _now(),
                "created_by": actor["_id"],
            }
            await db(request).scholarship_entries.insert_one(doc)
            if roll:
                by_roll[roll.casefold()] = doc
            by_name_school[(key_name, school.casefold())] = doc
            created += 1

    await _recompute_exam_results(request, exam_id, exam)
    now = _now()
    await db(request).scholarship_imports.update_one(
        {"_id": import_id},
        {"$set": {"state": "committed", "committed_at": now, "rows": item.get("rows") or []}},
    )
    await write_audit(
        request,
        actor,
        "scholarship.import.commit",
        None,
        {"import_id": import_id, "exam_id": exam_id, "created": created, "updated": updated},
        institute_resource(actor),
    )
    return {"created": created, "updated": updated, "import_id": import_id, "exam_id": exam_id}


@router.post("/scholarship-imports/{import_id}/discard")
async def discard_import(request: Request, import_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    item = await _owned_import(request, actor, import_id)
    if item.get("state") not in {"needs_setup", "needs_review"}:
        raise AppError(422, "scholarship.import.locked", "Only open import drafts can be discarded.")
    now = _now()
    await db(request).scholarship_imports.update_one(
        {"_id": import_id},
        {"$set": {"state": "discarded", "discarded_at": now}},
    )
    item["state"] = "discarded"
    item["discarded_at"] = now
    return _import_summary(item)


@router.patch("/scholarship-entries/{entry_id}")
async def patch_entry(request: Request, entry_id: str, body: EntryPatch) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    entry = await _owned_entry(request, actor, entry_id)
    exam = await _ensure_exam_settings(
        request, await _owned_exam(request, actor, entry["exam_id"])
    )
    settings = normalize_exam_settings(exam)
    updates: dict = {}
    if body.name is not None:
        name = _text(body.name, 120, "name")
        if not name:
            raise AppError(422, "scholarship.field", "Enter a name.", field="name")
        updates["name"] = name
        updates["name_key"] = name_key(name)
    if body.roll_number is not None:
        updates["roll_number"] = _text(body.roll_number, 60, "roll_number")
    if body.school_name is not None:
        school = _text(body.school_name, 160, "school_name")
        if not school:
            raise AppError(422, "scholarship.field", "Enter a school name.", field="school_name")
        updates["school_name"] = school
    if body.stream is not None:
        updates["stream"] = _stream(body.stream, allow_empty=True)
    if body.class_label is not None:
        updates["class_label"] = _text(body.class_label, 40, "class_label")
    if body.subject_marks is not None:
        updates["subject_marks"] = _marks(body.subject_marks, "Subject marks", settings["subject_max"])
        if entry.get("marks_mode") == "total":
            updates["marks_mode"] = "components"
    if body.gk_marks is not None:
        updates["gk_marks"] = _marks(body.gk_marks, "GK marks", settings["gk_max"])
        if entry.get("marks_mode") == "total":
            updates["marks_mode"] = "components"
    if body.subject_correct is not None:
        if body.subject_correct < 0:
            raise AppError(
                422, "scholarship.subject_correct", "Correct answers cannot be negative.", field="subject_correct"
            )
        updates["subject_correct"] = int(body.subject_correct)
    if body.gk_correct is not None:
        if body.gk_correct < 0:
            raise AppError(422, "scholarship.gk_correct", "Correct answers cannot be negative.", field="gk_correct")
        updates["gk_correct"] = int(body.gk_correct)
    if body.moderation is not None:
        if body.moderation < 0:
            raise AppError(422, "scholarship.moderation", "Moderation cannot be negative.", field="moderation")
        updates["moderation"] = int(body.moderation)
        if entry.get("marks_mode") == "total":
            updates["marks_mode"] = "components"
    if body.phone is not None:
        if body.phone.strip():
            phone = _valid_phone(body.phone)
            updates["phone"] = phone
            updates["phone_key"] = phone_key(phone)
        else:
            updates["phone"] = ""
            updates["phone_key"] = ""

    score_fields = {"subject_marks", "gk_marks", "moderation", "total_marks", "marks_mode"}
    if score_fields & set(updates):
        merged = {**entry, **updates}
        updates.update(_score_fields_for_entry(merged, exam))

    if any(field in updates for field in RENDERED_FIELDS):
        updates["marksheet_file_id"] = None

    if not updates:
        return _entry_public(entry)
    await db(request).scholarship_entries.update_one({"_id": entry_id}, {"$set": updates})
    entry.update(updates)
    if score_fields & set(updates):
        await _recompute_exam_results(request, entry["exam_id"], exam)
        entry = await _owned_entry(request, actor, entry_id)
    return _entry_public(entry)


@router.post("/scholarship-exams/{exam_id}/publish")
async def publish_entries(request: Request, exam_id: str, body: PublishBody) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.upload", institute_resource(actor))
    exam = await _ensure_exam_settings(request, await _owned_exam(request, actor, exam_id))
    query: dict = {"exam_id": exam_id, "institute_id": actor["institute_id"], "status": "draft"}
    if body.entry_ids:
        query["_id"] = {"$in": body.entry_ids}
    result = await db(request).scholarship_entries.update_many(
        query, {"$set": {"status": "published", "marksheet_file_id": None}}
    )
    await _recompute_exam_results(request, exam_id, exam)
    await write_audit(
        request,
        actor,
        "scholarship.publish",
        None,
        {"exam_id": exam_id, "published": result.modified_count},
        institute_resource(actor),
    )
    rows = (
        await db(request)
        .scholarship_entries.find({"exam_id": exam_id, "institute_id": actor["institute_id"]})
        .sort([("rank", 1), ("name_key", 1)])
        .to_list(length=5000)
    )
    return {"published": result.modified_count, "items": [_entry_public(row) for row in rows]}


async def _store_marksheet(request: Request, actor: dict, entry: dict) -> dict:
    if entry.get("qualified") is None or entry.get("moderated_subject") is None:
        exam = await db(request).scholarship_exams.find_one({"_id": entry["exam_id"]})
        if exam:
            scored = _score_fields_for_entry(entry, exam)
            entry.update(scored)
            await db(request).scholarship_entries.update_one({"_id": entry["_id"]}, {"$set": scored})
    jpeg = render_marksheet(
        name=entry.get("name") or "",
        roll_number=entry.get("roll_number") or "",
        school_name=entry.get("school_name") or "",
        stream=entry.get("stream") or "",
        class_label=entry.get("class_label") or "",
        subject_marks=entry.get("moderated_subject", entry.get("subject_marks") or 0),
        gk_marks=entry.get("moderated_gk", entry.get("gk_marks") or 0),
        total_marks=entry.get("total_marks"),
        qualified=bool(entry.get("qualified", True)),
    )
    file_id = new_id()
    folder = Path(settings(request).data_dir) / "files"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{file_id}.jpg"
    path.write_bytes(jpeg)
    doc = {
        "_id": file_id,
        "institute_id": actor["institute_id"],
        "kind": "scholarship_marksheet",
        "sha256": hashlib.sha256(jpeg).hexdigest(),
        "path": str(path),
        "filename": f"scholarship-{entry.get('roll_number') or entry['_id']}.jpg",
        "media_type": "image/jpeg",
        "render_version": RENDER_VERSION,
        "created_at": _now(),
        "scope": {"institute_id": actor["institute_id"]},
        "entry_id": entry["_id"],
        "exam_id": entry["exam_id"],
    }
    await db(request).files.insert_one(doc)
    await db(request).scholarship_entries.update_one(
        {"_id": entry["_id"]}, {"$set": {"marksheet_file_id": file_id}}
    )
    entry["marksheet_file_id"] = file_id
    return doc


def _marksheet_cache_valid(file_doc: dict | None) -> bool:
    return bool(
        file_doc
        and Path(file_doc.get("path") or "").exists()
        and file_doc.get("render_version") == RENDER_VERSION
    )


@router.post("/scholarship-entries/{entry_id}/marksheet")
async def create_marksheet(request: Request, entry_id: str) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    entry = await _owned_entry(request, actor, entry_id)
    if entry.get("marksheet_file_id"):
        existing = await db(request).files.find_one(
            {"_id": entry["marksheet_file_id"], "institute_id": actor["institute_id"]}
        )
        if _marksheet_cache_valid(existing):
            return {"file_id": existing["_id"], "filename": existing.get("filename")}
    doc = await _store_marksheet(request, actor, entry)
    return {"file_id": doc["_id"], "filename": doc["filename"]}


@router.get("/scholarship-entries/{entry_id}/marksheet")
async def download_marksheet(request: Request, entry_id: str):
    from fastapi.responses import FileResponse

    actor = await current_user(request)
    require(actor, "scholarship.view", institute_resource(actor))
    entry = await _owned_entry(request, actor, entry_id)
    file_id = entry.get("marksheet_file_id")
    file_doc = None
    if file_id:
        file_doc = await db(request).files.find_one(
            {"_id": file_id, "institute_id": actor["institute_id"]}
        )
    if not _marksheet_cache_valid(file_doc):
        file_doc = await _store_marksheet(request, actor, entry)
    return FileResponse(
        file_doc["path"],
        media_type="image/jpeg",
        filename=file_doc.get("filename") or "scholarship-marksheet.jpg",
    )


@router.post("/scholarship-entries/{entry_id}/send")
async def send_entry(request: Request, entry_id: str, body: SendBody) -> dict:
    actor = await current_user(request)
    require(actor, "scholarship.send", institute_resource(actor))
    entry = await _owned_entry(request, actor, entry_id)
    if (entry.get("status") or "draft") != "published":
        raise AppError(
            422,
            "scholarship.not_published",
            "Publish this result before sending on WhatsApp.",
        )
    phone = _valid_phone(body.phone)

    file_doc = None
    if entry.get("marksheet_file_id"):
        file_doc = await db(request).files.find_one(
            {"_id": entry["marksheet_file_id"], "institute_id": actor["institute_id"]}
        )
    if not _marksheet_cache_valid(file_doc):
        file_doc = await _store_marksheet(request, actor, entry)

    exam = await db(request).scholarship_exams.find_one(
        {"_id": entry["exam_id"], "institute_id": actor["institute_id"]}
    )
    if entry.get("qualified") is None and exam:
        scored = _score_fields_for_entry(entry, exam)
        entry.update(scored)
    exam_title = (exam or {}).get("title") or "EXAM 2026-27"
    qualified = bool(entry.get("qualified", True))
    profile_key = (
        SCHOLARSHIP_MARKSHEET_KEY if qualified else SCHOLARSHIP_MARKSHEET_NOT_QUALIFIED_KEY
    )
    send_id = new_id()
    caption = caption_for(entry.get("name") or "", qualified=qualified)
    try:
        result = await wa_engine.send(
            db(request),
            actor["institute_id"],
            key=profile_key,
            phone=phone,
            params={
                "name": entry.get("name") or "Student",
                "exam_title": exam_title,
            },
            media_path=file_doc["path"],
            filename=file_doc.get("filename") or "scholarship-marksheet.jpg",
        )
        caption = result.get("text") or caption
        provider = result.get("provider")
    except AppError as exc:
        caption = caption or caption_for(entry.get("name") or "", qualified=qualified)
        await db(request).scholarship_entries.update_one(
            {"_id": entry_id},
            {
                "$set": {
                    "phone": phone,
                    "phone_key": phone_key(phone),
                    "send_status": "failed",
                    "last_error": exc.message,
                    "last_sent_at": _now(),
                }
            },
        )
        await db(request).scholarship_sends.insert_one(
            {
                "_id": send_id,
                "institute_id": actor["institute_id"],
                "exam_id": entry["exam_id"],
                "entry_id": entry_id,
                "phone": phone,
                "phone_key": phone_key(phone),
                "sent_at": _now(),
                "status": "failed",
                "message_preview": caption[:200],
                "actor_user_id": actor["_id"],
                "error": exc.message,
            }
        )
        raise

    await db(request).scholarship_entries.update_one(
        {"_id": entry_id},
        {
            "$set": {
                "phone": phone,
                "phone_key": phone_key(phone),
                "send_status": "sent",
                "last_error": "",
                "last_sent_at": _now(),
                "marksheet_file_id": file_doc["_id"],
            }
        },
    )
    await db(request).scholarship_sends.insert_one(
        {
            "_id": send_id,
            "institute_id": actor["institute_id"],
            "exam_id": entry["exam_id"],
            "entry_id": entry_id,
            "phone": phone,
            "phone_key": phone_key(phone),
            "sent_at": _now(),
            "status": "sent",
            "message_preview": caption[:200],
            "actor_user_id": actor["_id"],
            "provider": provider,
            "profile_key": profile_key,
        }
    )
    await write_audit(
        request,
        actor,
        "scholarship.send",
        None,
        {"entry_id": entry_id, "phone_key": phone_key(phone), "qualified": qualified},
        institute_resource(actor),
    )
    entry.update(
        {
            "phone": phone,
            "phone_key": phone_key(phone),
            "send_status": "sent",
            "last_error": "",
            "last_sent_at": _now(),
            "marksheet_file_id": file_doc["_id"],
        }
    )
    return {"entry": _entry_public(entry), "caption": caption}
