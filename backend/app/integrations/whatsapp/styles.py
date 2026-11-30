"""Allowed WhatsApp send styles and sidecar payload builders."""

from __future__ import annotations

from typing import Any

from app.errors import AppError

STYLES = ("text", "image", "document", "image_then_text", "text_then_image")


def ensure_style(style: str) -> str:
    value = (style or "").strip()
    if value not in STYLES:
        raise AppError(
            422,
            "whatsapp.style_invalid",
            f"Send style must be one of: {', '.join(STYLES)}.",
            field="style",
        )
    return value


def build_sidecar_payload(
    *,
    style: str,
    phone: str,
    text: str = "",
    media_path: str | None = None,
    filename: str | None = None,
) -> dict[str, Any]:
    """Build the JSON body for the local WhatsApp sidecar /send endpoint."""
    kind = ensure_style(style)
    payload: dict[str, Any] = {"phone": phone, "style": kind}
    if kind == "text":
        if not (text or "").strip():
            raise AppError(422, "whatsapp.text_required", "A text message is required.")
        payload["text"] = text
        return payload

    if not media_path:
        raise AppError(422, "whatsapp.media_required", "This send style requires a media file.")

    if kind == "image":
        payload["imagePath"] = media_path
        if text:
            payload["caption"] = text
        return payload

    if kind == "document":
        payload["documentPath"] = media_path
        if filename:
            payload["filename"] = filename
        if text:
            payload["caption"] = text
        return payload

    if kind == "image_then_text":
        payload["imagePath"] = media_path
        payload["text"] = text or ""
        return payload

    # text_then_image
    payload["imagePath"] = media_path
    payload["text"] = text or ""
    return payload
