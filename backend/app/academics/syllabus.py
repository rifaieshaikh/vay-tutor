"""Course syllabus: a draft outline, a published snapshot, and a one-way copy from curriculum.

Subjects, papers, and units stay the live spine for exams and marksheets. Syllabus items may link
to them by id. Migration and import only read curriculum; writes happen only when staff ask to
create a linked unit or paper from a syllabus item.
"""

from __future__ import annotations

import asyncio
import math
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

from bson import ObjectId
from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field
from pymongo import ReturnDocument, UpdateOne
from pymongo.errors import DuplicateKeyError

from app.academics.catalog import _node_visible, _reject_archived, _require_course_editor, calendar_date
from app.academics.curriculum import active_kind, public_kinds
from app.deps import current_user, db, write_audit
from app.errors import AppError
from app.security import name_key

router = APIRouter(prefix="/api/v1")

FIELD_KINDS = (
    "short_text",
    "long_text",
    "number",
    "boolean",
    "date",
    "single_select",
    "multiple_select",
    "url",
)
_LIMIT = 20000
_LEASE_SECONDS = 30
_TEXT_LIMITS = {"short_text": 200, "long_text": 5000}


class ItemBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = ""
    type_key: str = ""
    parent_id: str | None = None
    description: str | None = None
    fields: dict[str, Any] | None = None
    ensure_link: bool = False
    subject_id: str | None = None


class ItemPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = None
    description: str | None = None
    fields: dict[str, Any] | None = None
    parent_id: str | None = None
    position: int | None = Field(default=None, ge=0)
    type_key: str | None = None
    confirm_retire: bool = False


class TemplateBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    template_id: str = ""


class InsertLevelBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    item_id: str = ""
    type_key: str = ""
    title: str = ""


class TypeAddBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str = ""
    key: str | None = None
    children: list[str] | None = None
    nest_under: list[str] | None = None


class TypePatchBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str | None = None
    children: list[str] | None = None
    nest_under: list[str] | None = None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _new_id() -> str:
    return str(ObjectId())


async def _course(database, institute_id: str, course_id: str) -> dict:
    course = await database.courses.find_one({"_id": course_id, "institute_id": institute_id})
    if course is None:
        raise AppError(404, "not_found", "That record was not found.")
    return course


async def _readable_course(database, user: dict, course_id: str) -> dict:
    if not _node_visible(user, {"institute_id": user["institute_id"], "course_id": course_id}):
        raise AppError(403, "auth.forbidden", "You do not have permission for that action.")
    return await _course(database, user["institute_id"], course_id)


async def _editable_course(database, user: dict, course_id: str) -> dict:
    course = await _course(database, user["institute_id"], course_id)
    _require_course_editor(user, course["_id"])
    _reject_archived(course, "This course is archived. Restore it before changing its syllabus.")
    return course


def _title(value: str | None) -> str:
    text = " ".join(str(value or "").split())
    if not text:
        raise AppError(422, "syllabus.title", "Enter a title.", field="title")
    if len(text) > 200:
        raise AppError(422, "syllabus.title", "Use 200 characters or fewer.", field="title")
    return text


def _description(value: str | None) -> str:
    text = str(value or "").strip()
    if len(text) > 2000:
        raise AppError(422, "syllabus.description", "Use 2000 characters or fewer.", field="description")
    return text


def _type(types: list[dict], key: str) -> dict | None:
    return next((item for item in types if item["key"] == key), None)


def _ensure_type(types: list[dict], key: str, label: str, root: bool = False) -> dict:
    found = _type(types, key)
    if found is None:
        found = {"key": key, "label": label, "roots": root, "children": [], "fields": [], "archived": False}
        types.append(found)
    return found


def _allow_child(types: list[dict], parent_key: str, child_key: str) -> None:
    parent = _type(types, parent_key)
    if parent is not None and child_key not in parent["children"]:
        parent["children"].append(child_key)


def _type_key_from_label(label: str) -> str:
    return "-".join(name_key(label).split())


def _copy_types(types: list[dict]) -> list[dict]:
    return [
        dict(
            item,
            children=list(item.get("children") or []),
            fields=[dict(row) for row in item.get("fields") or []],
        )
        for item in types
    ]


def _set_nest_under(types: list[dict], child_key: str, nest_under: list[str]) -> None:
    wanted = list(dict.fromkeys(nest_under))
    for row in types:
        if row["key"] == child_key:
            continue
        children = list(row.get("children") or [])
        if row["key"] in wanted:
            if child_key not in children:
                children.append(child_key)
        else:
            children = [key for key in children if key != child_key]
        row["children"] = children


def _set_children(types: list[dict], parent_key: str, children: list[str]) -> None:
    parent = _type(types, parent_key)
    if parent is None:
        raise AppError(404, "not_found", "That record was not found.")
    keys = list(dict.fromkeys(children))
    known = {row["key"] for row in types}
    for key in keys:
        if key not in known:
            raise AppError(422, "syllabus.type", "Choose types that exist on this syllabus.", field="children")
        if key == parent_key:
            raise AppError(422, "syllabus.type", "A level cannot contain itself.", field="children")
    parent["children"] = keys


def _placement_clash(types: list[dict], rows: list[dict]) -> set[str]:
    by_id = {row["_id"]: row for row in rows}
    clash: set[str] = set()
    for row in rows:
        found = _type(types, row["type_key"])
        parent = by_id.get(row.get("parent_id"))
        if found is None or found.get("archived"):
            clash.add(row["type_key"])
        elif parent is None and not found.get("roots"):
            clash.add(row["type_key"])
        elif parent is not None:
            holder = _type(types, parent["type_key"])
            if holder is None or row["type_key"] not in holder.get("children", []):
                clash.add(row["type_key"])
    return clash


def _check_place(types: list[dict], type_key: str, parent: dict | None) -> None:
    if parent is None:
        found = _type(types, type_key)
        if found is None or not found.get("roots"):
            raise AppError(422, "syllabus.place", "That type cannot sit at the top level.", field="type_key")
        return
    holder = _type(types, parent["type_key"])
    if holder is None or type_key not in holder.get("children", []):
        raise AppError(422, "syllabus.place", "That type cannot sit under this parent.", field="type_key")


def _active_type(types: list[dict], key: str) -> dict:
    found = _type(types, key)
    if found is None or found.get("archived"):
        raise AppError(422, "syllabus.type", "Choose a type from this syllabus.", field="type_key")
    return found


