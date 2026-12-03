import asyncio
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from motor.motor_asyncio import AsyncIOMotorClient
from openpyxl import Workbook

from app.academics.syllabus import resolve_syllabus_scope
from app.assessments.scoring import (
    Marking,
    score_multiple_select,
    score_numeric,
    score_single_choice,
    score_true_false,
)
from app.errors import AppError
from app.main import create_app
from app.security import name_key
from tests.test_m2 import bootstrap, sync_db


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_NAME", f"vay_test_{uuid4().hex}")
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("WORKER_ENABLED", "0")
    monkeypatch.setenv("DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("COOKIE_SECURE", "0")
    with TestClient(create_app()) as test_client:
        yield test_client


def _course(client, name="CA Foundation"):
    course = client.post("/api/v1/courses", json={"name": name})
    assert course.status_code == 200, course.text
    return course.json()["id"]


def _subject(client, course_id, name="Accounting"):
    subject = client.post(f"/api/v1/courses/{course_id}/subjects", json={"name": name})
    assert subject.status_code == 200, subject.text
    return subject.json()["id"]


def _item(client, subject_id, name, kind):
    added = client.post(f"/api/v1/subjects/{subject_id}/items", json={"name": name, "kind": kind})
    assert added.status_code == 200, added.text
    return added.json()["id"]


def _curriculum(database):
    return (
        list(database.subjects.find({}).sort("_id", 1)),
        list(database.papers.find({}).sort("_id", 1)),
    )


def _syllabus(client, course_id):
    response = client.get(f"/api/v1/courses/{course_id}/syllabus")
    assert response.status_code == 200, response.text
    return response.json()


def _publish(client, course_id):
    _syllabus(client, course_id)
    published = client.post(f"/api/v1/courses/{course_id}/syllabus/publish")
    assert published.status_code == 200, published.text
    return published.json()


def test_migrate_links_without_touching_curriculum(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    paper_id = _item(client, subject_id, "Paper 1", "paper")
    part_id = _item(client, subject_id, "Partnership", "part")
    chapter_id = _item(client, subject_id, "Bank reconciliation", "chapter")
    database = sync_db(client)
    before = _curriculum(database)
    exams_before = database.exams.count_documents({})

    state = _syllabus(client, course_id)

    assert state["migrated"] is True
    assert state["published"] is None
    assert _curriculum(database) == before
    assert database.exams.count_documents({}) == exams_before
    items = state["items"]
    assert [item["type_key"] for item in items] == ["subject", "paper", "part", "chapter"]
    root = items[0]
    assert root["parent_id"] is None
    assert root["link"] == {"kind": "subject", "id": subject_id, "subject_id": subject_id}
    assert [item["parent_id"] for item in items[1:]] == [root["id"]] * 3
    assert [item["link"]["id"] for item in items[1:]] == [paper_id, part_id, chapter_id]
    assert [item["link"]["kind"] for item in items[1:]] == ["paper", "unit", "unit"]
    assert [item["title"] for item in items[1:]] == ["Paper 1", "Partnership", "Bank reconciliation"]
    keys = {item["key"] for item in state["types"]}
    assert {"subject", "paper", "part", "chapter", "module"} <= keys


def test_second_read_is_a_no_op_and_first_reads_do_not_double_insert(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    for index in range(5):
        _item(client, subject_id, f"Chapter {index}", "chapter")
    with ThreadPoolExecutor(max_workers=4) as pool:
        states = list(pool.map(lambda _: _syllabus(client, course_id), range(4)))
    database = sync_db(client)
    assert database.syllabus_items.count_documents({"course_id": course_id}) == 6
    assert database.syllabi.count_documents({"course_id": course_id}) == 1
    first = states[0]
    again = _syllabus(client, course_id)
    assert again == first
    assert [item["id"] for item in again["items"]] == [item["id"] for item in first["items"]]
    assert database.syllabus_items.count_documents({"course_id": course_id}) == 6


def test_custom_and_archived_kinds_migrate_with_their_type_key(client):
    bootstrap(client)
    added = client.post("/api/v1/curriculum-kinds", json={"label": "Part exam"})
    assert added.status_code == 200, added.text
    key = added.json()["key"]
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    _item(client, subject_id, "Mock one", key)
    assert client.patch(f"/api/v1/curriculum-kinds/{key}", json={"archived": True}).status_code == 200
    state = _syllabus(client, course_id)
    assert [item["type_key"] for item in state["items"]] == ["subject", key]
    archived = next(item for item in state["types"] if item["key"] == key)
    assert archived["label"] == "Part exam"
    assert key in next(item for item in state["types"] if item["key"] == "subject")["children"]


def test_import_missing_adds_only_new_links(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    unit_id = _item(client, subject_id, "Partnership", "part")
    state = _syllabus(client, course_id)
    other = _subject(client, course_id, "Law")
    new_unit = _item(client, subject_id, "Depreciation", "chapter")
    new_paper = _item(client, other, "Paper A", "paper")
    assert client.patch(
        f"/api/v1/subjects/{subject_id}/items/{unit_id}", json={"name": "Partnership accounts"}
    ).status_code == 200
    database = sync_db(client)
    before = _curriculum(database)

    imported = client.post(f"/api/v1/courses/{course_id}/syllabus/import-missing")
    assert imported.status_code == 200, imported.text
    assert imported.json()["added"] == 3
    assert _curriculum(database) == before
    items = _syllabus(client, course_id)["items"]
    by_link = {item["link"]["id"]: item for item in items}
    assert by_link[unit_id]["title"] == "Partnership"
    assert by_link[new_unit]["parent_id"] == by_link[subject_id]["id"]
    assert by_link[new_paper]["parent_id"] == by_link[other]["id"]
    assert by_link[new_paper]["type_key"] == "paper"
    assert len(items) == len(state["items"]) + 3

    again = client.post(f"/api/v1/courses/{course_id}/syllabus/import-missing")
    assert again.json()["added"] == 0
    assert len(_syllabus(client, course_id)["items"]) == len(items)


def test_empty_course_migrates_clean(client):
    bootstrap(client)
    course_id = _course(client, "Empty")
    state = _syllabus(client, course_id)
    assert state["migrated"] is True
    assert state["items"] == []
    assert state["revision"] == 0
    assert any(item["key"] == "subject" and item["roots"] for item in state["types"])
    missing = client.get("/api/v1/courses/not-a-course/syllabus")
    assert missing.status_code == 404


def test_publish_keeps_ids_and_batches_read_only_the_snapshot(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    _item(client, subject_id, "Partnership", "part")
    before = client.get(f"/api/v1/courses/{course_id}/syllabus/published").json()
    assert before["published"] is False
    assert before["items"] == []
    assert sync_db(client).syllabi.count_documents({"course_id": course_id}) == 0

    draft = _syllabus(client, course_id)
    published = client.post(f"/api/v1/courses/{course_id}/syllabus/publish")
    assert published.status_code == 200, published.text
    snapshot = client.get(f"/api/v1/courses/{course_id}/syllabus/published").json()
    assert snapshot["published"] is True
    assert [item["id"] for item in snapshot["items"]] == [item["id"] for item in draft["items"]]

    unit = draft["items"][1]
    renamed = client.patch(f"/api/v1/syllabus/items/{unit['id']}", json={"title": "Partnership accounts"})
    assert renamed.status_code == 200, renamed.text
    after = _syllabus(client, course_id)
    assert after["items"][1]["title"] == "Partnership accounts"
    assert after["published"]["items"][1]["title"] == "Partnership"
    assert client.get(f"/api/v1/courses/{course_id}/syllabus/published").json()["items"][1]["title"] == "Partnership"


def test_course_syllabus_levels_add_edit_remove(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    _item(client, subject_id, "Intro", "chapter")
    state = _syllabus(client, course_id)
    assert "topic" not in {row["key"] for row in state["types"]}

    added = client.post(
        f"/api/v1/courses/{course_id}/syllabus/types",
        json={"label": "Topic", "children": [], "nest_under": ["chapter"]},
    )
    assert added.status_code == 200, added.text
    assert added.json()["key"] == "topic"
    types = {row["key"]: row for row in _syllabus(client, course_id)["types"]}
    assert types["topic"]["label"] == "Topic"
    assert "topic" in types["chapter"]["children"]
    assert types["topic"]["children"] == []

    patched = client.patch(
        f"/api/v1/courses/{course_id}/syllabus/types/topic",
        json={"label": "Learning topic", "children": [], "nest_under": ["subject", "chapter"]},
    )
    assert patched.status_code == 200, patched.text
    types = {row["key"]: row for row in _syllabus(client, course_id)["types"]}
    assert types["topic"]["label"] == "Learning topic"
    assert "topic" in types["subject"]["children"]

    blocked = client.delete(f"/api/v1/courses/{course_id}/syllabus/types/chapter")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "syllabus.type_in_use"

    removed = client.delete(f"/api/v1/courses/{course_id}/syllabus/types/topic")
    assert removed.status_code == 200, removed.text
    assert "topic" not in {row["key"] for row in _syllabus(client, course_id)["types"]}
    assert client.delete(f"/api/v1/courses/{course_id}/syllabus/types/subject").status_code == 422


def test_insert_level_wraps_item_under_new_parent(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    _item(client, subject_id, "Partnership accounts", "part")
    state = _syllabus(client, course_id)
    root = next(item for item in state["items"] if item["type_key"] == "subject")
    unit = next(item for item in state["items"] if item["title"] == "Partnership accounts")
    assert unit["parent_id"] == root["id"]
    assert unit["type_key"] == "part"

    wrapped = client.post(
        f"/api/v1/courses/{course_id}/syllabus/insert-level",
        json={"item_id": unit["id"], "type_key": "chapter", "title": "Partnership"},
    )
    assert wrapped.status_code == 200, wrapped.text
    after = _syllabus(client, course_id)
    chapter = next(item for item in after["items"] if item["id"] == wrapped.json()["id"])
    moved = next(item for item in after["items"] if item["id"] == unit["id"])
    assert chapter["parent_id"] == root["id"]
    assert chapter["type_key"] == "chapter"
    assert chapter["title"] == "Partnership"
    assert moved["parent_id"] == chapter["id"]
    subject_type = next(row for row in after["types"] if row["key"] == "subject")
    assert "chapter" in subject_type["children"]
    assert "part" in next(row for row in after["types"] if row["key"] == "chapter")["children"]
    blocked = client.post(
        f"/api/v1/courses/{course_id}/syllabus/insert-level",
        json={"item_id": root["id"], "type_key": "chapter", "title": "Wrapper"},
    )
    assert blocked.status_code == 422
    assert blocked.json()["error"]["code"] == "syllabus.place"


def test_edit_move_delete_and_fields(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    first = _item(client, subject_id, "One", "chapter")
    second = _item(client, subject_id, "Two", "chapter")
    state = _syllabus(client, course_id)
    root, one, two = (item["id"] for item in state["items"])
    database = sync_db(client)
    before = _curriculum(database)

    nested = client.patch(f"/api/v1/syllabus/items/{two}", json={"parent_id": one})
    assert nested.status_code == 200, nested.text
    cycle = client.patch(f"/api/v1/syllabus/items/{one}", json={"parent_id": two})
    assert cycle.status_code == 422
    assert cycle.json()["error"]["code"] == "syllabus.cycle"
    top = client.patch(f"/api/v1/syllabus/items/{two}", json={"parent_id": None})
    assert top.status_code == 422
    assert top.json()["error"]["code"] == "syllabus.place"
    back = client.patch(f"/api/v1/syllabus/items/{two}", json={"parent_id": root, "position": 0})
    assert back.status_code == 200, back.text
    assert [item["id"] for item in _syllabus(client, course_id)["items"]] == [root, two, one]

    blocked = client.delete(f"/api/v1/syllabus/items/{root}")
    assert blocked.status_code == 409
    removed = client.delete(f"/api/v1/syllabus/items/{one}")
    assert removed.status_code == 200
    assert [item["id"] for item in _syllabus(client, course_id)["items"]] == [root, two]
    assert _curriculum(database) == before
    assert {unit["id"] for unit in database.subjects.find_one({"_id": subject_id})["units"]} == {first, second}

    template = client.get("/api/v1/syllabus-templates").json()["items"]
    assert {item["name"] for item in template} == {"School", "Bootcamp", "Language", "Certification"}
    clash = client.post(
        f"/api/v1/courses/{course_id}/syllabus/apply-template", json={"template_id": "bootcamp"}
    )
    assert clash.status_code == 409
    assert clash.json()["error"]["code"] == "syllabus.template_incompatible"
    assert "subject" in clash.json()["error"]["details"]["types"]
    applied = client.post(f"/api/v1/courses/{course_id}/syllabus/apply-template", json={"template_id": "school"})
    assert applied.status_code == 200, applied.text
    assert _syllabus(client, course_id)["revision"] == applied.json()["revision"]


def test_template_fields_and_validation(client):
    bootstrap(client)
    course_id = _course(client, "Fresh")
    assert _syllabus(client, course_id)["items"] == []
    applied = client.post(f"/api/v1/courses/{course_id}/syllabus/apply-template", json={"template_id": "school"})
    assert applied.status_code == 200, applied.text
    subject = client.post(
        f"/api/v1/courses/{course_id}/syllabus/items", json={"title": "Maths", "type_key": "subject"}
    )
    assert subject.status_code == 200, subject.text
    bad = client.post(
        f"/api/v1/courses/{course_id}/syllabus/items",
        json={"title": "Algebra", "type_key": "chapter", "parent_id": subject.json()["id"], "fields": {"periods": "ten"}},
    )
    assert bad.status_code == 422
    assert bad.json()["error"]["code"] == "syllabus.field"
    good = client.post(
        f"/api/v1/courses/{course_id}/syllabus/items",
        json={"title": "Algebra", "type_key": "chapter", "parent_id": subject.json()["id"], "fields": {"periods": 12}},
    )
    assert good.status_code == 200, good.text
    retyped = client.patch(f"/api/v1/syllabus/items/{good.json()['id']}", json={"type_key": "unit"})
    assert retyped.status_code == 409
    assert retyped.json()["error"]["code"] == "syllabus.fields_retire"
    confirmed = client.patch(
        f"/api/v1/syllabus/items/{good.json()['id']}", json={"type_key": "unit", "confirm_retire": True}
    )
    assert confirmed.status_code == 200, confirmed.text
    row = next(item for item in _syllabus(client, course_id)["items"] if item["id"] == good.json()["id"])
    assert row["fields"] == {}
    assert row["retained_fields"] == {"periods": 12}


def test_add_item_with_link_and_resolve_scope(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    other_subject = _subject(client, course_id, "Law")
    _item(client, subject_id, "Partnership", "part")
    database = sync_db(client)

    added = client.post(f"/api/v1/courses/{course_id}/syllabus/items", json={
        "title": "Depreciation", "type_key": "chapter", "ensure_link": True, "subject_id": subject_id,
    })
    assert added.status_code == 200, added.text
    link = added.json()["link"]
    assert link["kind"] == "unit"
    units = database.subjects.find_one({"_id": subject_id})["units"]
    assert [(unit["id"], unit["kind"]) for unit in units if unit["name"] == "Depreciation"] == [(link["id"], "chapter")]
    state = _syllabus(client, course_id)
    assert next(item for item in state["items"] if item["id"] == added.json()["id"])["parent_id"] == state["items"][0]["id"]
    duplicate = client.post(f"/api/v1/courses/{course_id}/syllabus/items", json={
        "title": "Depreciation", "type_key": "chapter", "ensure_link": True, "subject_id": subject_id,
    })
    assert duplicate.status_code == 409

    paper = client.post(f"/api/v1/courses/{course_id}/syllabus/items", json={
        "title": "Paper 1", "type_key": "paper", "ensure_link": True, "subject_id": subject_id,
    })
    assert paper.status_code == 200, paper.text
    assert database.papers.find_one({"_id": paper.json()["link"]["id"]})["subject_id"] == subject_id
    unlinked = client.post(f"/api/v1/courses/{course_id}/syllabus/items", json={
        "title": "Loose", "type_key": "chapter", "parent_id": state["items"][0]["id"],
    })
    assert unlinked.status_code == 200
    law_unit = client.post(f"/api/v1/courses/{course_id}/syllabus/items", json={
        "title": "Contracts", "type_key": "chapter", "ensure_link": True, "subject_id": other_subject,
    })
    assert law_unit.status_code == 200, law_unit.text

    settings = client.app.state.settings
    state = _syllabus(client, course_id)
    root = state["items"][0]["id"]
    law_root = next(item["id"] for item in state["items"] if item["title"] == "Law")
    chapter_id, paper_item = added.json()["id"], paper.json()["id"]
    unlinked_id, law_id = unlinked.json()["id"], law_unit.json()["id"]

    async def attempt(async_db, ids, subject=None):
        try:
            await resolve_syllabus_scope(async_db, course_id, ids, subject)
        except AppError as error:
            return error.status, error.code
        return None

    async def run(label):
        motor = AsyncIOMotorClient(settings.mongo_url)
        try:
            async_db = motor[settings.db_name]
            if label == "before":
                return await attempt(async_db, [chapter_id])
            return {
                "empty": await attempt(async_db, []),
                "unlinked": await attempt(async_db, [unlinked_id]),
                "missing": await attempt(async_db, ["missing"]),
                "mixed_subjects": await attempt(async_db, [chapter_id, law_id]),
                "wrong_subject": await attempt(async_db, [chapter_id], other_subject),
                "whole": await resolve_syllabus_scope(async_db, course_id, [root]),
                "whole_for_subject": await resolve_syllabus_scope(async_db, course_id, [root], subject_id),
                "law_root": await resolve_syllabus_scope(async_db, course_id, [law_root]),
                "one": await resolve_syllabus_scope(async_db, course_id, [chapter_id]),
                "solo": await resolve_syllabus_scope(async_db, course_id, [paper_item]),
                "mixed_kinds": await resolve_syllabus_scope(async_db, course_id, [chapter_id, paper_item]),
                "with_root": await resolve_syllabus_scope(async_db, course_id, [root, chapter_id]),
            }
        finally:
            motor.close()

    assert asyncio.run(run("before")) == (422, "syllabus.unpublished")
    _publish(client, course_id)
    # Publish attaches nested chapters; clear one published link to cover the unlinked guard.
    assert database.syllabus_items.find_one({"_id": unlinked_id}).get("link")
    database.syllabi.update_one(
        {"course_id": course_id, "published.items.id": unlinked_id},
        {"$unset": {"published.items.$.link": ""}},
    )
    out = asyncio.run(run("after"))
    assert out["empty"] == (422, "syllabus.empty")
    assert out["unlinked"] == (422, "syllabus.unlinked")
    assert out["missing"] == (422, "syllabus.item")
    assert out["mixed_subjects"] == (422, "syllabus.subject")
    assert out["wrong_subject"] == (422, "syllabus.subject")
    assert out["whole"] == {
        "scope": {"kind": "subject", "item_ids": []}, "paper_id": "", "syllabus_item_ids": [root],
        "subject_id": subject_id,
    }
    assert out["whole_for_subject"]["subject_id"] == subject_id
    assert out["law_root"]["subject_id"] == other_subject
    assert out["one"]["scope"] == {"kind": "syllabus", "item_ids": [link["id"]]}
    assert out["one"]["paper_id"] == ""
    assert out["solo"]["scope"] == {"kind": "syllabus", "item_ids": [paper.json()["link"]["id"]]}
    assert out["solo"]["paper_id"] == paper.json()["link"]["id"]
    assert out["mixed_kinds"]["scope"]["item_ids"] == [link["id"], paper.json()["link"]["id"]]
    assert out["mixed_kinds"]["paper_id"] == ""
    assert out["with_root"]["scope"] == {"kind": "syllabus", "item_ids": [link["id"]]}
    assert out["with_root"]["syllabus_item_ids"] == [root, chapter_id]

    late = client.post(f"/api/v1/courses/{course_id}/syllabus/items", json={
        "title": "Later", "type_key": "chapter", "ensure_link": True, "subject_id": subject_id,
    })
    assert late.status_code == 200, late.text

    async def draft_only():
        motor = AsyncIOMotorClient(settings.mongo_url)
        try:
            return await attempt(motor[settings.db_name], [late.json()["id"]])
        finally:
            motor.close()

    assert asyncio.run(draft_only()) == (422, "syllabus.unpublished")


def _batch(client, course_id, name="Morning"):
    branch = client.post("/api/v1/branches", json={"name": "North"}).json()["id"]
    assert client.post(f"/api/v1/branches/{branch}/courses", json={"course_id": course_id}).status_code == 200
    batch = client.post(f"/api/v1/branches/{branch}/batches", json={"course_id": course_id, "name": name})
    assert batch.status_code == 200, batch.text
    return branch, batch.json()["id"]


def _exam_body(subject_id, batch_id, **extra):
    return {
        "title": "Unit test", "exam_date": "2026-11-01", "maximum": 50,
        "subject_id": subject_id, "batch_ids": [batch_id], **extra,
    }


def _titled(client, course_id, title):
    return next(item["id"] for item in _syllabus(client, course_id)["items"] if item["title"] == title)


def test_exam_create_with_syllabus_items_derives_scope(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    unit_id = _item(client, subject_id, "Bank reconciliation", "chapter")
    paper_id = _item(client, subject_id, "Paper 1", "paper")
    part_id = _item(client, subject_id, "Partnership", "part")
    _branch, batch_id = _batch(client, course_id)
    chapter_item = _titled(client, course_id, "Bank reconciliation")
    paper_item = _titled(client, course_id, "Paper 1")
    part_item = _titled(client, course_id, "Partnership")
    root_item = _titled(client, course_id, "Accounting")
    database = sync_db(client)

    early = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id, syllabus_item_ids=[chapter_item]))
    assert early.status_code == 422
    assert early.json()["error"]["code"] == "syllabus.unpublished"
    _publish(client, course_id)

    created = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id, syllabus_item_ids=[chapter_item]))
    assert created.status_code == 200, created.text
    exam = database.exams.find_one({"_id": created.json()["id"]})
    assert exam["scope"] == {"kind": "syllabus", "item_ids": [unit_id]}
    assert exam["syllabus_item_ids"] == [chapter_item]
    assert exam["exam_type"] == "syllabus"
    assert exam["paper_id"] == ""
    sheet = database.marksheets.find_one({"_id": exam["marksheet_id"]})
    assert sheet["exam_type"] == "syllabus"

    single = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id, title="Paper", syllabus_item_ids=[paper_item]))
    assert single.status_code == 200, single.text
    exam = database.exams.find_one({"_id": single.json()["id"]})
    assert exam["paper_id"] == paper_id
    assert exam["scope"] == {"kind": "syllabus", "item_ids": [paper_id]}
    assert database.marksheets.find_one({"_id": exam["marksheet_id"]})["paper_id"] == paper_id

    detail = client.get(f"/api/v1/exams/{created.json()['id']}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["syllabus_item_ids"] == [chapter_item]
    assert "Bank reconciliation" in detail.json()["scope_label"]

    mixed = client.post("/api/v1/exams", json=_exam_body(
        subject_id, batch_id, title="Mixed", syllabus_item_ids=[chapter_item, part_item],
    ))
    assert mixed.status_code == 200, mixed.text
    exam = database.exams.find_one({"_id": mixed.json()["id"]})
    assert exam["scope"] == {"kind": "syllabus", "item_ids": [unit_id, part_id]}
    assert exam["paper_id"] == ""

    whole = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id, title="Whole", syllabus_item_ids=[root_item]))
    assert whole.status_code == 200, whole.text
    exam = database.exams.find_one({"_id": whole.json()["id"]})
    assert exam["scope"] == {"kind": "subject", "item_ids": []}
    assert exam["syllabus_item_ids"] == [root_item]
    assert client.get(f"/api/v1/exams/{exam['_id']}").json()["scope_label"] == "Whole subject"

    missing = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id, syllabus_item_ids=["missing"]))
    assert missing.status_code == 422
    empty = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id, syllabus_item_ids=[]))
    assert empty.status_code == 422
    neither = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id))
    assert neither.status_code == 422
    legacy = client.post("/api/v1/exams", json=_exam_body(
        subject_id, batch_id, title="Legacy", scope={"kind": "chapter", "item_ids": [unit_id]},
    ))
    assert legacy.status_code == 422


