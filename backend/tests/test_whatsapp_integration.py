from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.errors import AppError
from app.integrations.whatsapp import templates
from app.integrations.whatsapp.profiles import SCHOLARSHIP_MARKSHEET_KEY
from app.integrations.whatsapp.styles import build_sidecar_payload
from app.main import create_app
from tests.test_m2 import bootstrap


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_NAME", f"vay_test_{uuid4().hex}")
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("WORKER_ENABLED", "0")
    monkeypatch.setenv("DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("COOKIE_SECURE", "0")
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


def test_template_render_and_defaults():
    params = [
        {"key": "name", "required": True},
        {"key": "office_phone", "default": "9747 48 6666"},
    ]
    merged = templates.merge_params(params, {"name": "Aisha"})
    assert merged["name"] == "Aisha"
    assert merged["office_phone"] == "9747 48 6666"
    text = templates.render("Hi {{name}} — call {{office_phone}}", merged)
    assert text == "Hi Aisha — call 9747 48 6666"


def test_template_requires_missing_param():
    with pytest.raises(AppError) as raised:
        templates.merge_params([{"key": "name", "required": True}], {})
    assert raised.value.code == "whatsapp.param_required"


def test_build_sidecar_rejects_image_without_path():
    with pytest.raises(AppError) as raised:
        build_sidecar_payload(style="image", phone="9876543210", text="Hi")
    assert raised.value.code == "whatsapp.media_required"


def test_build_sidecar_text_and_image_payloads():
    text_payload = build_sidecar_payload(style="text", phone="9876543210", text="Hello")
    assert text_payload == {"phone": "9876543210", "style": "text", "text": "Hello"}
    image_payload = build_sidecar_payload(
        style="image",
        phone="9876543210",
        text="Caption",
        media_path="/tmp/files/a.jpg",
    )
    assert image_payload["imagePath"] == "/tmp/files/a.jpg"
    assert image_payload["caption"] == "Caption"


def test_profiles_seed_and_update_locks_system_keys(client):
    bootstrap(client)
    listed = client.get("/api/v1/integrations/whatsapp/profiles")
    assert listed.status_code == 200
    items = listed.json()["items"]
    assert any(item["key"] == SCHOLARSHIP_MARKSHEET_KEY for item in items)
    profile = next(item for item in items if item["key"] == SCHOLARSHIP_MARKSHEET_KEY)
    assert profile["system"] is True
    assert {param["key"] for param in profile["params"]} == {"name", "exam_title", "office_phone"}

    updated = client.put(
        f"/api/v1/integrations/whatsapp/profiles/{SCHOLARSHIP_MARKSHEET_KEY}",
        json={
            "template": "Congrats {{name}} for {{exam_title}}. Call {{office_phone}}.",
            "style": "image_then_text",
            "param_defaults": {"office_phone": "9000 00 0000", "unknown": "x"},
        },
    )
    assert updated.status_code == 422
    assert updated.json()["error"]["code"] == "whatsapp.param_unknown"

    ok = client.put(
        f"/api/v1/integrations/whatsapp/profiles/{SCHOLARSHIP_MARKSHEET_KEY}",
        json={
            "template": "Congrats {{name}} for {{exam_title}}. Call {{office_phone}}.",
            "style": "image_then_text",
            "param_defaults": {"office_phone": "9000 00 0000"},
        },
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["style"] == "image_then_text"
    assert "Congrats {{name}}" in body["template"]
    office = next(param for param in body["params"] if param["key"] == "office_phone")
    assert office["default"] == "9000 00 0000"
    assert {param["key"] for param in body["params"]} == {"name", "exam_title", "office_phone"}


def test_public_send_rejects_raw_paths(client):
    bootstrap(client)
    response = client.post(
        "/api/v1/integrations/whatsapp/send",
        json={
            "key": SCHOLARSHIP_MARKSHEET_KEY,
            "phone": "9876543210",
            "params": {"name": "Aisha"},
            "image_path": "/etc/passwd",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "whatsapp.path_forbidden"


def test_preview_uses_profile_template(client):
    bootstrap(client)
    client.put(
        f"/api/v1/integrations/whatsapp/profiles/{SCHOLARSHIP_MARKSHEET_KEY}",
        json={"template": "Hello {{name}} / {{exam_title}} / {{office_phone}}."},
    )
    preview = client.post(
        "/api/v1/integrations/whatsapp/preview",
        json={"key": SCHOLARSHIP_MARKSHEET_KEY, "params": {"name": "Aisha", "exam_title": "Exam A"}},
    )
    assert preview.status_code == 200
    body = preview.json()
    text = body["text"]
    assert "Aisha" in text
    assert "Exam A" in text
    assert "9747" in text
    assert body["style"] == "image"
    assert body["image_data_url"]
    assert body["image_data_url"].startswith("data:image/jpeg;base64,")


def test_preview_accepts_draft_template_override(client):
    bootstrap(client)
    preview = client.post(
        "/api/v1/integrations/whatsapp/preview",
        json={
            "key": SCHOLARSHIP_MARKSHEET_KEY,
            "template": "Draft hello {{name}} — {{office_phone}}",
            "style": "image_then_text",
            "params": {"name": "Ravi", "office_phone": "9000 00 0000"},
        },
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["text"] == "Draft hello Ravi — 9000 00 0000"
    assert body["style"] == "image_then_text"
    assert body["image_data_url"].startswith("data:image/jpeg;base64,")


def test_legacy_whatsapp_status_alias_exists(client):
    bootstrap(client)
    # Without sidecar token this returns unavailable, but route must exist.
    response = client.get("/api/v1/whatsapp/status")
    assert response.status_code in (200, 503)
