"""App-level WhatsApp integration HTTP API."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app.acl import allows
from app.deps import current_user, db, institute_resource, require, write_audit
from app.errors import AppError
from app.integrations.whatsapp import client, engine, profiles

router = APIRouter(prefix="/api/v1")


class ProfileUpdateBody(BaseModel):
    style: str | None = None
    template: str | None = None
    label: str | None = None
    param_defaults: dict[str, str] | None = None


class PreviewBody(BaseModel):
    key: str = Field(min_length=1, max_length=120)
    params: dict[str, Any] = Field(default_factory=dict)
    # Optional draft overrides so Preview reflects unsaved form edits.
    template: str | None = None
    style: str | None = None


class SendBody(BaseModel):
    key: str = Field(min_length=1, max_length=120)
    phone: str = Field(min_length=8, max_length=30)
    params: dict[str, Any] = Field(default_factory=dict)
    file_id: str | None = None
    # Rejected if present — clients must never pass host paths.
    image_path: str | None = None
    imagePath: str | None = None
    document_path: str | None = None
    documentPath: str | None = None
    media_path: str | None = None


def _require_session_read(actor: dict) -> None:
    resource = institute_resource(actor)
    if allows(actor["grants"], "grant.manage", resource) or allows(
        actor["grants"], "scholarship.send", resource
    ):
        return
    require(actor, "scholarship.send", resource)


def _reject_raw_paths(body: SendBody) -> None:
    for value in (body.image_path, body.imagePath, body.document_path, body.documentPath, body.media_path):
        if value:
            raise AppError(
                422,
                "whatsapp.path_forbidden",
                "Host file paths cannot be sent from the client. Use file_id or a feature send route.",
            )


@router.get("/integrations/whatsapp/status")
@router.get("/whatsapp/status")
async def whatsapp_status(request: Request) -> dict:
    actor = await current_user(request)
    _require_session_read(actor)
    return await client.status()


@router.get("/integrations/whatsapp/qr")
@router.get("/whatsapp/qr")
async def whatsapp_qr(request: Request) -> dict:
    actor = await current_user(request)
    _require_session_read(actor)
    return await client.qr()


@router.post("/integrations/whatsapp/logout")
@router.post("/whatsapp/logout")
async def whatsapp_logout(request: Request) -> dict:
    actor = await current_user(request)
    require(actor, "grant.manage", institute_resource(actor))
    return await client.logout()


@router.get("/integrations/whatsapp/profiles")
async def list_whatsapp_profiles(request: Request) -> dict:
    actor = await current_user(request)
    require(actor, "grant.manage", institute_resource(actor))
    items = await profiles.list_profiles(db(request), actor["institute_id"])
    return {"items": items}


@router.put("/integrations/whatsapp/profiles/{key}")
async def update_whatsapp_profile(request: Request, key: str, body: ProfileUpdateBody) -> dict:
    actor = await current_user(request)
    require(actor, "grant.manage", institute_resource(actor))
    updated = await profiles.update_profile(
        db(request),
        actor["institute_id"],
        key,
        style=body.style,
        template=body.template,
        param_defaults=body.param_defaults,
        label=body.label,
    )
    await write_audit(
        request,
        actor,
        "whatsapp.profile.update",
        None,
        {"key": key, "style": updated.get("style")},
        institute_resource(actor),
    )
    return updated


@router.post("/integrations/whatsapp/preview")
async def preview_whatsapp_message(request: Request, body: PreviewBody) -> dict:
    actor = await current_user(request)
    require(actor, "grant.manage", institute_resource(actor))
    return await engine.preview(
        db(request),
        actor["institute_id"],
        body.key,
        body.params,
        template=body.template,
        style=body.style,
    )


@router.post("/integrations/whatsapp/send")
async def send_whatsapp_message(request: Request, body: SendBody) -> dict:
    """Admin/test send. Production feature flows use in-process engine from their own routes."""
    actor = await current_user(request)
    require(actor, "grant.manage", institute_resource(actor))
    _reject_raw_paths(body)
    result = await engine.send(
        db(request),
        actor["institute_id"],
        key=body.key,
        phone=body.phone.strip(),
        params=body.params,
        file_id=body.file_id,
    )
    await write_audit(
        request,
        actor,
        "whatsapp.test_send",
        None,
        {"key": body.key, "phone": body.phone[-4:]},
        institute_resource(actor),
    )
    return result