def test_exam_create_refuses_a_subject_the_items_do_not_belong_to(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    other_subject = _subject(client, course_id, "Law")
    _item(client, subject_id, "Bank reconciliation", "chapter")
    _branch, batch_id = _batch(client, course_id)
    chapter_item = _titled(client, course_id, "Bank reconciliation")
    _publish(client, course_id)

    refused = client.post("/api/v1/exams", json=_exam_body(other_subject, batch_id, syllabus_item_ids=[chapter_item]))
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "syllabus.subject"


def test_exam_patch_syllabus_items_updates_scope_without_touching_scores(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    _item(client, subject_id, "Bank reconciliation", "chapter")
    paper_id = _item(client, subject_id, "Paper 1", "paper")
    branch, batch_id = _batch(client, course_id)
    chapter_item = _titled(client, course_id, "Bank reconciliation")
    paper_item = _titled(client, course_id, "Paper 1")
    database = sync_db(client)
    institute_id = database.institutes.find_one({})["_id"]
    student_id = str(ObjectId())
    database.students.insert_one({
        "_id": student_id, "institute_id": institute_id, "display_name": "Ada Lovelace",
        "name_key": "ada lovelace", "student_code": "IAM-ADA",
    })
    database.enrollments.insert_one({
        "_id": str(ObjectId()), "institute_id": institute_id, "student_id": student_id,
        "branch_id": branch, "course_id": course_id, "batch_id": batch_id,
    })
    root_item = _titled(client, course_id, "Accounting")
    _publish(client, course_id)
    created = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id, syllabus_item_ids=[chapter_item]))
    assert created.status_code == 200, created.text
    exam_id = created.json()["id"]
    marksheet_id = created.json()["marksheet_id"]
    sheet = client.get(f"/api/v1/marksheets/{marksheet_id}").json()
    scored = client.patch(
        f"/api/v1/marksheets/{marksheet_id}/results/{sheet['results'][0]['id']}",
        json={"score": 40, "status": "scored", "edit_version": sheet["edit_version"]},
    )
    assert scored.status_code == 200, scored.text

    patched = client.patch(f"/api/v1/exams/{exam_id}", json={"syllabus_item_ids": [paper_item]})
    assert patched.status_code == 200, patched.text
    exam = database.exams.find_one({"_id": exam_id})
    assert exam["scope"] == {"kind": "syllabus", "item_ids": [paper_id]}
    assert exam["syllabus_item_ids"] == [paper_item]
    assert exam["paper_id"] == paper_id
    assert exam["exam_type"] == "syllabus"
    stored = database.marksheets.find_one({"_id": marksheet_id})
    assert (stored["paper_id"], stored["exam_type"]) == (paper_id, "syllabus")
    assert database.assessments.find_one({"_id": exam["assessment_id"]})["paper_id"] == paper_id
    results = list(database.results.find({"marksheet_id": marksheet_id}))
    assert [(row["score"], row["status"], row["paper_id"]) for row in results] == [(40, "scored", paper_id)]

    whole = client.patch(f"/api/v1/exams/{exam_id}", json={"syllabus_item_ids": [root_item]})
    assert whole.status_code == 200, whole.text
    exam = database.exams.find_one({"_id": exam_id})
    assert exam["scope"] == {"kind": "subject", "item_ids": []}
    assert exam["paper_id"] == ""
    assert exam["syllabus_item_ids"] == [root_item]
    assert database.results.find_one({"marksheet_id": marksheet_id})["score"] == 40

    for refused_ids in (["missing"], []):
        refused = client.patch(f"/api/v1/exams/{exam_id}", json={"syllabus_item_ids": refused_ids})
        assert refused.status_code == 422
    assert database.exams.find_one({"_id": exam_id})["scope"]["kind"] == "subject"


