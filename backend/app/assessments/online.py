"""Online assessments: course assessment types, question bank, versioned publishes, and sittings.

Everything here lives beside the exam spine. Imported marksheets are never touched. A graded sitting
bound to a subject may add one `online|{version_id}|{attempt_id}` assessment/attempt/marksheet/result.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.academics.catalog import _node_visible, _reject_archived, _require_course_editor
from app.academics.curriculum import active_exam_type
from app.acl import allows
from app.assessments.scoring import (
    MULTIPLE_STRATEGIES,
    ROUNDING,
    Marking,
    round_score,
    score_multiple_select,
    score_numeric,
    score_single_choice,
    score_true_false,
    to_decimal,
)
from app.deps import current_user, db, write_audit
from app.errors import AppError
from app.security import name_key

router = APIRouter(prefix="/api/v1")

FORMATS = ("single_choice", "true_false", "multiple_select", "numeric", "short_text", "long_text")
MANUAL = ("short_text", "long_text")
PURPOSES = ("practice", "checkpoint", "mock", "final")
RELEASES = ("after_submit", "after_grading", "manual")
OFFICIAL_SCORES = ("latest", "highest", "first_completed")
DEFAULT_MARKING = {
    "correct": "1", "incorrect": "0", "unanswered": "0", "floor_at_zero": False,
    "places": 2, "rounding": "half_up", "strategy": "all_or_nothing",
}
_TYPE_KEYS = {
    "purpose", "formats", "duration_minutes", "attempt_limit", "manual_grading",
    "marking", "pass_rules", "official_score", "papers",
}


class CourseTypeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str = ""
    type_key: str = ""
    purpose: str = "exam"
    duration_minutes: int | None = Field(default=None, ge=1, le=1440)
    attempt_limit: int | None = Field(default=None, ge=1, le=100)
    weight: int | None = Field(default=None, ge=1, le=99)
    part_heading: str = ""
    template_id: str = ""


class TypePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str | None = None
    body: dict[str, Any] | None = None
    weight: int | None = Field(default=None, ge=1, le=99)
    part_heading: str | None = None
    expected_version: int | None = None


class Choice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    text: str


class Rubric(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    text: str = ""
    marks: float | str = 0


class QuestionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: str
    stem: str
    choices: list[Choice] = Field(default_factory=list)
    key: Any = None
    tolerance: float | str = 0
    strategy: str = "all_or_nothing"
    rubric: list[Rubric] = Field(default_factory=list)
    marks: float | str | None = None
    explanation: str = ""
    difficulty: str = ""
    syllabus_item_ids: list[str] = Field(default_factory=list)
    file_id: str | None = None


class QRef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_id: str
    version: int | None = None


class Group(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = ""
    title: str = ""
    passage: str = ""
    questions: list[QRef] = Field(default_factory=list)
    marking: dict[str, Any] | None = None


class Section(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = ""
    title: str = ""
    required: bool = True
    choose: int | None = None
    groups: list[Group] = Field(default_factory=list)
    marking: dict[str, Any] | None = None


class Paper(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = ""
    title: str = ""
    sections: list[Section] = Field(default_factory=list)
    marking: dict[str, Any] | None = None


class DraftBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = None
    type_key: str | None = None
    syllabus_item_ids: list[str] | None = None
    subject_id: str | None = None
    exam_kind: str | None = None
    papers: list[Paper] | None = None
    marking: dict[str, Any] | None = None
    duration_minutes: int | None = Field(default=None, ge=1, le=1440)
    attempt_limit: int | None = Field(default=None, ge=1, le=100)
    availability_start: datetime | None = None
    availability_end: datetime | None = None
    release: str | None = None


class StartBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student_id: str = ""


class AttemptPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    answers: dict[str, Any] | None = None
    selections: dict[str, list[str]] | None = None
    submit: bool = False
    idempotency_key: str | None = None


class GradeItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_id: str
    score: float | str | None = None
    rubric: dict[str, float | str] | None = None
    comment: str = ""


class GradeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[GradeItem] = Field(min_length=1)
    release: bool | None = None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def _new_id() -> str:
    return str(ObjectId())


def _bad(code: str, message: str, field: str | None = None) -> AppError:
    return AppError(422, code, message, field=field)


def _text(value: str | None, limit: int, field: str, code: str, required: bool = True) -> str:
    text = " ".join(str(value or "").split()) if field != "stem" else str(value or "").strip()
    if required and not text:
        raise _bad(code, "Enter this field.", field)
    if len(text) > limit:
        raise _bad(code, f"Use {limit} characters or fewer.", field)
    return text


def _dec(value: Any, field: str, code: str = "online.number") -> Decimal:
    try:
        return to_decimal(value)
    except ValueError:
        raise _bad(code, "Enter a number.", field) from None


def _allowed(user: dict, action: str, course_id: str, subject_id: str | None = None) -> bool:
    resource = {"institute_id": user["institute_id"], "course_id": course_id, "subject_id": subject_id or None}
    return allows(user["grants"], action, resource, True)


def _require(user: dict, action: str, course_id: str, subject_id: str | None = None) -> None:
    if not _allowed(user, action, course_id, subject_id):
        raise AppError(403, "auth.forbidden", "You do not have permission for that action.")


def _readable(user: dict, course_id: str) -> None:
    if not _node_visible(user, {"institute_id": user["institute_id"], "course_id": course_id}):
        raise AppError(404, "not_found", "That record was not found.")


async def _course(database, user: dict, course_id: str) -> dict:
    course = await database.courses.find_one({"_id": course_id, "institute_id": user["institute_id"]})
    if course is None:
        raise AppError(404, "not_found", "That record was not found.")
    return course


async def _owned(database, collection: str, user: dict, row_id: str) -> dict:
    row = await database[collection].find_one({"_id": row_id, "institute_id": user["institute_id"]})
    if row is None:
        raise AppError(404, "not_found", "That record was not found.")
    _readable(user, row["course_id"])
    return row


async def _audit(request: Request, user: dict, action: str, course_id: str, after: dict) -> None:
    await write_audit(
        request, user, action, None, after, {"institute_id": user["institute_id"], "course_id": course_id}
    )


# ---- marking and type bodies -------------------------------------------------------------------


def _marking(*layers: dict | None) -> dict:
    merged = dict(DEFAULT_MARKING)
    for layer in layers:
        extra = set(layer or {}) - set(DEFAULT_MARKING)
        if extra:
            raise _bad("online.marking", "Unknown marking setting.", sorted(extra)[0])
        merged.update(layer or {})
    out: dict[str, Any] = {}
    for key in ("correct", "incorrect", "unanswered"):
        out[key] = str(_dec(merged[key], key, "online.marking"))
    out["floor_at_zero"] = bool(merged["floor_at_zero"])
    places = merged["places"]
    if isinstance(places, bool) or not isinstance(places, int) or merged["rounding"] not in ROUNDING:
        raise _bad("online.marking", "Use 0 to 2 decimal places and a known rounding rule.", "places")
    try:
        round_score(Decimal(0), places, merged["rounding"])
    except ValueError as error:
        raise _bad("online.marking", str(error), "places") from None
    out["places"], out["rounding"] = places, merged["rounding"]
    if merged["strategy"] not in MULTIPLE_STRATEGIES:
        raise _bad("online.marking", "Choose a known multiple select strategy.", "strategy")
    out["strategy"] = merged["strategy"]
    return out


def _rule(marking: dict) -> Marking:
    return Marking(
        correct=Decimal(marking["correct"]), incorrect=Decimal(marking["incorrect"]),
        unanswered=Decimal(marking["unanswered"]), floor_at_zero=bool(marking["floor_at_zero"]),
        places=int(marking["places"]), rounding=marking["rounding"],
    )


def _clean_rules(rules: Any) -> list[dict]:
    if not isinstance(rules, list):
        raise _bad("online.pass_rules", "Pass rules must be a list.", "pass_rules")
    out = []
    for rule in rules:
        if not isinstance(rule, dict) or rule.get("scope") not in ("total", "each_paper", "aggregate"):
            raise _bad("online.pass_rules", "Choose total, each paper, or aggregate.", "pass_rules")
        if rule.get("unit") not in ("percent", "marks"):
            raise _bad("online.pass_rules", "Choose percent or marks.", "pass_rules")
        value = _dec(rule.get("value"), "pass_rules", "online.pass_rules")
        if value < 0 or (rule["unit"] == "percent" and value > 100):
            raise _bad("online.pass_rules", "Use a value in range.", "pass_rules")
        clean = {"scope": rule["scope"], "unit": rule["unit"], "value": str(value)}
        if rule["scope"] == "aggregate" and rule.get("paper_ids"):
            clean["paper_ids"] = [str(item) for item in rule["paper_ids"]]
        out.append(clean)
    return out


def _clean_type_body(raw: dict, base: dict | None = None) -> dict:
    extra = set(raw) - _TYPE_KEYS
    if extra:
        raise _bad("online.type", "Unknown assessment type setting.", sorted(extra)[0])
    merged = {**(base or {}), **raw}
    if merged.get("purpose") not in PURPOSES:
        raise _bad("online.type", "Choose practice, checkpoint, mock, or final.", "purpose")
    formats = merged.get("formats")
    if not isinstance(formats, list) or not formats or any(item not in FORMATS for item in formats):
        raise _bad("online.type", "Choose the question formats this type allows.", "formats")
    out: dict[str, Any] = {"purpose": merged["purpose"], "formats": list(dict.fromkeys(formats))}
    for key, low, high in (("duration_minutes", 1, 1440), ("attempt_limit", 1, 100), ("papers", 1, 20)):
        value = merged.get(key)
        if value is not None and (isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high):
            raise _bad("online.type", f"Use a whole number from {low} to {high}.", key)
        out[key] = value
    out["manual_grading"] = bool(merged.get("manual_grading"))
    out["marking"] = _marking(merged.get("marking"))
    out["pass_rules"] = _clean_rules(merged.get("pass_rules") or [])
    if merged.get("official_score", "latest") not in OFFICIAL_SCORES:
        raise _bad("online.type", "Choose latest, highest, or first completed.", "official_score")
    out["official_score"] = merged.get("official_score", "latest")
    return out


# ---- illustrative library ----------------------------------------------------------------------

_NOTE = "Illustrative institution template. Not an official exam specification."
_AUTO = ["single_choice", "true_false", "multiple_select", "numeric"]


def _body(purpose, formats, minutes=None, attempts=None, manual=False, incorrect="0", rules=None,
          official="latest", papers=1) -> dict:
    return {
        "purpose": purpose, "formats": formats, "duration_minutes": minutes, "attempt_limit": attempts,
        "manual_grading": manual, "marking": {**DEFAULT_MARKING, "incorrect": incorrect},
        "pass_rules": rules or [], "official_score": official, "papers": papers,
    }


def _pct(scope: str, value: str) -> dict:
    return {"scope": scope, "unit": "percent", "value": value}


def _templates() -> list[dict]:
    rows = [
        ("ca-topic-practice", "CA Foundation", "Topic practice quiz", _body("practice", _AUTO)),
        ("ca-mixed-checkpoint", "CA Foundation", "Mixed-format checkpoint", _body(
            "checkpoint", _AUTO + ["short_text"], 45, 2, True, rules=[_pct("total", "50")])),
        ("ca-timed-mock", "CA Foundation", "Timed one-paper mock", _body(
            "mock", _AUTO, 60, 1, incorrect="-0.25", rules=[_pct("total", "50")])),
        ("ca-multi-paper-mock", "CA Foundation", "Multi-paper mock", _body(
            "mock", _AUTO, 120, 1, incorrect="-0.25", papers=2,
            rules=[_pct("each_paper", "40"), _pct("aggregate", "50")])),
        ("cma-in-subject-practice", "CMA India Foundation", "Subject practice test", _body("practice", _AUTO)),
        ("cma-in-objective-mock", "CMA India Foundation", "Objective mock", _body(
            "mock", _AUTO, 90, 2, incorrect="-0.5", rules=[_pct("total", "40")])),
        ("cma-in-mock-series", "CMA India Foundation", "Full-course mock series", _body(
            "mock", _AUTO, 180, 3, incorrect="-0.5", official="highest", papers=4,
            rules=[_pct("each_paper", "40"), _pct("aggregate", "50")])),
        ("cma-usa-concept-quiz", "CMA USA Foundation", "Concept quiz", _body("practice", _AUTO, 20)),
        ("cma-usa-case-practice", "CMA USA Foundation", "Case practice", _body(
            "checkpoint", ["single_choice", "numeric", "long_text"], 60, None, True)),
        ("cma-usa-mixed-written", "CMA USA Foundation", "Mixed objective and written assessment", _body(
            "mock", _AUTO + ["short_text", "long_text"], 90, 1, True, rules=[_pct("total", "60")])),
    ]
    return [
        {"_id": key, "name": f"{board}: {name}", "name_key": name_key(f"{board} {name}"),
         "description": _NOTE, "example_for": board, "official": False, "body": body}
        for key, board, name, body in rows
    ]


async def seed_assessment_type_templates(database) -> None:
    for template in _templates():
        document = {key: value for key, value in template.items() if key != "_id"}
        await database.assessment_type_templates.update_one(
            {"_id": template["_id"]}, {"$setOnInsert": document}, upsert=True
        )


def _type_view(row: dict) -> dict:
    return {
        "id": row["_id"], "course_id": row["course_id"], "type_key": row["type_key"], "label": row["label"],
        "version": row["version"], "source_template_id": row.get("source_template_id"), "body": row["body"],
        "weight": int(row.get("weight") or 1), "part_heading": row.get("part_heading") or "Part",
        "archived": bool(row.get("archived")),
    }


def _type_key_from_label(label: str) -> str:
    return "-".join(name_key(label).split())


async def course_exam_types(database, course_id: str) -> list[dict]:
    rows = await database.course_assessment_types.find({"course_id": course_id}).sort(
        [("weight", 1), ("type_key", 1)]
    ).to_list(length=200)
    return [
        {
            "key": row["type_key"],
            "label": row["label"],
            "archived": bool(row.get("archived")),
            "weight": int(row.get("weight") or 1),
            "part_heading": row.get("part_heading") or "Part",
        }
        for row in rows
    ]


async def institute_course_exam_types(database, institute_id: str) -> list[dict]:
    rows = await database.course_assessment_types.find({"institute_id": institute_id}).sort(
        [("weight", 1), ("type_key", 1)]
    ).to_list(length=1000)
    merged: dict[str, dict] = {}
    for row in rows:
        key = row.get("type_key") or ""
        if not key or key in merged:
            continue
        merged[key] = {
            "key": key,
            "label": row.get("label") or key,
            "archived": bool(row.get("archived")),
            "weight": int(row.get("weight") or 1),
            "part_heading": row.get("part_heading") or "Part",
        }
    return list(merged.values())


@router.post("/courses/{course_id}/assessment-types")
async def create_assessment_type(request: Request, course_id: str, body: CourseTypeCreate) -> dict:
    user = await current_user(request)
    database = db(request)
    course = await _course(database, user, course_id)
    _require_course_editor(user, course_id)
    _reject_archived(course, "This course is archived. Restore it before changing assessment types.")

    if body.template_id:
        template = await database.assessment_type_templates.find_one({"_id": body.template_id})
        if template is None:
            raise AppError(404, "not_found", "That record was not found.")
        type_key = template["_id"]
        label = template["name"]
        type_body = _clean_type_body(template["body"])
        source = template["_id"]
    else:
        label = _text(body.label, 120, "label", "online.type")
        type_key = _type_key_from_label(body.type_key.strip() or label)
        if not type_key:
            raise _bad("online.type", "Enter a name for this exam type.", "label")
        purpose = (body.purpose or "final").strip().lower() or "final"
        if purpose not in PURPOSES:
            purpose = "final"
        type_body = _clean_type_body(_body(
            purpose,
            _AUTO,
            body.duration_minutes,
            body.attempt_limit,
            purpose in {"checkpoint", "mock", "final"},
        ))
        source = None

    existing = await course_exam_types(database, course_id)
    weight = body.weight if body.weight is not None else max((item["weight"] for item in existing), default=0) + 1
    heading = (body.part_heading or "").strip() or "Part"
    row = {
        "_id": _new_id(), "institute_id": user["institute_id"], "course_id": course_id,
        "type_key": type_key, "label": label, "source_template_id": source,
        "version": 1, "body": type_body, "weight": weight, "part_heading": heading,
        "archived": False, "created_at": _now(),
    }
    try:
        await database.course_assessment_types.insert_one(row)
    except DuplicateKeyError:
        raise AppError(409, "online.type_exists", "This course already has that exam type.") from None
    await write_audit(
        request, user, "catalog.correct", None, {"assessment_type": row["type_key"]},
        {"institute_id": user["institute_id"], "course_id": course_id},
    )
    return _type_view(row)


@router.get("/courses/{course_id}/assessment-types")
async def list_course_types(request: Request, course_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    _readable(user, course_id)
    await _course(database, user, course_id)
    rows = await database.course_assessment_types.find({"course_id": course_id}).sort("type_key", 1).to_list(length=200)
    return {"items": [_type_view(row) for row in rows]}


@router.patch("/course-assessment-types/{type_id}")
async def patch_course_type(request: Request, type_id: str, body: TypePatch) -> dict:
    user = await current_user(request)
    database = db(request)
    row = await _owned(database, "course_assessment_types", user, type_id)
    _require_course_editor(user, row["course_id"])
    changes: dict[str, Any] = {}
    if body.label is not None:
        changes["label"] = _text(body.label, 120, "label", "online.type")
    if body.body is not None:
        changes["body"] = _clean_type_body(body.body, row["body"])
    if body.weight is not None:
        changes["weight"] = body.weight
    if body.part_heading is not None:
        changes["part_heading"] = (body.part_heading or "").strip() or "Part"
    if not changes:
        return _type_view(row)
    expected = body.expected_version if body.expected_version is not None else row["version"]
    updated = await database.course_assessment_types.find_one_and_update(
        {"_id": type_id, "version": expected}, {"$set": changes, "$inc": {"version": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if updated is None:
        raise AppError(409, "online.stale", "This assessment type changed. Reload it and try again.")
    await _audit(request, user, "online.type_edit", row["course_id"], {"id": type_id, "version": updated["version"]})
    return _type_view(updated)


@router.delete("/course-assessment-types/{type_id}")
async def delete_course_type(request: Request, type_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    row = await _owned(database, "course_assessment_types", user, type_id)
    _require_course_editor(user, row["course_id"])
    course_id = row["course_id"]
    type_key = row["type_key"]
    in_use = await database.exams.count_documents({"course_id": course_id, "exam_kind": type_key})
    if not in_use:
        in_use = await database.online_assessments.count_documents({"course_id": course_id, "type_key": type_key})
    if not in_use:
        in_use = await database.assessment_versions.count_documents({"course_id": course_id, "type_key": type_key})
    if in_use:
        raise AppError(
            422,
            "online.type_in_use",
            "This exam type is used by an exam or online assessment. Change those first.",
        )
    await database.course_assessment_types.delete_one({"_id": type_id})
    await _audit(request, user, "online.type_delete", course_id, {"id": type_id, "type_key": type_key})
    return {"ok": True}


# ---- question bank -----------------------------------------------------------------------------


async def _published_syllabus_ids(database, course_id: str) -> set[str]:
    syllabus = await database.syllabi.find_one({"course_id": course_id})
    published = (syllabus or {}).get("published") or {}
    return {row["id"] for row in published.get("items") or []}


async def _syllabus_ids(database, course_id: str, ids: list[str] | None, required: bool = False) -> list[str]:
    """Syllabus picks that must be on the published syllabus; coverage cannot be empty when required."""
    unique = list(dict.fromkeys(str(item) for item in ids or [] if item))
    if not unique:
        if required:
            raise _bad("online.syllabus", "Choose at least one published syllabus item.", "syllabus_item_ids")
        return []
    if not set(unique) <= await _published_syllabus_ids(database, course_id):
        raise _bad("online.syllabus", "Choose published syllabus items from this course.", "syllabus_item_ids")
    return unique


def _clean_question(body: QuestionBody) -> dict:
    fmt = body.format
    if fmt not in FORMATS:
        raise _bad("online.question", "Choose a question format.", "format")
    out: dict[str, Any] = {
        "format": fmt, "stem": _text(body.stem, 5000, "stem", "online.question"), "choices": [],
        "key": None, "tolerance": "0", "strategy": body.strategy, "rubric": [],
        "explanation": str(body.explanation or "").strip()[:5000], "difficulty": body.difficulty,
        "file_id": body.file_id,
    }
    if body.difficulty not in ("", "easy", "medium", "hard"):
        raise _bad("online.question", "Choose easy, medium, or hard.", "difficulty")
    if fmt in ("single_choice", "multiple_select"):
        ids = [item.id.strip() for item in body.choices]
        texts = [item.text.strip() for item in body.choices]
        if not 2 <= len(ids) <= 10 or len(set(ids)) != len(ids) or not all(ids) or not all(texts):
            raise _bad("online.question", "Give 2 to 10 choices with distinct ids and text.", "choices")
        out["choices"] = [{"id": item.id.strip(), "text": item.text.strip()} for item in body.choices]
        if fmt == "single_choice":
            if not isinstance(body.key, str) or body.key not in ids:
                raise _bad("online.question", "Choose the correct option.", "key")
            out["key"] = body.key
        else:
            key = body.key
            if not isinstance(key, list) or not key or len(set(key)) != len(key) or any(i not in ids for i in key):
                raise _bad("online.question", "Choose the correct options.", "key")
            if body.strategy not in MULTIPLE_STRATEGIES:
                raise _bad("online.question", "Choose a known multiple select strategy.", "strategy")
            out["key"] = [str(item) for item in key]
    elif fmt == "true_false":
        if not isinstance(body.key, bool):
            raise _bad("online.question", "Choose true or false.", "key")
        out["key"] = body.key
    elif fmt == "numeric":
        out["key"] = str(_dec(body.key, "key", "online.question"))
        tolerance = _dec(body.tolerance, "tolerance", "online.question")
        if tolerance < 0:
            raise _bad("online.question", "Tolerance cannot be negative.", "tolerance")
        out["tolerance"] = str(tolerance)
    else:
        rubric_ids = [item.id.strip() for item in body.rubric]
        if len(set(rubric_ids)) != len(rubric_ids) or not all(rubric_ids):
            raise _bad("online.question", "Give each rubric line a distinct id.", "rubric")
        for item in body.rubric:
            marks = _dec(item.marks, "rubric", "online.question")
            if marks < 0:
                raise _bad("online.question", "Rubric marks cannot be negative.", "rubric")
            out["rubric"].append({"id": item.id.strip(), "text": item.text.strip(), "marks": str(marks)})
    marks = body.marks
    out["marks"] = None if marks is None else str(_dec(marks, "marks", "online.question"))
    if out["marks"] is not None and Decimal(out["marks"]) < 0:
        raise _bad("online.question", "Marks cannot be negative.", "marks")
    return out


def _question_view(row: dict) -> dict:
    keys = (
        "format", "stem", "choices", "key", "tolerance", "strategy", "rubric", "marks", "explanation",
        "difficulty", "syllabus_item_ids", "file_id", "version",
    )
    return {"id": row["_id"], "question_id": row["question_id"], **{key: row.get(key) for key in keys}}


async def _insert_question(
    database, user: dict, course_id: str, question_id: str, version: int, body: QuestionBody
) -> dict:
    row = {
        "_id": _new_id(), "institute_id": user["institute_id"], "course_id": course_id,
        "question_id": question_id, "version": version, **_clean_question(body),
        "syllabus_item_ids": await _syllabus_ids(database, course_id, body.syllabus_item_ids),
        "created_by": user["_id"], "created_at": _now(),
    }
    try:
        await database.questions.insert_one(row)
    except DuplicateKeyError:
        raise AppError(409, "online.stale", "This question changed. Reload it and try again.") from None
    return row


@router.get("/courses/{course_id}/question-bank")
async def list_bank_questions(request: Request, course_id: str, q: str = "", format: str = "") -> dict:
    user = await current_user(request)
    database = db(request)
    _readable(user, course_id)
    await _course(database, user, course_id)
    query: dict[str, Any] = {"course_id": course_id}
    if format:
        query["format"] = format
    rows = await database.questions.find(query).sort([("question_id", 1), ("version", -1)]).to_list(length=5000)
    latest: dict[str, dict] = {}
    for row in rows:
        latest.setdefault(row["question_id"], row)
    needle = q.casefold().strip()
    items = [row for row in latest.values() if not needle or needle in row["stem"].casefold()]
    return {"items": [_question_view(row) for row in items], "total": len(items)}


@router.post("/courses/{course_id}/question-bank")
async def create_bank_question(request: Request, course_id: str, body: QuestionBody) -> dict:
    user = await current_user(request)
    database = db(request)
    course = await _course(database, user, course_id)
    _require_course_editor(user, course_id)
    _reject_archived(course, "This course is archived. Restore it before changing its questions.")
    row = await _insert_question(database, user, course_id, _new_id(), 1, body)
    await _audit(request, user, "online.question_create", course_id, {"question_id": row["question_id"]})
    return _question_view(row)


@router.post("/questions/{question_id}/versions")
async def add_question_version(request: Request, question_id: str, body: QuestionBody) -> dict:
    user = await current_user(request)
    database = db(request)
    last = await database.questions.find_one(
        {"question_id": question_id, "institute_id": user["institute_id"]}, sort=[("version", -1)]
    )
    if last is None:
        raise AppError(404, "not_found", "That record was not found.")
    _readable(user, last["course_id"])
    _require_course_editor(user, last["course_id"])
    row = await _insert_question(database, user, last["course_id"], question_id, last["version"] + 1, body)
    await _audit(request, user, "online.question_version", last["course_id"], {
        "question_id": question_id, "version": row["version"],
    })
    return _question_view(row)


# ---- drafts and publish ------------------------------------------------------------------------


def _draft_view(row: dict) -> dict:
    keys = (
        "title", "type_key", "type_version", "syllabus_item_ids", "subject_id", "exam_kind", "papers", "marking",
        "duration_minutes", "attempt_limit", "availability_start", "availability_end", "release", "published_version",
    )
    return {"id": row["_id"], "course_id": row["course_id"], **{key: row.get(key) for key in keys}}


async def _course_type(database, course_id: str, type_key: str) -> dict:
    row = await database.course_assessment_types.find_one({"course_id": course_id, "type_key": type_key})
    if row is None:
        raise _bad("online.type", "Enable that assessment type on this course first.", "type_key")
    return row


def _with_ids(papers: list[Paper]) -> list[dict]:
    out = []
    for paper in papers:
        data = paper.model_dump()
        data["id"] = data["id"] or _new_id()
        for section in data["sections"]:
            section["id"] = section["id"] or _new_id()
            for group in section["groups"]:
                group["id"] = group["id"] or _new_id()
        out.append(data)
    return out


async def _clean_draft(database, user: dict, course_id: str, body: DraftBody, creating: bool) -> dict:
    sent = body.model_fields_set
    changes: dict[str, Any] = {}
    if creating or "title" in sent:
        changes["title"] = _text(body.title, 200, "title", "online.title")
    if creating or "type_key" in sent:
        row = await _course_type(database, course_id, body.type_key or "")
        changes["type_key"], changes["type_version"] = row["type_key"], row["version"]
    if "syllabus_item_ids" in sent:
        changes["syllabus_item_ids"] = await _syllabus_ids(
            database, course_id, body.syllabus_item_ids, required=True
        )
    if "subject_id" in sent:
        if body.subject_id and await database.subjects.find_one(
            {"_id": body.subject_id, "institute_id": user["institute_id"], "course_id": course_id}
        ) is None:
            raise _bad("online.subject", "Choose a subject on this course.", "subject_id")
        changes["subject_id"] = body.subject_id or None
    if "exam_kind" in sent:
        kind = (body.exam_kind or "").strip()
        if kind and active_exam_type(await course_exam_types(database, course_id), kind) is None:
            raise _bad("online.exam_kind", "Choose an exam type for this course.", "exam_kind")
        changes["exam_kind"] = kind
    if "papers" in sent:
        changes["papers"] = _with_ids(body.papers or [])
    if "marking" in sent:
        _marking(body.marking)
        changes["marking"] = body.marking or {}
    for key in ("duration_minutes", "attempt_limit", "availability_start", "availability_end"):
        if key in sent:
            value = getattr(body, key)
            changes[key] = _aware(value) if isinstance(value, datetime) else value
    if "release" in sent or creating:
        release = body.release or "after_grading"
        if release not in RELEASES:
            raise _bad("online.release", "Choose when answers are released.", "release")
        changes["release"] = release
    return changes


@router.get("/courses/{course_id}/online-assessments")
async def list_online_assessments(request: Request, course_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    _readable(user, course_id)
    await _course(database, user, course_id)
    rows = await database.online_assessments.find({"course_id": course_id}).sort("created_at", -1).to_list(length=500)
    return {"items": [_draft_view(row) for row in rows]}


@router.post("/courses/{course_id}/online-assessments")
async def create_online_assessment(request: Request, course_id: str, body: DraftBody) -> dict:
    user = await current_user(request)
    database = db(request)
    course = await _course(database, user, course_id)
    _require_course_editor(user, course_id)
    _reject_archived(course, "This course is archived. Restore it before adding assessments.")
    row = {
        "_id": _new_id(), "institute_id": user["institute_id"], "course_id": course_id,
        "syllabus_item_ids": [], "subject_id": None, "exam_kind": "", "papers": [], "marking": {},
        "duration_minutes": None, "attempt_limit": None, "availability_start": None, "availability_end": None,
        "published_version": 0, "created_by": user["_id"], "created_at": _now(),
        **await _clean_draft(database, user, course_id, body, True),
    }
    await database.online_assessments.insert_one(row)
    await _audit(request, user, "online.assessment_create", course_id, {"id": row["_id"], "title": row["title"]})
    return _draft_view(row)


@router.get("/online-assessments/{assessment_id}")
async def get_online_assessment(request: Request, assessment_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    view = _draft_view(await _owned(database, "online_assessments", user, assessment_id))
    latest = await database.assessment_versions.find_one({"assessment_id": assessment_id}, sort=[("version", -1)])
    view["published_version_id"] = latest["_id"] if latest else None
    return view


@router.patch("/online-assessments/{assessment_id}")
async def patch_online_assessment(request: Request, assessment_id: str, body: DraftBody) -> dict:
    user = await current_user(request)
    database = db(request)
    row = await _owned(database, "online_assessments", user, assessment_id)
    _require_course_editor(user, row["course_id"])
    changes = await _clean_draft(database, user, row["course_id"], body, False)
    if changes:
        changes["updated_at"] = _now()
        await database.online_assessments.update_one({"_id": assessment_id}, {"$set": changes})
        row = {**row, **changes}
        await _audit(request, user, "online.assessment_edit", row["course_id"], {"id": assessment_id})
    return _draft_view(row)


async def _build_version(database, draft: dict, course_type: dict) -> dict:
    body = course_type["body"]
    start, end = _aware(draft.get("availability_start")), _aware(draft.get("availability_end"))
    if start and end and end <= start:
        raise _bad("online.window", "The availability end must be after its start.", "availability_end")
    syllabus_ids = await _syllabus_ids(database, draft["course_id"], draft.get("syllabus_item_ids"), required=True)
    papers_in = draft.get("papers") or []
    if not papers_in:
        raise _bad("online.structure", "Add at least one paper.", "papers")
    refs = {item["question_id"] for paper in papers_in for sec in paper["sections"]
            for grp in sec["groups"] for item in grp["questions"]}
    rows = await database.questions.find(
        {"course_id": draft["course_id"], "question_id": {"$in": list(refs)}}
    ).to_list(length=5000)
    bank: dict[tuple[str, int], dict] = {(row["question_id"], row["version"]): row for row in rows}
    newest = {qid: max(v for (q, v) in bank if q == qid) for qid in {q for q, _v in bank}}
    base = _marking(body["marking"], draft.get("marking"))
    papers, questions, seen = [], [], set()
    for paper in papers_in:
        if not paper["sections"]:
            raise _bad("online.structure", "Every paper needs a section.", "papers")
        paper_marking = _marking(base, paper.get("marking"))
        sections = []
        for section in paper["sections"]:
            section_marking = _marking(paper_marking, section.get("marking"))
            groups, ids = [], []
            for group in section["groups"]:
                group_marking = _marking(section_marking, group.get("marking"))
                group_ids = []
                for ref in group["questions"]:
                    version = ref.get("version") or newest.get(ref["question_id"])
                    row = bank.get((ref["question_id"], version))
                    if row is None:
                        raise _bad("online.question", "A chosen question was not found on this course.", "papers")
                    if ref["question_id"] in seen:
                        raise _bad("online.question", "A question can appear once per assessment.", "papers")
                    seen.add(ref["question_id"])
                    if row["format"] not in body["formats"]:
                        raise _bad("online.format", "This type does not allow that question format.", "papers")
                    if row["format"] in MANUAL and not body["manual_grading"]:
                        raise _bad("online.manual", "This assessment type does not allow written answers.", "papers")
                    marking = _marking(group_marking, {"strategy": row.get("strategy") or "all_or_nothing"})
                    if row.get("marks") is not None:
                        marking = _marking(marking, {"correct": row["marks"]})
                    questions.append({
                        "qid": row["question_id"], "version": row["version"], "paper_id": paper["id"],
                        "section_id": section["id"], "group_id": group["id"], "marking": marking,
                        **{key: row.get(key) for key in (
                            "format", "stem", "choices", "key", "tolerance", "rubric", "explanation",
                            "difficulty", "file_id",
                        )},
                    })
                    group_ids.append(row["question_id"])
                groups.append({
                    "id": group["id"], "title": group["title"], "passage": group["passage"],
                    "question_ids": group_ids,
                })
                ids.extend(group_ids)
            choose = section.get("choose")
            if section["required"] and not ids:
                label = section["title"] or "Untitled"
                raise _bad("online.section_empty", f"Section “{label}” is required but has no questions.", "papers")
            if choose is not None and not 1 <= choose <= len(ids):
                raise _bad("online.choose", "Choose-N must be between 1 and the number of questions.", "papers")
            sections.append({
                "id": section["id"], "title": section["title"], "required": section["required"],
                "choose": choose, "groups": groups, "question_ids": ids,
            })
        papers.append({"id": paper["id"], "title": paper["title"], "sections": sections})
    version = {
        "title": draft["title"], "type_key": course_type["type_key"], "type_version": course_type["version"],
        "type_snapshot": body, "syllabus_item_ids": syllabus_ids,
        "subject_id": draft.get("subject_id"), "exam_kind": draft.get("exam_kind") or "",
        "papers": papers, "questions": questions, "pass_rules": body["pass_rules"],
        "official_score": body["official_score"], "release": draft.get("release") or "after_grading",
        "duration_minutes": draft.get("duration_minutes") or body.get("duration_minutes"),
        "attempt_limit": draft.get("attempt_limit") or body.get("attempt_limit"),
        "availability_start": start, "availability_end": end,
    }
    version["maximum"] = _evaluate(version, {}, {}, {})["maximum"]
    return version


@router.post("/online-assessments/{assessment_id}/publish")
async def publish_online_assessment(request: Request, assessment_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    draft = await _owned(database, "online_assessments", user, assessment_id)
    _require(user, "marksheet.publish", draft["course_id"], draft.get("subject_id"))
    course_type = await _course_type(database, draft["course_id"], draft["type_key"])
    built = await _build_version(database, draft, course_type)
    for _ in range(3):
        last = await database.assessment_versions.find_one({"assessment_id": assessment_id}, sort=[("version", -1)])
        document = {
            "_id": _new_id(), "institute_id": user["institute_id"], "course_id": draft["course_id"],
            "assessment_id": assessment_id, "version": (last["version"] if last else 0) + 1, **built,
            "published_by": user["_id"], "published_at": _now(),
        }
        try:
            await database.assessment_versions.insert_one(document)
            break
        except DuplicateKeyError:
            continue
    else:
        raise AppError(409, "online.stale", "This assessment was published at the same time. Try again.")
    await database.online_assessments.update_one(
        {"_id": assessment_id},
        {"$set": {"published_version": document["version"], "type_version": course_type["version"]}},
    )
    await _audit(request, user, "online.publish", draft["course_id"], {
        "assessment_id": assessment_id, "version_id": document["_id"], "version": document["version"],
    })
    return {"version_id": document["_id"], "version": document["version"], "maximum": document["maximum"]}


# ---- scoring a sitting -------------------------------------------------------------------------


def _blank(answer: Any) -> bool:
    return answer is None or answer == "" or answer == [] or answer == {}


def _counted(section: dict, answers: dict, selections: dict) -> set[str]:
    ids = section["question_ids"]
    choose = section.get("choose")
    if not choose:
        return set(ids)
    picked = [item for item in dict.fromkeys(selections.get(section["id"]) or []) if item in ids][:choose]
    for wanted_blank in (False, True):
        for item in ids:
            if len(picked) < choose and item not in picked and (wanted_blank or not _blank(answers.get(item))):
                picked.append(item)
    return set(picked)


def _auto_score(question: dict, answer: Any, rule: Marking) -> Decimal:
    fmt = question["format"]
    if fmt == "single_choice":
        return score_single_choice(answer, question["key"], rule)
    if fmt == "true_false":
        return score_true_false(answer, question["key"], rule)
    if fmt == "multiple_select":
        return score_multiple_select(answer, question["key"], rule, question["marking"]["strategy"])
    return score_numeric(answer, question["key"], rule, question.get("tolerance") or "0")


def _evaluate(version: dict, answers: dict, selections: dict, manual: dict) -> dict:
    by_id = {item["qid"]: item for item in version["questions"]}
    rows: dict[str, dict] = {}
    papers: dict[str, dict] = {}
    total, maximum, pending = Decimal(0), Decimal(0), False
    for paper in version["papers"]:
        paper_score, paper_max = Decimal(0), Decimal(0)
        for section in paper["sections"]:
            counted = _counted(section, answers, selections)
            for qid in section["question_ids"]:
                question = by_id[qid]
                rule = _rule(question["marking"])
                if qid not in counted:
                    rows[qid] = {"score": "0", "maximum": "0", "state": "not_counted"}
                    continue
                top = round_score(rule.correct, rule.places, rule.rounding)
                answer = answers.get(qid)
                if question["format"] not in MANUAL:
                    score, state = _auto_score(question, answer, rule), "auto"
                elif _blank(answer):
                    score, state = round_score(rule.unanswered, rule.places, rule.rounding), "graded"
                elif qid in manual:
                    score, state = Decimal(manual[qid]["score"]), "graded"
                else:
                    score, state, pending = Decimal(0), "pending", True
                rows[qid] = {"score": str(score), "maximum": str(top), "state": state}
                paper_score, paper_max = paper_score + score, paper_max + top
        papers[paper["id"]] = {"score": str(paper_score), "maximum": str(paper_max)}
        total, maximum = total + paper_score, maximum + paper_max
    return {"rows": rows, "papers": papers, "total": str(total), "maximum": str(maximum), "pending": pending}


def _score_attempt(version: dict, attempt: dict) -> dict:
    return _evaluate(
        version, attempt.get("answers") or {}, attempt.get("selections") or {}, attempt.get("manual") or {}
    )


def _passes(rules: list[dict], result: dict) -> bool:
    papers = {key: (Decimal(item["score"]), Decimal(item["maximum"])) for key, item in result["papers"].items()}
    for rule in rules:
        if rule["scope"] == "total":
            groups = [(Decimal(result["total"]), Decimal(result["maximum"]))]
        elif rule["scope"] == "each_paper":
            groups = list(papers.values())
        else:
            chosen = [papers[key] for key in rule.get("paper_ids") or papers if key in papers]
            groups = [(sum(item[0] for item in chosen), sum(item[1] for item in chosen))]
        for score, top in groups:
            have = score if rule["unit"] == "marks" else (score / top * 100 if top else Decimal(0))
            if have < Decimal(rule["value"]):
                return False
    return True


def _settle(version: dict, result: dict) -> tuple[str, str | None]:
    if result["pending"]:
        return "pending_grading", None
    rules = version.get("pass_rules") or []
    return "graded", (None if not rules else "passed" if _passes(rules, result) else "failed")


# ---- sittings ----------------------------------------------------------------------------------


def _iso(value: datetime | None) -> str | None:
    value = _aware(value)
    return value.isoformat() if value else None


def _released(version: dict, attempt: dict) -> bool:
    if attempt["status"] == "in_progress":
        return False
    release = version.get("release")
    return release == "after_submit" or (release == "after_grading" and attempt["status"] == "graded") or (
        release == "manual" and bool(attempt.get("released"))
    )


def _attempt_view(version: dict, attempt: dict) -> dict:
    by_id = {item["qid"]: item for item in version["questions"]}
    released = _released(version, attempt)
    questions = []
    for qid in attempt["question_ids"]:
        item = by_id[qid]
        row = {
            "id": qid, "format": item["format"], "stem": item["stem"], "paper_id": item["paper_id"],
            "section_id": item["section_id"], "group_id": item["group_id"], "file_id": item.get("file_id"),
            "choices": item["choices"],
            "marking": {key: item["marking"][key] for key in ("correct", "incorrect", "unanswered")},
        }
        if released:
            row["key"], row["explanation"] = item["key"], item["explanation"]
            row["result"] = (attempt.get("result") or {}).get("rows", {}).get(qid)
        questions.append(row)
    groups = {grp["id"]: {"title": grp["title"], "passage": grp["passage"]}
              for paper in version["papers"] for sec in paper["sections"] for grp in sec["groups"]}
    out = {
        "id": attempt["_id"], "version_id": version["_id"], "assessment_id": version["assessment_id"],
        "student_id": attempt["student_id"], "status": attempt["status"], "released": released,
        "started_at": _iso(attempt["started_at"]), "deadline_at": _iso(attempt.get("deadline_at")),
        "submitted_at": _iso(attempt.get("submitted_at")), "extra_minutes": attempt.get("extra_minutes", 0),
        "answers": attempt.get("answers") or {}, "selections": attempt.get("selections") or {},
        "questions": questions, "groups": groups,
        "structure": [{"id": p["id"], "title": p["title"], "sections": [
            {"id": s["id"], "title": s["title"], "required": s["required"], "choose": s["choose"]}
            for s in p["sections"]]} for p in version["papers"]],
    }
    if released:
        result = attempt["result"]
        out["score"] = {"total": result["total"], "maximum": result["maximum"], "outcome": attempt.get("outcome")}
    return out


async def _version_for(database, user: dict, version_id: str) -> dict:
    return await _owned(database, "assessment_versions", user, version_id)


async def _load_attempt(request: Request, user: dict, attempt_id: str) -> tuple[dict, dict]:
    database = db(request)
    attempt = await _owned(database, "online_attempts", user, attempt_id)
    return attempt, await database.assessment_versions.find_one({"_id": attempt["version_id"]})


def _expired(attempt: dict, at: datetime) -> bool:
    deadline = _aware(attempt.get("deadline_at"))
    return attempt["status"] == "in_progress" and deadline is not None and at >= deadline


async def _finalize(request: Request, user: dict, version: dict, attempt: dict, key: str | None, at: datetime) -> dict:
    """Close an open sitting from its saved answers. A second caller finds it already closed."""
    database = db(request)
    result = _score_attempt(version, attempt)
    status, outcome = _settle(version, result)
    deadline = _aware(attempt.get("deadline_at"))
    done = await database.online_attempts.find_one_and_update(
        {"_id": attempt["_id"], "status": "in_progress"},
        {"$set": {
            "status": status, "outcome": outcome, "result": result, "submit_key": key,
            "submitted_at": min(at, deadline) if deadline else at,
        }, "$unset": {"open_key": ""}},
        return_document=ReturnDocument.AFTER,
    )
    if done is None:
        return await database.online_attempts.find_one({"_id": attempt["_id"]})
    await _project(request, user, version, done)
    return done


async def _project(request: Request, user: dict, version: dict, attempt: dict) -> bool:
    """One online result in the existing collections, only for a subject-bound, fully graded sitting."""
    database = db(request)
    if not version.get("subject_id") or attempt["status"] != "graded":
        return False
    enrollment = await database.enrollments.find_one({
        "institute_id": attempt["institute_id"], "student_id": attempt["student_id"],
        "course_id": version["course_id"], "ended_on": {"$in": [None, ""]},
    })
    if enrollment is None:
        return False
    identity = f"online|{version['_id']}|{attempt['_id']}"
    score, maximum = float(attempt["result"]["total"]), float(attempt["result"]["maximum"])
    existing = await database.assessments.find_one({"institute_id": attempt["institute_id"], "identity_key": identity})
    if existing is not None:
        sheet = await database.marksheets.find_one({"assessment_id": existing["_id"]})
        await database.results.update_many({"marksheet_id": sheet["_id"]}, {"$set": {"score": score}})
        await _audit(
            request, user, "online.result_regrade", version["course_id"], {"identity_key": identity, "score": score}
        )
    else:
        today = _now().date().isoformat()
        assessment_id, attempt_row_id, sheet_id = _new_id(), _new_id(), _new_id()
        title = version["title"]
        shared = {
            "institute_id": attempt["institute_id"], "course_id": version["course_id"],
            "subject_id": version["subject_id"], "branch_id": enrollment.get("branch_id"),
            "paper_id": "", "exam_type": "subject", "exam_kind": version["exam_kind"],
        }
        await database.assessments.insert_one({
            "_id": assessment_id, "identity_key": identity, "title": title, "title_key": name_key(title),
            "format": "descriptive" if any(q["format"] in MANUAL for q in version["questions"]) else "mcq",
            "batch_ids": [enrollment["batch_id"]], "exam_date": today, "maximum": maximum,
            "online_attempt_id": attempt["_id"], **shared,
        })
        await database.attempts.insert_one({
            "_id": attempt_row_id, "institute_id": attempt["institute_id"], "assessment_id": assessment_id,
            "kind": "original", "maximum": maximum,
        })
        sheet = {
            "_id": sheet_id, "assessment_id": assessment_id, "attempt_id": attempt_row_id,
            "cohort_key": enrollment["batch_id"], "batch_ids": [enrollment["batch_id"]], "title": title,
            "maximum": maximum, "exam_date": today, "status": "published", "revision": 1, "active_revision": 1,
            "published_at": _now(), "source_sheet": "Online assessment", "uploader_id": user["_id"],
            "edit_version": 0, "attempt_kind": "original", **shared,
        }
        await database.marksheets.insert_one(sheet)
        await database.results.insert_one({
            "_id": _new_id(), "institute_id": attempt["institute_id"], "marksheet_id": sheet_id,
            "enrollment_id": enrollment["_id"], "student_id": attempt["student_id"], "revision": 1, "active": True,
            "status": "scored", "score": score, "maximum": maximum, "exam_date": today, "title": title,
            "assessment_id": assessment_id, "attempt_kind": "original", "counts_in_aggregate": True,
            "batch_id": enrollment["batch_id"], "source": {"online_attempt_id": attempt["_id"]}, **shared,
        })
    from app.assessments.marks import refresh_sheet_marks

    await refresh_sheet_marks(database, sheet)
    return True


@router.post("/assessment-versions/{version_id}/attempts")
async def start_attempt(request: Request, version_id: str, body: StartBody) -> dict:
    user = await current_user(request)
    database = db(request)
    version = await _version_for(database, user, version_id)
    _require(user, "marksheet.edit_draft", version["course_id"], version.get("subject_id"))
    if not body.student_id or await database.students.find_one(
        {"_id": body.student_id, "institute_id": user["institute_id"]}
    ) is None:
        raise _bad("online.student", "Choose a student.", "student_id")
    open_key = f"{version_id}|{body.student_id}"
    found = await database.online_attempts.find_one({"open_key": open_key})
    if found is not None and not _expired(found, _now()):
        return {**_attempt_view(version, found), "resumed": True}
    if found is not None:
        await _finalize(request, user, version, found, None, _now())
    now = _now()
    start, end = _aware(version.get("availability_start")), _aware(version.get("availability_end"))
    if (start and now < start) or (end and now >= end):
        raise AppError(422, "attempt.window", "This assessment is not open for sittings now.")
    limit = version.get("attempt_limit")
    if limit and await database.online_attempts.count_documents(
        {"version_id": version_id, "student_id": body.student_id, "status": {"$ne": "in_progress"}}
    ) >= limit:
        raise AppError(409, "attempt.limit", "The attempt limit for this assessment has been reached.")
    deadline = None
    if version.get("duration_minutes"):
        deadline = now + timedelta(minutes=version["duration_minutes"])
    if end and (deadline is None or end < deadline):
        deadline = end
    order = [qid for paper in version["papers"] for sec in paper["sections"] for qid in sec["question_ids"]]
    attempt = {
        "_id": _new_id(), "institute_id": user["institute_id"], "course_id": version["course_id"],
        "version_id": version_id, "student_id": body.student_id, "question_ids": order, "answers": {},
        "selections": {}, "manual": {}, "started_at": now, "deadline_at": deadline, "extra_minutes": 0,
        "status": "in_progress", "open_key": open_key, "created_by": user["_id"],
    }
    try:
        await database.online_attempts.insert_one(attempt)
    except DuplicateKeyError:
        found = await database.online_attempts.find_one({"open_key": open_key})
        return {**_attempt_view(version, found), "resumed": True}
    await _audit(request, user, "online.attempt_start", version["course_id"], {
        "attempt_id": attempt["_id"], "student_id": body.student_id,
    })
    return {**_attempt_view(version, attempt), "resumed": False}


@router.get("/online-attempts/{attempt_id}")
async def get_attempt(request: Request, attempt_id: str) -> dict:
    user = await current_user(request)
    attempt, version = await _load_attempt(request, user, attempt_id)
    if _expired(attempt, _now()):
        attempt = await _finalize(request, user, version, attempt, None, _now())
    return _attempt_view(version, attempt)


@router.patch("/online-attempts/{attempt_id}")
async def patch_attempt(request: Request, attempt_id: str, body: AttemptPatch) -> dict:
    user = await current_user(request)
    database = db(request)
    attempt, version = await _load_attempt(request, user, attempt_id)
    _require(user, "marksheet.edit_draft", version["course_id"], version.get("subject_id"))
    key = (body.idempotency_key or "").strip() or None
    if body.submit and key is None:
        raise _bad("attempt.key", "Send an idempotency key with a submission.", "idempotency_key")
    now = _now()
    if _expired(attempt, now):
        attempt = await _finalize(request, user, version, attempt, key if body.submit else None, now)
        if not body.submit:
            raise AppError(409, "attempt.expired", "The time for this attempt has ended.")
    if attempt["status"] != "in_progress":
        if body.submit and key and key == attempt.get("submit_key"):
            return _attempt_view(version, attempt)
        raise AppError(409, "attempt.closed", "This attempt has already been submitted.")
    changes: dict[str, Any] = {}
    for qid, answer in (body.answers or {}).items():
        if qid not in attempt["question_ids"]:
            raise _bad("attempt.question", "That question is not part of this attempt.", "answers")
        changes[f"answers.{qid}"] = answer
    sections = {sec["id"]: sec for paper in version["papers"] for sec in paper["sections"]}
    for section_id, picks in (body.selections or {}).items():
        section = sections.get(section_id)
        if section is None or not section.get("choose") or any(pick not in section["question_ids"] for pick in picks):
            raise _bad("attempt.selection", "Choose questions from a choose-N section.", "selections")
        changes[f"selections.{section_id}"] = list(dict.fromkeys(picks))
    if changes:
        await database.online_attempts.update_one({"_id": attempt_id, "status": "in_progress"}, {"$set": changes})
    attempt = await database.online_attempts.find_one({"_id": attempt_id})
    if body.submit:
        attempt = await _finalize(request, user, version, attempt, key, now)
        if attempt.get("submit_key") != key:
            raise AppError(409, "attempt.closed", "This attempt has already been submitted.")
    return _attempt_view(version, attempt)


@router.post("/online-attempts/{attempt_id}/grade")
async def grade_attempt(request: Request, attempt_id: str, body: GradeBody) -> dict:
    user = await current_user(request)
    database = db(request)
    attempt, version = await _load_attempt(request, user, attempt_id)
    _require(user, "marksheet.edit_draft", version["course_id"], version.get("subject_id"))
    if attempt["status"] == "in_progress":
        raise AppError(409, "attempt.open", "Grade a sitting after it is submitted.")
    by_id = {item["qid"]: item for item in version["questions"]}
    rows = attempt["result"]["rows"]
    changes: dict[str, Any] = {}
    for item in body.items:
        question = by_id.get(item.question_id)
        state = rows.get(item.question_id, {}).get("state")
        if question is None or question["format"] not in MANUAL or state in (None, "not_counted"):
            raise _bad("grade.question", "Only counted written answers can be graded.", "items")
        top = Decimal(rows[item.question_id]["maximum"])
        if item.rubric is not None:
            lines = {line["id"]: Decimal(line["marks"]) for line in question["rubric"]}
            given = {key: _dec(value, "rubric", "grade.score") for key, value in item.rubric.items()}
            if any(key not in lines or value < 0 or value > lines[key] for key, value in given.items()):
                raise _bad("grade.score", "Rubric scores must fit the rubric.", "rubric")
            score = sum(given.values(), Decimal(0))
        elif item.score is not None:
            score = _dec(item.score, "score", "grade.score")
        else:
            raise _bad("grade.score", "Enter a score.", "score")
        if score < 0 or score > top:
            raise _bad("grade.score", f"Use a score from 0 to {top}.", "score")
        changes[f"manual.{item.question_id}"] = {
            "score": str(score), "rubric": item.rubric, "comment": item.comment.strip()[:2000],
            "by": user["_id"], "at": _now(),
        }
    if body.release is not None:
        changes["released"] = body.release
    await database.online_attempts.update_one({"_id": attempt_id}, {"$set": changes})
    attempt = await database.online_attempts.find_one({"_id": attempt_id})
    result = _score_attempt(version, attempt)
    status, outcome = _settle(version, result)
    attempt = await database.online_attempts.find_one_and_update(
        {"_id": attempt_id}, {"$set": {"status": status, "outcome": outcome, "result": result}},
        return_document=ReturnDocument.AFTER,
    )
    projected = await _project(request, user, version, attempt)
    await _audit(request, user, "online.grade", version["course_id"], {
        "attempt_id": attempt_id, "questions": [item.question_id for item in body.items], "status": status,
    })
    return {
        "id": attempt_id, "status": status, "outcome": outcome, "total": result["total"],
        "maximum": result["maximum"], "pending": result["pending"], "projected": projected,
    }