def _clean_value(definition: dict, value: Any) -> Any:
    field = definition["id"]
    kind = definition["kind"]
    if value is None or value == "" or value == []:
        return None

    def bad(message: str) -> AppError:
        return AppError(422, "syllabus.field", message, field=field)

    if kind in _TEXT_LIMITS:
        if not isinstance(value, str):
            raise bad("Enter text.")
        text = value.strip() if kind == "long_text" else " ".join(value.split())
        if len(text) > _TEXT_LIMITS[kind]:
            raise bad(f"Use {_TEXT_LIMITS[kind]} characters or fewer.")
        return text or None
    if kind == "number":
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise bad("Enter a number.")
        return value
    if kind == "boolean":
        if not isinstance(value, bool):
            raise bad("Choose yes or no.")
        return value
    if kind == "date":
        if not isinstance(value, str):
            raise bad("Use a date as YYYY-MM-DD.")
        return calendar_date(value, field) or None
    if kind == "single_select":
        if not isinstance(value, str) or value not in definition.get("options", []):
            raise bad("Choose one of the listed options.")
        return value
    if kind == "multiple_select":
        options = definition.get("options", [])
        if not isinstance(value, list) or any(not isinstance(item, str) or item not in options for item in value):
            raise bad("Choose from the listed options.")
        return list(dict.fromkeys(value))
    if kind == "url":
        parsed = urlparse(value) if isinstance(value, str) else None
        if parsed is None or parsed.scheme not in {"http", "https"} or not parsed.netloc or len(value) > 500:
            raise bad("Use a web address starting with http:// or https://.")
        return value.strip()
    raise bad("This field type is not supported.")


def _apply_fields(type_def: dict, current: dict, patch: dict) -> dict:
    defs = {item["id"]: item for item in type_def.get("fields") or []}
    result = dict(current)
    for field_id, value in patch.items():
        definition = defs.get(field_id)
        if definition is None:
            raise AppError(422, "syllabus.field", "That field is not part of this type.", field=field_id)
        cleaned = _clean_value(definition, value)
        if cleaned is None:
            result.pop(field_id, None)
        else:
            result[field_id] = cleaned
    return result


def _fit_fields(type_def: dict, fields: dict, retained: dict) -> tuple[dict, dict, list[str]]:
    """Move values the type no longer defines to retained_fields; restore ones it defines again."""
    defs = {item["id"]: item for item in type_def.get("fields") or []}
    kept: dict = {}
    parked: dict = {}
    for field_id, value in {**retained, **fields}.items():
        cleaned = None
        if field_id in defs:
            try:
                cleaned = _clean_value(defs[field_id], value)
            except AppError:
                cleaned = None
        if cleaned is None:
            parked[field_id] = value
        else:
            kept[field_id] = cleaned
    return kept, parked, [field_id for field_id in fields if field_id not in kept]


def _public_item(row: dict) -> dict:
    return {
        "id": row["_id"],
        "parent_id": row.get("parent_id"),
        "type_key": row["type_key"],
        "title": row.get("title") or "",
        "description": row.get("description") or "",
        "position": int(row.get("position") or 0),
        "fields": row.get("fields") or {},
        "retained_fields": row.get("retained_fields") or {},
        "link": row.get("link"),
    }


def _ordered(rows: list[dict]) -> list[dict]:
    ids = {row["_id"] for row in rows}
    children: dict = {}
    for row in rows:
        parent = row.get("parent_id")
        children.setdefault(parent if parent in ids else None, []).append(row)
    for group in children.values():
        group.sort(key=lambda row: (int(row.get("position") or 0), row["_id"]))
    out: list[dict] = []
    stack = list(reversed(children.get(None, [])))
    while stack:
        row = stack.pop()
        out.append(row)
        stack.extend(reversed(children.get(row["_id"], [])))
    return out


async def _state(database, syllabus: dict) -> dict:
    rows = await database.syllabus_items.find({"course_id": syllabus["course_id"]}).to_list(length=_LIMIT)
    return {
        "course_id": syllabus["course_id"],
        "migrated": bool(syllabus.get("migrated")),
        "revision": int(syllabus.get("revision") or 0),
        "types": syllabus.get("draft_types") or [],
        "items": [_public_item(row) for row in _ordered(rows)],
        "published": syllabus.get("published"),
    }


def _new_item(
    institute_id: str,
    course_id: str,
    parent_id: str | None,
    type_key: str,
    title: str,
    position: int,
    link: dict | None = None,
    description: str = "",
    fields: dict | None = None,
) -> dict:
    row = {
        "_id": _new_id(),
        "institute_id": institute_id,
        "course_id": course_id,
        "parent_id": parent_id,
        "type_key": type_key,
        "title": title,
        "name_key": name_key(title),
        "description": description,
        "position": position,
        "fields": fields or {},
        "retained_fields": {},
    }
    if link:
        row["link"] = link
    return row


async def _next_position(database, course_id: str, parent_id: str | None) -> int:
    last = await database.syllabus_items.find_one(
        {"course_id": course_id, "parent_id": parent_id}, sort=[("position", -1)]
    )
    return 0 if last is None else int(last.get("position") or 0) + 1


def _seed_types(kinds: list[dict], used: set[str]) -> list[dict]:
    rows = [{"key": "subject", "label": "Subject", "archived": False}]
    for kind in kinds:
        if not kind["archived"] or kind["key"] in used:
            rows.append({"key": kind["key"], "label": kind["label"], "archived": kind["archived"]})
    known = {row["key"] for row in rows}
    for key in sorted(used - known):
        rows.append({"key": key, "label": key.replace("-", " ").title(), "archived": False})
    nested = [row["key"] for row in rows if row["key"] != "subject"]
    for row in rows:
        row.update(roots=row["key"] == "subject", children=list(nested), fields=[])
    return rows


async def _build_from_curriculum(database, institute_id: str, course_id: str) -> tuple[list[dict], list[dict]]:
    subjects = await database.subjects.find({"institute_id": institute_id, "course_id": course_id}).to_list(length=500)
    subjects.sort(key=lambda row: (row.get("name_key") or "", row["_id"]))
    ids = [row["_id"] for row in subjects]
    papers = await database.papers.find({"subject_id": {"$in": ids}}).to_list(length=2000) if ids else []
    papers.sort(key=lambda row: (int(row.get("number") or 0), row["_id"]))
    institute = await database.institutes.find_one({"_id": institute_id})
    items: list[dict] = []
    used: set[str] = set()
    for index, subject in enumerate(subjects):
        root = _new_item(
            institute_id, course_id, None, "subject", subject.get("name") or "Subject", index,
            link={"kind": "subject", "id": subject["_id"], "subject_id": subject["_id"]},
        )
        items.append(root)
        position = 0
        for paper in (row for row in papers if row.get("subject_id") == subject["_id"]):
            key = paper.get("kind") or "paper"
            used.add(key)
            title = paper.get("name") or f"Paper {paper.get('number') or ''}".strip()
            items.append(_new_item(
                institute_id, course_id, root["_id"], key, title, position,
                link={"kind": "paper", "id": paper["_id"], "subject_id": subject["_id"]},
            ))
            position += 1
        for unit in subject.get("units") or []:
            if not unit.get("id"):
                continue
            key = unit.get("kind") or "chapter"
            used.add(key)
            items.append(_new_item(
                institute_id, course_id, root["_id"], key, unit.get("name") or "Untitled", position,
                link={"kind": "unit", "id": unit["id"], "subject_id": subject["_id"]},
            ))
            position += 1
    kinds = public_kinds((institute or {}).get("curriculum_kinds"))
    return items, _seed_types(kinds, used)


