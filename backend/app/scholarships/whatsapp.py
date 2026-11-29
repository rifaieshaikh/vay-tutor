"""Proxy to the host-local WhatsApp Web sidecar."""

from __future__ import annotations

import os
from pathlib import Path

import httpx

from app.errors import AppError

DEFAULT_URL = "http://127.0.0.1:8765"
SERVICE_NAME = "vay-whatsapp"


def service_url() -> str:
    return (os.environ.get("WHATSAPP_SERVICE_URL") or DEFAULT_URL).rstrip("/")


def service_token() -> str:
    env = (os.environ.get("WHATSAPP_SERVICE_TOKEN") or "").strip()
    if env:
        return env
    data_dir = os.environ.get("DATA_DIR") or ""
    if not data_dir:
        return ""
    path = Path(data_dir) / "whatsapp-token.txt"
    try:
        return path.read_text(encoding="utf-8").strip() if path.exists() else ""
    except OSError:
        return ""


def _headers() -> dict[str, str]:
    token = service_token()
    if not token:
        raise AppError(
            503,
            "whatsapp.unavailable",
            "WhatsApp is not configured on this institute host.",
        )
    return {"X-Vay-WhatsApp-Token": token}


def _ensure_identity(payload: dict) -> dict:
    if not isinstance(payload, dict) or payload.get("service") != SERVICE_NAME:
        raise AppError(
            503,
            "whatsapp.unavailable",
            "WhatsApp service on this host did not identify itself. "
            "Check that port 8765 is the Vay Tutor WhatsApp service.",
        )
    return payload


async def status() -> dict:
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(f"{service_url()}/status", headers=_headers())
            response.raise_for_status()
            return _ensure_identity(response.json())
    except AppError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise AppError(
            503,
            "whatsapp.unavailable",
            "WhatsApp is not available on this institute host. Start the WhatsApp service and try again.",
        ) from exc


async def qr() -> dict:
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(f"{service_url()}/qr", headers=_headers())
            response.raise_for_status()
            return _ensure_identity(response.json())
    except AppError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise AppError(
            503,
            "whatsapp.unavailable",
            "WhatsApp is not available on this institute host. Start the WhatsApp service and try again.",
        ) from exc


async def logout() -> dict:
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(f"{service_url()}/logout", headers=_headers())
            response.raise_for_status()
            return _ensure_identity(response.json())
    except AppError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise AppError(503, "whatsapp.unavailable", "WhatsApp service is not available.") from exc


async def send_marksheet(phone: str, image_path: str, caption: str) -> dict:
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(
                f"{service_url()}/send",
                headers=_headers(),
                json={"phone": phone, "imagePath": image_path, "caption": caption},
            )
            if response.status_code >= 400:
                detail = ""
                try:
                    detail = (response.json() or {}).get("error") or ""
                except Exception:  # noqa: BLE001
                    detail = response.text[:200]
                raise AppError(
                    502,
                    "whatsapp.send_failed",
                    detail or "WhatsApp could not send that marksheet.",
                )
            return _ensure_identity(response.json())
    except AppError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise AppError(
            503,
            "whatsapp.unavailable",
            "WhatsApp is not available on this institute host. Start the WhatsApp service and try again.",
        ) from exc