def test_bundle_import_resolves_syllabus_item_ids(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    unit_id = _item(client, subject_id, "Bank reconciliation", "chapter")
    branch_id, batch_id = _batch(client, course_id)
    chapter_item = _titled(client, course_id, "Bank reconciliation")
    _publish(client, course_id)
    database = sync_db(client)
    institute_id = database.institutes.find_one({})["_id"]
    student_id = str(ObjectId())
    database.students.insert_one({
        "_id": student_id, "institute_id": institute_id, "display_name": "Risha Fathima",
        "name_key": "risha fathima", "student_code": "IAM-RISHA",
    })
    database.enrollments.insert_one({
        "_id": str(ObjectId()), "institute_id": institute_id, "student_id": student_id,
        "branch_id": branch_id, "course_id": course_id, "batch_id": batch_id,
    })
    database.enrollment_names.insert_one({
        "_id": str(ObjectId()), "institute_id": institute_id, "batch_id": batch_id,
        "student_id": student_id, "name_key": "risha fathima",
    })
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Opening"
    sheet.append(["NAME", "MARK"])
    sheet.append(["Risha Fathima", 8])
    buffer = BytesIO()
    workbook.save(buffer)
    upload = client.post(
        "/api/v1/exams/import",
        data={"branch_id": branch_id, "course_id": course_id, "batch_ids": batch_id},
        files={"file": ("marks.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert upload.status_code == 200, upload.text
    import_id = upload.json()["id"]
    fields = {"title": "Opening", "exam_date": "2026-10-01", "maximum": 20, "subject_id": subject_id}

    bad = client.patch(f"/api/v1/imports/{import_id}", json={"sheets": {"sheet-0": {
        "exam": {**fields, "syllabus_item_ids": ["missing"]},
    }}})
    assert bad.status_code == 200, bad.text
    assert bad.json()["ready"] is False

    good = client.patch(f"/api/v1/imports/{import_id}", json={"sheets": {"sheet-0": {
        "exam": {**fields, "syllabus_item_ids": [chapter_item]},
    }}})
    assert good.status_code == 200, good.text
    assert good.json()["ready"] is True, good.text
    planned = client.get(f"/api/v1/imports/{import_id}").json()["sheets"][0]["exam"]
    assert planned["scope"] == {"kind": "syllabus", "item_ids": [unit_id]}
    assert planned["syllabus_item_ids"] == [chapter_item]
    assert client.post(f"/api/v1/imports/{import_id}/commit", json={"confirm_updates": True}).status_code == 200
    exam = database.exams.find_one({"course_id": course_id})
    assert exam["scope"] == {"kind": "syllabus", "item_ids": [unit_id]}
    assert exam["syllabus_item_ids"] == [chapter_item]
    assert exam["exam_type"] == "syllabus"


def test_subject_root_rename_updates_the_course_subject(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    _subject(client, course_id, "Law")
    database = sync_db(client)
    root = _titled(client, course_id, "Accounting")

    renamed = client.patch(f"/api/v1/syllabus/items/{root}", json={"title": "Financial Accounting"})
    assert renamed.status_code == 200, renamed.text
    stored = database.subjects.find_one({"_id": subject_id})
    assert stored["name"] == "Financial Accounting"
    assert stored["name_key"] == name_key("Financial Accounting")

    clash = client.patch(f"/api/v1/syllabus/items/{root}", json={"title": "Law"})
    assert clash.status_code == 409
    assert database.subjects.find_one({"_id": subject_id})["name"] == "Financial Accounting"
    assert database.syllabus_items.find_one({"_id": root})["title"] == "Financial Accounting"


def test_deleting_a_subject_root_is_refused_while_the_subject_is_in_use(client):
    bootstrap(client)
    course_id = _course(client)
    used = _subject(client, course_id)
    granted = _subject(client, course_id, "Law")
    taught = _subject(client, course_id, "Economics")
    free = _subject(client, course_id, "Statistics")
    _item(client, used, "Bank reconciliation", "chapter")
    _branch, batch_id = _batch(client, course_id)
    chapter_item = _titled(client, course_id, "Bank reconciliation")
    _publish(client, course_id)
    database = sync_db(client)
    institute_id = database.institutes.find_one({})["_id"]
    assert client.post("/api/v1/exams", json=_exam_body(used, batch_id, syllabus_item_ids=[chapter_item])).status_code == 200
    database.grants.insert_one({
        "_id": str(ObjectId()), "institute_id": institute_id, "user_id": "someone", "role": "Teacher",
        "actions": ["marksheet.upload"], "scope": {"course_id": course_id, "subject_id": granted},
    })
    database.teachers.insert_one({
        "_id": str(ObjectId()), "institute_id": institute_id, "assignments": [{"id": "a1", "subject_id": taught}],
    })

    for title, subject_id in (("Accounting", used), ("Law", granted), ("Economics", taught)):
        root = _titled(client, course_id, title)
        refused = client.delete(f"/api/v1/syllabus/items/{root}", params={"cascade": True})
        assert refused.status_code == 409, title
        assert refused.json()["error"]["code"] == "syllabus.subject_in_use"
        assert database.syllabus_items.find_one({"_id": root}) is not None
        assert database.subjects.find_one({"_id": subject_id}) is not None
    removed = client.delete(f"/api/v1/syllabus/items/{_titled(client, course_id, 'Statistics')}")
    assert removed.status_code == 200, removed.text
    assert database.subjects.find_one({"_id": free}) is not None


def test_publish_needs_every_subject_root_linked(client):
    bootstrap(client)
    course_id = _course(client)
    _subject(client, course_id)
    loose = client.post(f"/api/v1/courses/{course_id}/syllabus/items", json={"title": "Loose subject", "type_key": "subject"})
    assert loose.status_code == 200, loose.text
    teaching = client.post(f"/api/v1/courses/{course_id}/syllabus/items", json={
        "title": "Teaching only", "type_key": "chapter", "parent_id": _titled(client, course_id, "Accounting"),
    })
    assert teaching.status_code == 200, teaching.text
    assert teaching.json().get("link") in (None, {})

    refused = client.post(f"/api/v1/courses/{course_id}/syllabus/publish")
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "syllabus.subject_unlinked"
    assert client.delete(f"/api/v1/syllabus/items/{loose.json()['id']}").status_code == 200
    published = client.post(f"/api/v1/courses/{course_id}/syllabus/publish")
    assert published.status_code == 200, published.text
    assert published.json()["linked"] >= 1
    linked = next(
        item for item in client.get(f"/api/v1/courses/{course_id}/syllabus").json()["items"]
        if item["id"] == teaching.json()["id"]
    )
    assert linked["link"]["kind"] == "unit"


def test_publish_links_existing_unlinked_chapters(client):
    bootstrap(client)
    course_id = _course(client)
    _subject(client, course_id)
    _syllabus(client, course_id)
    database = sync_db(client)
    parent = database.syllabus_items.find_one({"course_id": course_id, "title": "Accounting"})
    assert parent is not None
    orphan = {
        "_id": "chapter-11-orphan",
        "institute_id": parent["institute_id"],
        "course_id": course_id,
        "parent_id": parent["_id"],
        "type_key": "chapter",
        "title": "Chapter 11: Company Accounts",
        "name_key": "chapter 11 company accounts",
        "description": "",
        "position": 99,
        "fields": {},
        "retained_fields": {},
    }
    database.syllabus_items.insert_one(orphan)
    database.syllabi.update_one({"course_id": course_id}, {"$inc": {"revision": 1}})
    published = client.post(f"/api/v1/courses/{course_id}/syllabus/publish")
    assert published.status_code == 200, published.text
    assert published.json()["linked"] >= 1
    linked = database.syllabus_items.find_one({"_id": "chapter-11-orphan"})
    assert linked is not None and linked.get("link", {}).get("kind") == "unit"
    snapshot = client.get(f"/api/v1/courses/{course_id}/syllabus/published").json()
    row = next(item for item in snapshot["items"] if item["id"] == "chapter-11-orphan")
    assert row["link"]["kind"] == "unit"


def test_backfill_links_old_exams_and_publishes(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _subject(client, course_id)
    unit_id = _item(client, subject_id, "Bank reconciliation", "chapter")
    paper_id = _item(client, subject_id, "Paper 1", "paper")
    _branch, batch_id = _batch(client, course_id)
    database = sync_db(client)
    institute_id = database.institutes.find_one({})["_id"]
    _syllabus(client, course_id)
    late_id = _item(client, subject_id, "Depreciation", "chapter")
    other_course = _course(client, "Other")
    _subject(client, other_course)

    def old_exam(scope, paper="", linked=None):
        exam_id = str(ObjectId())
        database.exams.insert_one({
            "_id": exam_id, "institute_id": institute_id, "course_id": course_id, "subject_id": subject_id,
            "title": exam_id, "scope": scope, "paper_id": paper, "syllabus_item_ids": linked or [],
            "batch_ids": [batch_id],
        })
        return exam_id

    whole = old_exam({"kind": "subject", "item_ids": []})
    chapters = old_exam({"kind": "chapter", "item_ids": [unit_id, late_id]})
    paper = old_exam({"kind": "paper", "item_ids": [paper_id]}, paper_id)
    kept = old_exam({"kind": "subject", "item_ids": []}, linked=["keep-me"])
    gone = old_exam({"kind": "chapter", "item_ids": ["deleted-unit"]})

    done = client.post(f"/api/v1/courses/{course_id}/syllabus/backfill-exams")
    assert done.status_code == 200, done.text
    counts = done.json()
    assert (counts["added"], counts["exams"], counts["updated"], counts["unchanged"], counts["skipped"]) == (1, 5, 3, 1, 1)
    assert counts["published"] == 4
    by_link = {item["link"]["id"]: item["id"] for item in _syllabus(client, course_id)["items"] if item["link"]}
    root = by_link[subject_id]
    assert database.exams.find_one({"_id": whole})["syllabus_item_ids"] == [root]
    assert database.exams.find_one({"_id": chapters})["syllabus_item_ids"] == [by_link[unit_id], by_link[late_id]]
    assert database.exams.find_one({"_id": paper})["syllabus_item_ids"] == [by_link[paper_id]]
    assert database.exams.find_one({"_id": kept})["syllabus_item_ids"] == ["keep-me"]
    assert database.exams.find_one({"_id": gone})["syllabus_item_ids"] == []
    assert database.exams.find_one({"_id": chapters})["scope"] == {"kind": "chapter", "item_ids": [unit_id, late_id]}
    published = client.get(f"/api/v1/courses/{course_id}/syllabus/published").json()
    assert published["published"] is True
    assert {item["id"] for item in published["items"]} >= set(by_link.values())

    again = client.post(f"/api/v1/courses/{course_id}/syllabus/backfill-exams").json()
    assert (again["added"], again["updated"], again["skipped"]) == (0, 0, 1)
    created = client.post("/api/v1/exams", json=_exam_body(subject_id, batch_id, syllabus_item_ids=[root]))
    assert created.status_code == 200, created.text


def test_scoring_helpers():
    rule = Marking(correct=Decimal("4"), incorrect=Decimal("-1"), unanswered=Decimal("0"))
    assert score_single_choice("b", "b", rule) == Decimal("4.00")
    assert score_single_choice("a", "b", rule) == Decimal("-1.00")
    assert score_single_choice(None, "b", rule) == Decimal("0.00")
    assert score_true_false("true", True, rule) == Decimal("4.00")
    assert score_true_false(False, True, rule) == Decimal("-1.00")
    key = ["a", "b", "c", "d"]
    assert score_multiple_select(["a", "b", "c", "d"], key, rule) == Decimal("4.00")
    assert score_multiple_select(["a", "b"], key, rule) == Decimal("-1.00")
    assert score_multiple_select(["a", "b"], key, rule, "proportional_correct") == Decimal("2.00")
    assert score_multiple_select(["a", "x"], key, rule, "proportional_correct") == Decimal("-1.00")
    assert score_multiple_select(["a", "b", "x"], key, rule, "right_minus_wrong") == Decimal("1.00")
    floored = Marking(correct=Decimal("4"), floor_at_zero=True)
    assert score_multiple_select(["x", "y"], key, floored, "right_minus_wrong") == Decimal("0.00")
    assert score_multiple_select([], key, rule) == Decimal("0.00")
    numeric = Marking(correct=Decimal("2"), places=1)
    assert score_numeric("10.04", "10", numeric, "0.05") == Decimal("2.0")
    assert score_numeric("10.2", "10", numeric, "0.05") == Decimal("0.0")
    assert score_numeric("abc", "10", numeric) == Decimal("0.0")
    third = Marking(correct=Decimal("1"), places=2, rounding="down")
    assert score_multiple_select(["a"], ["a", "b", "c"], third, "proportional_correct") == Decimal("0.33")
