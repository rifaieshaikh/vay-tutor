"""Safe {{param}} message rendering for WhatsApp profiles."""

from __future__ import annotations

import re
from typing import Any

from app.errors import AppError

_PARAM_RE = re.compile(r"\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}")


def param_keys_in_template(template: str) -> set[str]:
    return {match.group(1) for match in _PARAM_RE.finditer(template or "")}


def merge_params(
    profile_params: list[dict[str, Any]],
    provided: dict[str, Any] | None,
) -> dict[str, str]:
    """Apply defaults, coerce to strings, and require missing keys."""
    values = {str(key): "" if value is None else str(value) for key, value in (provided or {}).items()}
    merged: dict[str, str] = {}
    for item in profile_params or []:
        key = str(item.get("key") or "").strip()
        if not key:
            continue
        if key in values and values[key].strip() != "":
            merged[key] = values[key].strip()
        elif item.get("default") is not None and str(item.get("default")).strip() != "":
            merged[key] = str(item["default"]).strip()
        elif item.get("required"):
            raise AppError(
                422,
                "whatsapp.param_required",
                f"Missing required message parameter: {key}.",
                field=key,
            )
        else:
            merged[key] = values.get(key, "")
    for key, value in values.items():
        if key not in merged:
            merged[key] = value
    return merged


def render(template: str, params: dict[str, str]) -> str:
    """Replace {{key}} placeholders. Unknown keys stay empty; no code eval."""

    def replace(match: re.Match[str]) -> str:
        key = match.group(1)
        return params.get(key, "")

    return _PARAM_RE.sub(replace, template or "").strip()


PREVIEW_SAMPLES = {
    "name": "Aisha",
    "exam_title": "EXAM 2026-27",
    "office_phone": "9747 48 6666",
}


def preview_params(
    profile_params: list[dict[str, Any]],
    provided: dict[str, Any] | None,
) -> dict[str, str]:
    """Apply defaults and sample values so previews never fail on required blanks."""
    filled = {str(key): "" if value is None else str(value) for key, value in (provided or {}).items()}
    for item in profile_params or []:
        key = str(item.get("key") or "").strip()
        if not key:
            continue
        current = (filled.get(key) or "").strip()
        if current:
            continue
        default = item.get("default")
        if default is not None and str(default).strip():
            filled[key] = str(default).strip()
        elif item.get("required"):
            filled[key] = PREVIEW_SAMPLES.get(key) or f"[{key}]"
    return merge_params(profile_params, filled)


def preview(template: str, profile_params: list[dict[str, Any]], provided: dict[str, Any] | None) -> str:
    """Render with defaults; fill empty required keys with sample preview values."""
    return render(template, preview_params(profile_params, provided))