async def ensure_course_syllabus(database, institute_id: str, course_id: str) -> dict:
    """Return the course syllabus, copying curriculum into a draft the first time only."""
    await _course(database, institute_id, course_id)
    try:
        await database.syllabi.update_one(
            {"course_id": course_id},
            {"$setOnInsert": {
                "_id": _new_id(),
                "institute_id": institute_id,
                "course_id": course_id,
                "draft_types": [],
                "published": None,
                "migrated": False,
                "revision": 0,
            }},
            upsert=True,
        )
    except DuplicateKeyError:
        pass
    for _ in range(100):
        current = await database.syllabi.find_one({"course_id": course_id})
        if current.get("migrated"):
            return current
        now = _now()
        token = _new_id()
        claimed = await database.syllabi.find_one_and_update(
            {
                "course_id": course_id,
                "migrated": {"$ne": True},
                "$or": [{"lease_until": None}, {"lease_until": {"$lt": now}}],
            },
            {"$set": {"lease": token, "lease_until": now + timedelta(seconds=_LEASE_SECONDS)}},
            return_document=ReturnDocument.AFTER,
        )
        if claimed is None:
            await asyncio.sleep(0.1)
            continue
        items, types = await _build_from_curriculum(database, institute_id, course_id)
        await database.syllabus_items.delete_many({"course_id": course_id})
        if items:
            await database.syllabus_items.insert_many(items)
        done = await database.syllabi.find_one_and_update(
            {"course_id": course_id, "lease": token, "migrated": {"$ne": True}},
            {
                "$set": {"migrated": True, "draft_types": types, "migrated_at": _now()},
                "$unset": {"lease": "", "lease_until": ""},
            },
            return_document=ReturnDocument.AFTER,
        )
        if done is not None:
            return done
    raise AppError(409, "syllabus.busy", "The syllabus is being prepared. Try again in a moment.")


async def _swap(database, syllabus: dict, changes: dict) -> int:
    """Compare-and-set on revision so two editors cannot overwrite each other's structure change."""
    revision = int(syllabus.get("revision") or 0)
    done = await database.syllabi.update_one(
        {"course_id": syllabus["course_id"], "revision": revision},
        {"$set": changes, "$inc": {"revision": 1}},
    )
    if done.matched_count == 0:
        raise AppError(409, "syllabus.stale", "This syllabus changed. Reload it and try again.")
    return revision + 1


async def _bump(database, course_id: str) -> int:
    doc = await database.syllabi.find_one_and_update(
        {"course_id": course_id}, {"$inc": {"revision": 1}}, return_document=ReturnDocument.AFTER
    )
    return int(doc["revision"])


async def _audit(request: Request, user: dict, action: str, course_id: str, after: dict) -> None:
    await write_audit(
        request, user, action, None, after, {"institute_id": user["institute_id"], "course_id": course_id}
    )


async def _item_row(database, institute_id: str, item_id: str) -> dict:
    item = await database.syllabus_items.find_one({"_id": item_id, "institute_id": institute_id})
    if item is None:
        raise AppError(404, "not_found", "That record was not found.")
    return item


async def _subject_in_course(database, institute_id: str, course_id: str, subject_id: str) -> dict:
    subject = await database.subjects.find_one(
        {"_id": subject_id, "institute_id": institute_id, "course_id": course_id}
    )
    if subject is None:
        raise AppError(422, "syllabus.subject", "Choose a subject in this course.", field="subject_id")
    return subject


async def _subject_item(database, syllabus: dict, subject: dict, types: list[dict]) -> tuple[dict, bool]:
    """The syllabus row for a subject, created at the top level when it is missing."""
    found = await database.syllabus_items.find_one(
        {"course_id": syllabus["course_id"], "link.kind": "subject", "link.id": subject["_id"]}
    )
    if found is not None:
        return found, False
    _ensure_type(types, "subject", "Subject", root=True)["roots"] = True
    row = _new_item(
        syllabus["institute_id"], syllabus["course_id"], None, "subject", subject.get("name") or "Subject",
        await _next_position(database, syllabus["course_id"], None),
        link={"kind": "subject", "id": subject["_id"], "subject_id": subject["_id"]},
    )
    await database.syllabus_items.insert_one(row)
    return row, True


def _ancestor_subject_id(item: dict, by_id: dict[str, dict]) -> str | None:
    """Subject id from this item's own link or the nearest linked ancestor."""
    cursor: dict | None = item
    seen: set[str] = set()
    while cursor:
        item_id = cursor.get("_id") or cursor.get("id")
        if item_id in seen:
            break
        if item_id:
            seen.add(item_id)
        link = cursor.get("link") or {}
        if link.get("kind") == "subject" and link.get("id"):
            return link["id"]
        if link.get("subject_id"):
            return link["subject_id"]
        parent_id = cursor.get("parent_id")
        cursor = by_id.get(parent_id) if parent_id else None
    return None


async def _make_link(request: Request, user: dict, subject: dict, kind: dict, title: str, syllabus: dict) -> dict:
    database = db(request)
    institute_id = user["institute_id"]
    _reject_archived(subject, "This subject is archived. New curriculum items stay out until it is restored.")
    if kind["storage"] == "paper":
        existing = await database.papers.find({"subject_id": subject["_id"]}).to_list(length=500)
        numbers = [int(row["number"]) for row in existing if isinstance(row.get("number"), int)]
        paper = {
            "_id": _new_id(),
            "institute_id": institute_id,
            "subject_id": subject["_id"],
            "number": max(numbers, default=0) + 1,
            "name": title,
            "name_key": name_key(title),
            "kind": "paper",
        }
        try:
            await database.papers.insert_one(paper)
        except DuplicateKeyError:
            raise AppError(409, "catalog.exists", "That paper number is already used. Try again.") from None
        link = {"kind": "paper", "id": paper["_id"], "subject_id": subject["_id"]}
    else:
        unit = next((
            row for row in subject.get("units") or []
            if row.get("kind") == kind["key"] and row.get("name_key") == name_key(title)
        ), None)
        if unit is not None:
            taken = await database.syllabus_items.find_one(
                {"course_id": syllabus["course_id"], "link.kind": "unit", "link.id": unit["id"]}
            )
            if taken is not None:
                raise AppError(409, "syllabus.exists", "That item is already in this syllabus.")
        else:
            unit = {"id": _new_id(), "name": title, "name_key": name_key(title), "kind": kind["key"]}
            await database.subjects.update_one({"_id": subject["_id"]}, {"$push": {"units": unit}})
        link = {"kind": "unit", "id": unit["id"], "subject_id": subject["_id"]}
    await write_audit(
        request, user, "catalog.correct", None,
        {"kind": link["kind"], "id": link["id"], "name": title, "type_key": kind["key"]},
        {"institute_id": institute_id, "course_id": subject.get("course_id"), "subject_id": subject["_id"]},
    )
    return link


