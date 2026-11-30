"""In-process WhatsApp send: resolve profile, render template, call sidecar."""

from __future__ import annotations

import base64
from typing import Any

from motor.motor_asyncio import AsyncIOMotorDatabase

from app.errors import AppError
from app.integrations.whatsapp import client, profiles, templates
from app.integrations.whatsapp.profiles import (
    SCHOLARSHIP_MARKSHEET_KEY,
    SCHOLARSHIP_MARKSHEET_NOT_QUALIFIED_KEY,
)
from app.integrations.whatsapp.styles import build_sidecar_payload, ensure_style


def _sample_marksheet_data_url(*, qualified: bool, name: str) -> str:
    from app.scholarships.marksheet import render_marksheet

    jpeg = render_marksheet(
        name=(name or "Aisha").strip() or "Aisha",
        roll_number="IAM-001",
        school_name="Sample Higher Secondary School",
        stream="science",
        class_label="Plus Two",
        subject_marks=78,
        gk_marks=42,
        total_marks=120,
        qualified=qualified,
    )
    return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")


async def preview(
    db: AsyncIOMotorDatabase,
    institute_id: str,
    key: str,
    params: dict[str, Any] | None = None,
    *,
    template: str | None = None,
    style: str | None = None,
) -> dict:
    row = await profiles.get_profile(db, institute_id, key)
    profile_params = list(row.get("params") or [])
    tmpl = template if template is not None else (row.get("template") or "")
    merged = templates.preview_params(profile_params, params)
    text = templates.render(tmpl, merged)
    resolved_style = ensure_style(style or row.get("style") or "text")

    image_data_url = None
    media = row.get("media") or {}
    if media.get("kind") == "image" and resolved_style in ("image", "image_then_text", "text_then_image"):
        if key in (SCHOLARSHIP_MARKSHEET_KEY, SCHOLARSHIP_MARKSHEET_NOT_QUALIFIED_KEY):
            image_data_url = _sample_marksheet_data_url(
                qualified=key == SCHOLARSHIP_MARKSHEET_KEY,
                name=str(merged.get("name") or "Aisha"),
            )

    return {
        "key": key,
        "style": resolved_style,
        "text": text,
        "media": media or None,
        "image_data_url": image_data_url,
        "params": merged,
    }


async def send(
    db: AsyncIOMotorDatabase,
    institute_id: str,
    *,
    key: str,
    phone: str,
    params: dict[str, Any] | None = None,
    media_path: str | None = None,
    filename: str | None = None,
    file_id: str | None = None,
) -> dict:
    """
    Send a profile message.

    media_path is for trusted in-process callers only (feature routes).
    HTTP routes must pass file_id instead; this function resolves it.
    """
    if file_id and media_path:
        raise AppError(422, "whatsapp.media_ambiguous", "Pass either file_id or a server media path, not both.")

    resolved_path = media_path
    resolved_name = filename
    if file_id:
        file_doc = await db.files.find_one({"_id": file_id, "institute_id": institute_id})
        if not file_doc or not file_doc.get("path"):
            raise AppError(404, "whatsapp.file_missing", "That file was not found for this institute.")
        resolved_path = file_doc["path"]
        resolved_name = resolved_name or file_doc.get("filename")

    status = await client.status()
    if not status.get("connected"):
        raise AppError(
            409,
            "whatsapp.not_connected",
            "WhatsApp is not connected. Scan the QR code, then send again.",
        )

    row = await profiles.get_profile(db, institute_id, key)
    style = ensure_style(row.get("style") or "text")
    merged = templates.merge_params(list(row.get("params") or []), params)
    text = templates.render(row.get("template") or "", merged)

    media = row.get("media") or {}
    if media.get("source") == "engine" and style != "text" and not resolved_path:
        raise AppError(422, "whatsapp.media_required", "This profile needs a media file to send.")

    payload = build_sidecar_payload(
        style=style,
        phone=phone,
        text=text,
        media_path=resolved_path,
        filename=resolved_name,
    )
    result = await client.send(payload)
    return {
        "ok": True,
        "key": key,
        "style": style,
        "text": text,
        "provider": result,
        "params": merged,
    }
