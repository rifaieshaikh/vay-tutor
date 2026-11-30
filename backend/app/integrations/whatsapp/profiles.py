"""WhatsApp message profiles stored per institute."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from motor.motor_asyncio import AsyncIOMotorDatabase

from app.deps import new_id
from app.errors import AppError
from app.integrations.whatsapp.styles import ensure_style

SCHOLARSHIP_MARKSHEET_KEY = "scholarship.marksheet"
SCHOLARSHIP_MARKSHEET_NOT_QUALIFIED_KEY = "scholarship.marksheet.not_qualified"

DEFAULT_SCHOLARSHIP_TEMPLATE = (
    "Congratulations {{name}}! You are eligible for the Talent Search Scholarship "
    "({{exam_title}}). For more details, contact IAM TIRUR office: {{office_phone}}."
)

DEFAULT_SCHOLARSHIP_NOT_QUALIFIED_TEMPLATE = (
    "Keep going, {{name}}! You haven't qualified for the Talent Search Scholarship "
    "({{exam_title}}) this time. Keep learning, improve your preparation, and try again. "
    "For more details, contact IAM TIRUR office: {{office_phone}}."
)

_SCHOLARSHIP_PARAMS = [
    {"key": "name", "required": True, "system": True},
    {"key": "exam_title", "required": True, "system": True, "default": "EXAM 2026-27"},
    {"key": "office_phone", "required": False, "system": True, "default": "9747 48 6666"},
]

SYSTEM_SEEDS: dict[str, dict[str, Any]] = {
    SCHOLARSHIP_MARKSHEET_KEY: {
        "key": SCHOLARSHIP_MARKSHEET_KEY,
        "system": True,
        "label": "Scholarship marksheet (qualified)",
        "style": "image",
        "template": DEFAULT_SCHOLARSHIP_TEMPLATE,
        "params": list(_SCHOLARSHIP_PARAMS),
        "media": {"source": "engine", "kind": "image"},
    },
    SCHOLARSHIP_MARKSHEET_NOT_QUALIFIED_KEY: {
        "key": SCHOLARSHIP_MARKSHEET_NOT_QUALIFIED_KEY,
        "system": True,
        "label": "Scholarship marksheet (not qualified)",
        "style": "image",
        "template": DEFAULT_SCHOLARSHIP_NOT_QUALIFIED_TEMPLATE,
        "params": list(_SCHOLARSHIP_PARAMS),
        "media": {"source": "engine", "kind": "image"},
    },
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def public_profile(row: dict) -> dict:
    return {
        "id": row["_id"],
        "key": row["key"],
        "system": bool(row.get("system")),
        "label": row.get("label") or row["key"],
        "style": row.get("style") or "text",
        "template": row.get("template") or "",
        "params": list(row.get("params") or []),
        "media": row.get("media") or None,
        "updated_at": row.get("updated_at").isoformat() if row.get("updated_at") else None,
    }


async def ensure_indexes(db: AsyncIOMotorDatabase) -> None:
    await db.whatsapp_profiles.create_index([("institute_id", 1), ("key", 1)], unique=True)


async def ensure_system_profiles(db: AsyncIOMotorDatabase, institute_id: str) -> None:
    for key, seed in SYSTEM_SEEDS.items():
        existing = await db.whatsapp_profiles.find_one({"institute_id": institute_id, "key": key})
        if existing:
            continue
        doc = {
            "_id": new_id(),
            "institute_id": institute_id,
            **seed,
            "created_at": _now(),
            "updated_at": _now(),
        }
        await db.whatsapp_profiles.insert_one(doc)


async def list_profiles(db: AsyncIOMotorDatabase, institute_id: str) -> list[dict]:
    await ensure_system_profiles(db, institute_id)
    rows = await db.whatsapp_profiles.find({"institute_id": institute_id}).sort("key", 1).to_list(length=200)
    return [public_profile(row) for row in rows]


async def get_profile(db: AsyncIOMotorDatabase, institute_id: str, key: str) -> dict:
    await ensure_system_profiles(db, institute_id)
    row = await db.whatsapp_profiles.find_one({"institute_id": institute_id, "key": key})
    if not row:
        raise AppError(404, "whatsapp.profile_missing", "That WhatsApp message profile was not found.")
    return row


def _param_map(items: list[dict]) -> dict[str, dict]:
    return {str(item.get("key") or ""): item for item in items if item.get("key")}


async def update_profile(
    db: AsyncIOMotorDatabase,
    institute_id: str,
    key: str,
    *,
    style: str | None = None,
    template: str | None = None,
    param_defaults: dict[str, str] | None = None,
    label: str | None = None,
) -> dict:
    row = await get_profile(db, institute_id, key)
    updates: dict[str, Any] = {"updated_at": _now()}

    if style is not None:
        updates["style"] = ensure_style(style)

    if template is not None:
        text = template.strip()
        if not text:
            raise AppError(422, "whatsapp.template_required", "Enter a message template.", field="template")
        if len(text) > 4000:
            raise AppError(422, "whatsapp.template_long", "Keep the template under 4000 characters.", field="template")
        updates["template"] = text

    if label is not None and not row.get("system"):
        updates["label"] = label.strip()[:120] or row.get("label") or key

    if param_defaults is not None:
        current = list(row.get("params") or [])
        by_key = _param_map(current)
        for param_key, default in param_defaults.items():
            if param_key not in by_key:
                raise AppError(
                    422,
                    "whatsapp.param_unknown",
                    f"Unknown parameter: {param_key}. System parameter keys cannot be added here.",
                    field=param_key,
                )
            item = dict(by_key[param_key])
            item["default"] = str(default) if default is not None else ""
            by_key[param_key] = item
        # Preserve order; keys stay system-owned (no rename/remove via this API).
        updates["params"] = [by_key[str(item.get("key"))] for item in current if item.get("key") in by_key]

    next_style = updates.get("style", row.get("style") or "text")
    if row.get("system") and (row.get("media") or {}).get("kind") == "image":
        if ensure_style(next_style) not in ("image", "image_then_text", "text_then_image"):
            raise AppError(
                422,
                "whatsapp.style_locked",
                "This system profile must keep an image send style.",
                field="style",
            )

    await db.whatsapp_profiles.update_one({"_id": row["_id"]}, {"$set": updates})
    fresh = await db.whatsapp_profiles.find_one({"_id": row["_id"]})
    assert fresh is not None
    return public_profile(fresh)