async def _link_item_to_curriculum(
    request: Request, user: dict, syllabus: dict, item: dict, rows: list[dict], kinds: list[dict]
) -> dict | None:
    """Attach a curriculum link when the item sits under a linked subject and has a known kind."""
    if item.get("link") or item.get("type_key") == "subject":
        return item.get("link")
    by_id = {row["_id"]: row for row in rows}
    subject_id = _ancestor_subject_id(item, by_id)
    if not subject_id:
        return None
    kind = active_kind(kinds, item.get("type_key") or "")
    if kind is None:
        return None
    subject = await _subject_in_course(db(request), user["institute_id"], syllabus["course_id"], subject_id)
    try:
        link = await _make_link(request, user, subject, kind, item.get("title") or "Untitled", syllabus)
    except AppError as reason:
        if reason.code == "syllabus.exists":
            return None
        raise
    await db(request).syllabus_items.update_one({"_id": item["_id"]}, {"$set": {"link": link}})
    item["link"] = link
    return link


async def _link_unlinked_draft(
    request: Request, user: dict, syllabus: dict, rows: list[dict]
) -> int:
    """Link outline-only chapters/units/papers that already sit under a linked subject."""
    institute = await db(request).institutes.find_one({"_id": user["institute_id"]})
    kinds = public_kinds((institute or {}).get("curriculum_kinds"))
    linked = 0
    for row in rows:
        if row.get("link") or row.get("type_key") == "subject":
            continue
        if await _link_item_to_curriculum(request, user, syllabus, row, rows, kinds):
            linked += 1
    return linked


@router.get("/courses/{course_id}/syllabus")
async def get_syllabus(request: Request, course_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    await _readable_course(database, user, course_id)
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    return await _state(database, syllabus)


@router.get("/courses/{course_id}/syllabus/published")
async def get_published_syllabus(request: Request, course_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    await _readable_course(database, user, course_id)
    syllabus = await database.syllabi.find_one({"course_id": course_id})
    published = (syllabus or {}).get("published")
    if not published:
        return {"course_id": course_id, "published": False, "published_at": None, "types": [], "items": []}
    return {
        "course_id": course_id,
        "published": True,
        "published_at": published["at"],
        "draft_revision": published.get("draft_revision"),
        "types": published["types"],
        "items": published["items"],
    }


@router.post("/courses/{course_id}/syllabus/insert-level")
async def insert_syllabus_level(request: Request, course_id: str, body: InsertLevelBody) -> dict:
    """Create a new parent between an item and its current parent, then move the item under it."""
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    title = _title(body.title)
    type_key = (body.type_key or "").strip()
    if not type_key or type_key == "subject":
        raise AppError(422, "syllabus.type", "Choose a non-subject type for the new level.", field="type_key")
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    item = await database.syllabus_items.find_one({"_id": body.item_id, "course_id": course_id})
    if item is None:
        raise AppError(422, "syllabus.item", "Choose an item in this course.", field="item_id")
    if (item.get("link") or {}).get("kind") == "subject" or item.get("type_key") == "subject":
        raise AppError(422, "syllabus.place", "Subjects stay at the top level.", field="item_id")

    types = [dict(row, children=list(row.get("children") or [])) for row in syllabus["draft_types"]]
    institute = await database.institutes.find_one({"_id": user["institute_id"]})
    kinds = public_kinds((institute or {}).get("curriculum_kinds"))
    kind = active_kind(kinds, type_key)
    label = kind["label"] if kind else type_key.replace("-", " ").title()
    holder = _ensure_type(types, type_key, label)
    holder["roots"] = False
    parent_id = item.get("parent_id")
    parent = None
    if parent_id:
        parent = await database.syllabus_items.find_one({"_id": parent_id, "course_id": course_id})
        if parent is None:
            raise AppError(422, "syllabus.parent", "That parent no longer exists.", field="item_id")
        _allow_child(types, parent["type_key"], type_key)
    elif not holder.get("roots"):
        # Flat insert above a misplaced root is rare; require an existing parent.
        raise AppError(422, "syllabus.place", "Insert a level under a subject or other parent.", field="item_id")
    _allow_child(types, type_key, item["type_key"])
    _check_place(types, type_key, parent)

    old_position = int(item.get("position") or 0)
    siblings = await database.syllabus_items.find(
        {"course_id": course_id, "parent_id": parent_id, "_id": {"$ne": item["_id"]}}
    ).to_list(length=_LIMIT)
    siblings.sort(key=lambda row: (int(row.get("position") or 0), row["_id"]))
    index = min(old_position, len(siblings))
    wrapper = _new_item(
        user["institute_id"], course_id, parent_id, type_key, title, index,
    )
    order = siblings[:index] + [wrapper] + siblings[index:]
    await database.syllabus_items.insert_one(wrapper)
    ops = [
        UpdateOne({"_id": row["_id"]}, {"$set": {"position": number}})
        for number, row in enumerate(order)
        if row["_id"] != wrapper["_id"] and int(row.get("position") or 0) != number
    ]
    ops.append(UpdateOne({"_id": item["_id"]}, {"$set": {"parent_id": wrapper["_id"], "position": 0}}))
    if ops:
        await database.syllabus_items.bulk_write(ops)
    await database.syllabi.update_one({"course_id": course_id}, {"$set": {"draft_types": types}})
    revision = await _bump(database, course_id)
    await _audit(request, user, "syllabus.insert_level", course_id, {
        "id": wrapper["_id"], "item_id": item["_id"], "title": title, "type_key": type_key,
    })
    return {"id": wrapper["_id"], "item_id": item["_id"], "revision": revision}


@router.post("/courses/{course_id}/syllabus/items")
async def add_syllabus_item(request: Request, course_id: str, body: ItemBody) -> dict:
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    title = _title(body.title)
    description = _description(body.description)
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    types = syllabus["draft_types"]
    type_def = _active_type(types, body.type_key)
    fields = _apply_fields(type_def, {}, body.fields or {})
    subject = None
    parent = None
    types_changed = False
    if body.parent_id:
        parent = await database.syllabus_items.find_one({"_id": body.parent_id, "course_id": course_id})
        if parent is None:
            raise AppError(422, "syllabus.parent", "Choose a parent in this course.", field="parent_id")
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    by_id = {row["_id"]: row for row in rows}
    if parent is not None:
        by_id[parent["_id"]] = parent
    inferred_subject_id = _ancestor_subject_id(parent, by_id) if parent else None
    subject_id = body.subject_id or (inferred_subject_id if body.ensure_link else None)
    if body.ensure_link and not subject_id:
        raise AppError(422, "syllabus.subject", "Choose a subject to link this item to.", field="subject_id")
    if subject_id:
        subject = await _subject_in_course(database, user["institute_id"], course_id, subject_id)
    if parent is None and subject is not None and body.type_key != "subject":
        parent, types_changed = await _subject_item(database, syllabus, subject, types)
    _check_place(types, body.type_key, parent)
    link = None
    if body.ensure_link:
        institute = await database.institutes.find_one({"_id": user["institute_id"]})
        kinds = public_kinds((institute or {}).get("curriculum_kinds"))
        kind = active_kind(kinds, body.type_key)
        if kind is None:
            raise AppError(422, "syllabus.type", "Choose a curriculum type for this item.", field="type_key")
        link = await _make_link(request, user, subject, kind, title, syllabus)
    parent_id = parent["_id"] if parent else None
    row = _new_item(
        user["institute_id"], course_id, parent_id, body.type_key, title,
        await _next_position(database, course_id, parent_id), link, description, fields,
    )
    await database.syllabus_items.insert_one(row)
    if types_changed:
        await database.syllabi.update_one({"course_id": course_id}, {"$set": {"draft_types": types}})
    revision = await _bump(database, course_id)
    await _audit(request, user, "syllabus.item_add", course_id, {
        "id": row["_id"], "title": title, "type_key": body.type_key, "link": link,
    })
    return {"id": row["_id"], "link": link, "revision": revision}


@router.patch("/syllabus/items/{item_id}")
async def patch_syllabus_item(request: Request, item_id: str, body: ItemPatch) -> dict:
    user = await current_user(request)
    database = db(request)
    item = await _item_row(database, user["institute_id"], item_id)
    course_id = item["course_id"]
    await _editable_course(database, user, course_id)
    syllabus = await database.syllabi.find_one({"course_id": course_id})
    types = syllabus["draft_types"]
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    by_id = {row["_id"]: row for row in rows}
    sent = body.model_fields_set
    sets: dict = {}
    if "title" in sent:
        sets["title"] = _title(body.title)
        sets["name_key"] = name_key(sets["title"])
        sets["previous_title"] = item.get("title") or ""
    if "description" in sent:
        sets["description"] = _description(body.description)

    parent_id = item.get("parent_id")
    moved = "parent_id" in sent and (body.parent_id or None) != parent_id
    if moved:
        parent_id = body.parent_id or None
        if parent_id is not None and parent_id not in by_id:
            raise AppError(422, "syllabus.parent", "Choose a parent in this course.", field="parent_id")
        cursor = parent_id
        while cursor:
            if cursor == item_id:
                raise AppError(422, "syllabus.cycle", "An item cannot sit under itself.", field="parent_id")
            cursor = by_id.get(cursor, {}).get("parent_id")
    type_key = item["type_key"]
    retyped = "type_key" in sent and body.type_key != type_key
    if retyped:
        type_key = body.type_key or ""
        _active_type(types, type_key)
        if (item.get("link") or {}).get("kind") == "subject" or type_key == "subject":
            if ((item.get("link") or {}).get("kind") == "subject") != (type_key == "subject"):
                raise AppError(422, "syllabus.type", "Subjects keep the subject type.", field="type_key")
    if moved or retyped:
        _check_place(types, type_key, by_id.get(parent_id))
    if retyped:
        holder = _type(types, type_key)
        if any(row.get("parent_id") == item_id and row["type_key"] not in holder["children"] for row in rows):
            raise AppError(422, "syllabus.place", "Items under this one cannot sit under that type.", field="type_key")
        sets["type_key"] = type_key
    if moved:
        sets["parent_id"] = parent_id

    if retyped or "fields" in sent:
        type_def = _type(types, type_key)
        fields = dict(item.get("fields") or {})
        retained = dict(item.get("retained_fields") or {})
        if retyped:
            fields, retained, dropped = _fit_fields(type_def, fields, retained)
            if dropped and not body.confirm_retire:
                raise AppError(
                    409, "syllabus.fields_retire",
                    "Some values do not exist on that type. Confirm to keep them aside.", fields=dropped,
                )
        if "fields" in sent:
            fields = _apply_fields(type_def, fields, body.fields or {})
        sets["fields"] = fields
        sets["retained_fields"] = retained

    ops = []
    if moved or body.position is not None:
        siblings = sorted(
            (row for row in rows if row.get("parent_id") == parent_id and row["_id"] != item_id),
            key=lambda row: (int(row.get("position") or 0), row["_id"]),
        )
        index = len(siblings) if body.position is None else min(body.position, len(siblings))
        order = siblings[:index] + [item] + siblings[index:]
        ops = [
            UpdateOne({"_id": row["_id"]}, {"$set": {"position": number}})
            for number, row in enumerate(order)
            if row["_id"] != item_id and int(row.get("position") or 0) != number
        ]
        sets["position"] = index
    if not sets:
        return {"id": item_id, "revision": int(syllabus.get("revision") or 0)}
    link = item.get("link") or {}
    if "title" in sets and link.get("kind") == "subject":
        try:
            await database.subjects.update_one(
                {"_id": link["id"], "institute_id": user["institute_id"], "course_id": course_id},
                {"$set": {"name": sets["title"], "name_key": sets["name_key"]}},
            )
        except DuplicateKeyError:
            raise AppError(409, "catalog.exists", "That subject name is already used on this course.") from None
    if ops:
        await database.syllabus_items.bulk_write(ops)
    await database.syllabus_items.update_one({"_id": item_id}, {"$set": sets})
    revision = await _bump(database, course_id)
    await _audit(request, user, "syllabus.item_edit", course_id, {"id": item_id, **sets})
    return {"id": item_id, "revision": revision}


async def _subject_in_use(database, institute_id: str, subject_id: str) -> bool:
    """Whether exams, grants, or teaching assignments still point at the subject."""
    checks = (
        (database.exams, {"institute_id": institute_id, "subject_id": subject_id}),
        (database.grants, {"institute_id": institute_id, "scope.subject_id": subject_id}),
        (database.teachers, {"institute_id": institute_id, "assignments.subject_id": subject_id}),
    )
    for collection, query in checks:
        if await collection.find_one(query, {"_id": 1}) is not None:
            return True
    return False


@router.delete("/syllabus/items/{item_id}")
async def delete_syllabus_item(request: Request, item_id: str, cascade: bool = False) -> dict:
    user = await current_user(request)
    database = db(request)
    item = await _item_row(database, user["institute_id"], item_id)
    course_id = item["course_id"]
    await _editable_course(database, user, course_id)
    rows = await database.syllabus_items.find({"course_id": course_id}, {"parent_id": 1}).to_list(length=_LIMIT)
    kids: dict = {}
    for row in rows:
        kids.setdefault(row.get("parent_id"), []).append(row["_id"])
    doomed = [item_id]
    for current in doomed:
        doomed.extend(kids.get(current, []))
    if len(doomed) > 1 and not cascade:
        raise AppError(409, "syllabus.has_children", "Remove or move the items inside this one first.")
    linked = await database.syllabus_items.find(
        {"_id": {"$in": doomed}, "link.kind": "subject"}, {"link": 1}
    ).to_list(length=len(doomed))
    for subject_id in {row["link"]["id"] for row in linked}:
        if await _subject_in_use(database, user["institute_id"], subject_id):
            raise AppError(
                409, "syllabus.subject_in_use",
                "That subject has exams, grants, or teaching assignments. Remove those first.",
            )
    await database.syllabus_items.delete_many({"_id": {"$in": doomed}, "course_id": course_id})
    revision = await _bump(database, course_id)
    await _audit(request, user, "syllabus.item_delete", course_id, {"id": item_id, "removed": len(doomed)})
    return {"id": item_id, "removed": len(doomed), "revision": revision}


async def _publish(database, syllabus: dict, user_id: str | None, rows: list[dict] | None = None) -> dict:
    """Copy the draft into the published snapshot. Every subject root must be linked first."""
    course_id = syllabus["course_id"]
    rows = rows if rows is not None else await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    if any(row["type_key"] == "subject" and (row.get("link") or {}).get("kind") != "subject" for row in rows):
        raise AppError(
            422, "syllabus.subject_unlinked",
            "Every subject in the syllabus must be linked to a course subject before publishing.",
        )
    snapshot = {
        "at": _now(),
        "by": user_id,
        "draft_revision": int(syllabus.get("revision") or 0),
        "types": syllabus["draft_types"],
        "items": [_public_item(row) for row in _ordered(rows)],
    }
    done = await database.syllabi.update_one(
        {"course_id": course_id, "revision": snapshot["draft_revision"]}, {"$set": {"published": snapshot}}
    )
    if done.matched_count == 0:
        raise AppError(409, "syllabus.stale", "This syllabus changed. Reload it and try again.")
    return snapshot


@router.post("/courses/{course_id}/syllabus/publish")
async def publish_syllabus(request: Request, course_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    linked = await _link_unlinked_draft(request, user, syllabus, rows)
    snapshot = await _publish(database, syllabus, user["_id"], rows)
    await _audit(request, user, "syllabus.publish", course_id, {
        "draft_revision": snapshot["draft_revision"],
        "items": len(snapshot["items"]),
        "linked": linked,
    })
    return {
        "published_at": snapshot["at"],
        "draft_revision": snapshot["draft_revision"],
        "items": len(snapshot["items"]),
        "linked": linked,
    }


@router.post("/syllabus/items/{item_id}/link")
async def link_syllabus_item(request: Request, item_id: str) -> dict:
    """Attach an unlinked outline item to the course curriculum under its subject."""
    user = await current_user(request)
    database = db(request)
    item = await _item_row(database, user["institute_id"], item_id)
    course_id = item["course_id"]
    await _editable_course(database, user, course_id)
    if item.get("link"):
        return {"id": item_id, "link": item["link"], "revision": int((await database.syllabi.find_one({"course_id": course_id}) or {}).get("revision") or 0)}
    if item.get("type_key") == "subject":
        raise AppError(422, "syllabus.subject", "Subjects must be linked to a course subject when they are created.")
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    institute = await database.institutes.find_one({"_id": user["institute_id"]})
    kinds = public_kinds((institute or {}).get("curriculum_kinds"))
    link = await _link_item_to_curriculum(request, user, syllabus, item, rows, kinds)
    if link is None:
        raise AppError(
            422, "syllabus.unlinked",
            "Place this item under a linked subject, or use a curriculum type, before linking it.",
        )
    revision = await _bump(database, course_id)
    await _audit(request, user, "syllabus.item_link", course_id, {"id": item_id, "link": link})
    return {"id": item_id, "link": link, "revision": revision}


async def _import_missing(database, institute_id: str, course_id: str, syllabus: dict) -> tuple[int, int]:
    """Add a draft item for every subject, paper, and unit the syllabus does not link yet."""
    types = [dict(item, children=list(item["children"])) for item in syllabus["draft_types"]]
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    linked = {(row["link"]["kind"], row["link"]["id"]): row for row in rows if row.get("link")}
    next_position: dict = {}
    for row in rows:
        key = row.get("parent_id")
        next_position[key] = max(next_position.get(key, 0), int(row.get("position") or 0) + 1)
    institute = await database.institutes.find_one({"_id": institute_id})
    labels = {item["key"]: item["label"] for item in public_kinds((institute or {}).get("curriculum_kinds"))}
    subjects = await database.subjects.find({"institute_id": institute_id, "course_id": course_id}).to_list(length=500)
    subjects.sort(key=lambda row: (row.get("name_key") or "", row["_id"]))
    ids = [row["_id"] for row in subjects]
    papers = await database.papers.find({"subject_id": {"$in": ids}}).to_list(length=2000) if ids else []
    papers.sort(key=lambda row: (int(row.get("number") or 0), row["_id"]))

    added: list[dict] = []

    def place(parent_id, type_key, title, link) -> dict:
        position = next_position.get(parent_id, 0)
        next_position[parent_id] = position + 1
        row = _new_item(institute_id, course_id, parent_id, type_key, title, position, link)
        added.append(row)
        return row

    parents: dict = {}
    for subject in subjects:
        found = linked.get(("subject", subject["_id"]))
        if found is None:
            _ensure_type(types, "subject", "Subject", root=True)["roots"] = True
            found = place(None, "subject", subject.get("name") or "Subject", {
                "kind": "subject", "id": subject["_id"], "subject_id": subject["_id"],
            })
        parents[subject["_id"]] = found
    for subject in subjects:
        parent = parents[subject["_id"]]
        entries = [
            ("paper", paper["_id"], paper.get("kind") or "paper",
             paper.get("name") or f"Paper {paper.get('number') or ''}".strip())
            for paper in papers if paper.get("subject_id") == subject["_id"]
        ] + [
            ("unit", unit["id"], unit.get("kind") or "chapter", unit.get("name") or "Untitled")
            for unit in subject.get("units") or [] if unit.get("id")
        ]
        for kind, link_id, type_key, title in entries:
            if (kind, link_id) in linked:
                continue
            _ensure_type(types, type_key, labels.get(type_key) or type_key.replace("-", " ").title())
            _allow_child(types, parent["type_key"], type_key)
            place(parent["_id"], type_key, title, {"kind": kind, "id": link_id, "subject_id": subject["_id"]})
    if not added:
        return 0, int(syllabus.get("revision") or 0)
    revision = await _swap(database, syllabus, {"draft_types": types})
    await database.syllabus_items.insert_many(added)
    return len(added), revision


@router.post("/courses/{course_id}/syllabus/import-missing")
async def import_missing(request: Request, course_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    added, revision = await _import_missing(database, user["institute_id"], course_id, syllabus)
    if added:
        await _audit(request, user, "syllabus.import_missing", course_id, {"added": added})
    return {"added": added, "revision": revision}


async def backfill_course_exams(database, institute_id: str, course_id: str, actor_id: str | None = None) -> dict:
    """Link every exam on the course to syllabus items, then publish the draft.

    Curriculum the syllabus does not link yet is imported first. Exams that already name syllabus
    items are left alone; others get the items matching their old scope. Scope itself is not changed.
    """
    syllabus = await ensure_course_syllabus(database, institute_id, course_id)
    added, _revision = await _import_missing(database, institute_id, course_id, syllabus)
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    roots = {row["link"]["id"]: row["_id"] for row in rows if (row.get("link") or {}).get("kind") == "subject"}
    by_link = {row["link"]["id"]: row["_id"] for row in rows if row.get("link") and row["link"]["kind"] != "subject"}
    exams = await database.exams.find({"institute_id": institute_id, "course_id": course_id}).to_list(length=_LIMIT)
    updated = skipped = unchanged = 0
    for exam in exams:
        if exam.get("syllabus_item_ids"):
            unchanged += 1
            continue
        scope = exam.get("scope") or {}
        picks = [by_link.get(item) for item in scope.get("item_ids") or []]
        if scope.get("kind") == "subject" or not scope.get("item_ids"):
            picks = [roots.get(exam.get("subject_id"))]
        if not picks or any(item is None for item in picks):
            skipped += 1
            continue
        await database.exams.update_one(
            {"_id": exam["_id"]}, {"$set": {"syllabus_item_ids": list(dict.fromkeys(picks))}}
        )
        updated += 1
    syllabus = await database.syllabi.find_one({"course_id": course_id})
    snapshot = await _publish(database, syllabus, actor_id)
    return {
        "added": added,
        "exams": len(exams),
        "updated": updated,
        "unchanged": unchanged,
        "skipped": skipped,
        "published": len(snapshot["items"]),
        "revision": snapshot["draft_revision"],
    }


@router.post("/courses/{course_id}/syllabus/backfill-exams")
async def backfill_exams(request: Request, course_id: str) -> dict:
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    result = await backfill_course_exams(database, user["institute_id"], course_id, user["_id"])
    await _audit(request, user, "syllabus.backfill_exams", course_id, result)
    return result


@router.get("/syllabus-templates")
async def list_templates(request: Request) -> dict:
    user = await current_user(request)
    if not any(
        action in grant["actions"]
        for grant in user["grants"]
        for action in ("student.lookup", "catalog.correct", "catalog.manage")
    ):
        raise AppError(403, "auth.forbidden", "You do not have permission for that action.")
    rows = await db(request).syllabus_templates.find({}).sort("name_key", 1).to_list(length=100)
    return {"items": [
        {"id": row["_id"], "name": row["name"], "description": row.get("description") or "", "types": row["types"]}
        for row in rows
    ]}


@router.post("/courses/{course_id}/syllabus/types")
async def add_syllabus_type(request: Request, course_id: str, body: TypeAddBody) -> dict:
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    label = _title(body.label)
    key = (body.key or "").strip() or _type_key_from_label(label)
    if key == "subject":
        raise AppError(422, "syllabus.type", "Subject is already defined for every course.", field="key")
    if not key or len(key) > 64:
        raise AppError(422, "syllabus.type", "Use a short type key.", field="key")
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    types = _copy_types(syllabus["draft_types"])
    if _type(types, key) is not None:
        raise AppError(409, "syllabus.type_exists", "That level already exists on this syllabus.", field="key")
    types.append({
        "key": key, "label": label, "roots": False, "children": [], "fields": [], "archived": False,
    })
    nested = [row["key"] for row in types if row["key"] != "subject"]
    if body.children is None:
        _set_children(types, key, [item for item in nested if item != key])
    else:
        _set_children(types, key, body.children)
    if body.nest_under is None:
        _set_nest_under(types, key, [row["key"] for row in types if row["key"] != key])
    else:
        _set_nest_under(types, key, body.nest_under)
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    clash = _placement_clash(types, rows)
    if clash:
        raise AppError(
            409, "syllabus.types_incompatible",
            "Those nesting rules would leave existing items without a valid place.", types=sorted(clash),
        )
    revision = await _swap(database, syllabus, {"draft_types": types})
    await _audit(request, user, "syllabus.type_add", course_id, {"key": key, "label": label})
    return {"key": key, "label": label, "revision": revision, "types": types}


@router.patch("/courses/{course_id}/syllabus/types/{type_key}")
async def patch_syllabus_type(request: Request, course_id: str, type_key: str, body: TypePatchBody) -> dict:
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    types = _copy_types(syllabus["draft_types"])
    found = _type(types, type_key)
    if found is None or found.get("archived"):
        raise AppError(404, "not_found", "That record was not found.")
    sent = body.model_fields_set
    if "label" in sent:
        found["label"] = _title(body.label)
    if "children" in sent:
        if body.children is None:
            raise AppError(422, "syllabus.type", "Choose which levels can sit inside this one.", field="children")
        _set_children(types, type_key, body.children)
    if "nest_under" in sent:
        if body.nest_under is None:
            raise AppError(422, "syllabus.type", "Choose which levels this one can sit under.", field="nest_under")
        if type_key == "subject":
            raise AppError(422, "syllabus.type", "Subjects stay at the top level.", field="nest_under")
        _set_nest_under(types, type_key, body.nest_under)
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    clash = _placement_clash(types, rows)
    if clash:
        raise AppError(
            409, "syllabus.types_incompatible",
            "Those nesting rules would leave existing items without a valid place.", types=sorted(clash),
        )
    revision = await _swap(database, syllabus, {"draft_types": types})
    await _audit(
        request, user, "syllabus.type_edit", course_id,
        {"key": type_key, **body.model_dump(exclude_unset=True)},
    )
    return {"key": type_key, "revision": revision, "types": types}


@router.delete("/courses/{course_id}/syllabus/types/{type_key}")
async def delete_syllabus_type(request: Request, course_id: str, type_key: str) -> dict:
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    if type_key == "subject":
        raise AppError(422, "syllabus.type", "Subjects cannot be removed from a course syllabus.", field="type_key")
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    types = _copy_types(syllabus["draft_types"])
    found = _type(types, type_key)
    if found is None:
        raise AppError(404, "not_found", "That record was not found.")
    used = await database.syllabus_items.count_documents({"course_id": course_id, "type_key": type_key})
    if used:
        raise AppError(
            409, "syllabus.type_in_use",
            "Remove or retype items that use this level before deleting it.",
            count=used,
        )
    types = [row for row in types if row["key"] != type_key]
    for row in types:
        row["children"] = [key for key in row.get("children") or [] if key != type_key]
    revision = await _swap(database, syllabus, {"draft_types": types})
    await _audit(request, user, "syllabus.type_delete", course_id, {"key": type_key})
    return {"key": type_key, "revision": revision, "types": types}


@router.post("/courses/{course_id}/syllabus/apply-template")
async def apply_template(request: Request, course_id: str, body: TemplateBody) -> dict:
    user = await current_user(request)
    database = db(request)
    await _editable_course(database, user, course_id)
    template = await database.syllabus_templates.find_one({"_id": body.template_id})
    if template is None:
        raise AppError(404, "not_found", "That record was not found.")
    syllabus = await ensure_course_syllabus(database, user["institute_id"], course_id)
    types = _copy_types(template["types"])
    rows = await database.syllabus_items.find({"course_id": course_id}).to_list(length=_LIMIT)
    clash = _placement_clash(types, rows)
    if clash:
        raise AppError(
            409, "syllabus.template_incompatible",
            "This syllabus uses types that template does not have. Nothing was changed.", types=sorted(clash),
        )
    revision = await _swap(database, syllabus, {"draft_types": types})
    ops = []
    for row in rows:
        if not row.get("fields") and not row.get("retained_fields"):
            continue
        kept, parked, _dropped = _fit_fields(
            _type(types, row["type_key"]), row.get("fields") or {}, row.get("retained_fields") or {}
        )
        ops.append(UpdateOne({"_id": row["_id"]}, {"$set": {"fields": kept, "retained_fields": parked}}))
    if ops:
        await database.syllabus_items.bulk_write(ops)
    await _audit(request, user, "syllabus.apply_template", course_id, {"template_id": template["_id"]})
    return {"template_id": template["_id"], "revision": revision}


async def syllabus_titles(database, ids: list[str]) -> dict[str, str]:
    """Names for syllabus item ids: the draft row when it exists, else the published snapshot."""
    wanted = list(dict.fromkeys(ids))
    if not wanted:
        return {}
    rows = await database.syllabus_items.find({"_id": {"$in": wanted}}, {"title": 1}).to_list(length=len(wanted))
    titles = {row["_id"]: row.get("title") or "" for row in rows}
    left = [item for item in wanted if item not in titles]
    if left:
        for syllabus in await database.syllabi.find({"published.items.id": {"$in": left}}).to_list(length=200):
            for row in syllabus["published"]["items"]:
                if row["id"] in left and row["id"] not in titles:
                    titles[row["id"]] = row.get("title") or ""
    return titles


async def resolve_syllabus_scope(
    database, course_id: str, syllabus_item_ids: list[str] | None, subject_id: str | None = None
) -> dict:
    """Turn published syllabus picks into the scope, paper_id, and subject_id the exam spine stores.

    Picks must come from the published snapshot and be linked to the curriculum. A subject root on
    its own means the whole subject. Anything below a subject becomes a "syllabus" scope listing the
    linked curriculum ids, so chapters and units can be mixed.
    """
    ids = list(dict.fromkeys(str(item) for item in syllabus_item_ids or [] if item))
    if not ids:
        raise AppError(
            422, "syllabus.empty", "Choose at least one syllabus item.", field="syllabus_item_ids"
        )
    syllabus = await database.syllabi.find_one({"course_id": course_id})
    published = (syllabus or {}).get("published")
    if not published:
        raise AppError(
            422, "syllabus.unpublished", "Publish the course syllabus before using it.", field="syllabus_item_ids"
        )
    snapshot = {row["id"]: row for row in published.get("items") or []}
    missing = [item for item in ids if item not in snapshot]
    if missing:
        draft = await database.syllabus_items.count_documents({"_id": {"$in": missing}, "course_id": course_id})
        if draft == len(missing):
            raise AppError(
                422, "syllabus.unpublished", "Publish the syllabus to use items added since it was published.",
                field="syllabus_item_ids",
            )
        raise AppError(422, "syllabus.item", "Choose syllabus items from this course.", field="syllabus_item_ids")
    rows = [snapshot[item] for item in ids]
    if any(not row.get("link") for row in rows):
        raise AppError(
            422, "syllabus.unlinked", "Add this item to the course curriculum before using it.",
            field="syllabus_item_ids",
        )
    subjects = {row["link"].get("subject_id") for row in rows}
    if len(subjects) != 1:
        raise AppError(422, "syllabus.subject", "Choose syllabus items from one subject.", field="syllabus_item_ids")
    inferred = next(iter(subjects))
    if subject_id is not None and subject_id != inferred:
        raise AppError(422, "syllabus.subject", "Choose syllabus items from the exam's subject.", field="subject_id")
    subject = await database.subjects.find_one({"_id": inferred, "course_id": course_id})
    if subject is None:
        raise AppError(422, "syllabus.subject", "Choose a subject in this course.", field="subject_id")
    children = [row["link"] for row in rows if row["link"]["kind"] != "subject"]
    if not children:
        return {
            "scope": {"kind": "subject", "item_ids": []}, "paper_id": "",
            "syllabus_item_ids": ids, "subject_id": inferred,
        }
    units = {unit.get("id") for unit in subject.get("units") or []}
    paper_ids = {link["id"] for link in children if link["kind"] == "paper"}
    found = await database.papers.find(
        {"_id": {"$in": list(paper_ids)}, "subject_id": inferred}, {"_id": 1}
    ).to_list(length=len(paper_ids)) if paper_ids else []
    known_papers = {row["_id"] for row in found}
    for link in children:
        if (link["kind"] == "paper" and link["id"] not in known_papers) or (
            link["kind"] != "paper" and link["id"] not in units
        ):
            raise AppError(
                422, "syllabus.stale", "That item no longer exists in the curriculum.", field="syllabus_item_ids"
            )
    link_ids = list(dict.fromkeys(link["id"] for link in children))
    paper_id = children[0]["id"] if len(children) == 1 and children[0]["kind"] == "paper" else ""
    return {
        "scope": {"kind": "syllabus", "item_ids": link_ids}, "paper_id": paper_id,
        "syllabus_item_ids": ids, "subject_id": inferred,
    }


def _tpl(key: str, name: str, description: str, types: list[dict]) -> dict:
    return {
        "_id": key,
        "name": name,
        "name_key": name_key(name),
        "description": description,
        "official": False,
        "types": types,
    }


def _kind(key: str, label: str, children: list[str], roots: bool = False, fields: list[dict] | None = None) -> dict:
    return {"key": key, "label": label, "roots": roots, "children": children, "fields": fields or [], "archived": False}


def _field(field_id: str, label: str, kind: str, options: list[str] | None = None) -> dict:
    row = {"id": field_id, "label": label, "kind": kind}
    if options:
        row["options"] = options
    return row


def _templates() -> list[dict]:
    return [
        _tpl("school", "School", "Subjects broken into units, chapters, and topics.", [
            _kind("subject", "Subject", ["unit", "chapter", "topic"], roots=True),
            _kind("unit", "Unit", ["chapter", "topic"]),
            _kind("chapter", "Chapter", ["topic"], fields=[_field("periods", "Periods", "number")]),
            _kind("topic", "Topic", [], fields=[_field("objective", "Objective", "long_text")]),
        ]),
        _tpl("bootcamp", "Bootcamp", "A track of weeks with lessons and projects.", [
            _kind("track", "Track", ["week"], roots=True),
            _kind("week", "Week", ["lesson", "project"]),
            _kind("lesson", "Lesson", [], fields=[
                _field("format", "Format", "single_select", ["video", "live", "reading", "lab"]),
                _field("recording", "Recording", "url"),
            ]),
            _kind("project", "Project", [], fields=[
                _field("due", "Due date", "date"),
                _field("graded", "Graded", "boolean"),
            ]),
        ]),
        _tpl("language", "Language", "Levels made of units and lessons.", [
            _kind("level", "Level", ["unit"], roots=True),
            _kind("unit", "Unit", ["lesson"]),
            _kind("lesson", "Lesson", [], fields=[
                _field("skills", "Skills", "multiple_select", ["listening", "speaking", "reading", "writing"]),
                _field("vocabulary", "Vocabulary", "long_text"),
            ]),
        ]),
        _tpl("certification", "Certification", "Exam domains with objectives and topics.", [
            _kind("domain", "Domain", ["objective"], roots=True, fields=[_field("weight", "Weight (%)", "number")]),
            _kind("objective", "Objective", ["topic"], fields=[_field("reference", "Reference", "short_text")]),
            _kind("topic", "Topic", [], fields=[_field("resource", "Resource", "url")]),
        ]),
    ]


async def seed_syllabus_templates(database) -> None:
    for template in _templates():
        document = {key: value for key, value in template.items() if key != "_id"}
        await database.syllabus_templates.update_one(
            {"_id": template["_id"]}, {"$setOnInsert": document}, upsert=True
        )
