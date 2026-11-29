from io import BytesIO
from pathlib import Path
from uuid import uuid4

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.importing.parse import parse_workbook
from app.main import create_app
from tests.test_m2 import bootstrap, sync_db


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

ROOT = Path(__file__).resolve().parents[2] / "sample-import-files"


def workbook(name: str) -> bytes:
    return (ROOT / name).read_bytes()


def test_parser_covers_every_sample_sheet():
    files = {
        "ACCOUNTANCY  RANK LIST.xlsx": 8,
        "ECONOMICS  RANK LIST -.xlsx": 5,
        "LAW .xlsx": 6,
        "QT.xlsx": 10,
    }
    total = 0
    for filename, count in files.items():
        parsed = parse_workbook(workbook(filename), filename)
        assert len(parsed["sheets"]) == count
        total += count
        for sheet in parsed["sheets"]:
            names = [student["display_name"].casefold() for group in sheet["groups"] for student in group["students"]]
            assert "more than 60%" not in names
            assert not any(name.startswith("learn, grow") for name in names)
    assert total == 29
    accounting = parse_workbook(workbook("ACCOUNTANCY  RANK LIST.xlsx"), "accounting.xlsx")
    brs = next(sheet for sheet in accounting["sheets"] if sheet["name"] == "BRS")
    assert brs["exam_date"] == "2026-06-06"
    assert brs["groups"][0]["maximum"] == 20
    assert any(student["status"] == "absent" for student in brs["groups"][0]["students"])
    retest = next(sheet for sheet in accounting["sheets"] if "Re test" in sheet["title"])
    assert retest["attempt"] == "retest"
    ratio = parse_workbook(workbook("QT.xlsx"), "qt.xlsx")
    sept = next(sheet for sheet in ratio["sheets"] if sheet["name"] == "RATIO- SEPT -26")
    shahada = next(student for student in sept["groups"][0]["students"] if student["name_key"] == "shahada k")
    assert shahada["percentage"] == 90
    january = next(sheet for sheet in ratio["sheets"] if sheet["name"] == "RATIO JAN-27")
    assert january["heading_conflict"] is True
    assert january["recommended_batches"][0]["session_key"] == "2027-01"
    chapter = next(sheet for sheet in ratio["sheets"] if sheet["name"] == "CHAPTER -2 -2")
    assert chapter["groups"][0]["duplicate_of"] == "CHAPTER -2"
    assert chapter["groups"][1]["interpretation"] == "separate_assessment"
    assert any(student["status"] == "absent" and student["display_name"] == "SHIBILIYA" for student in chapter["groups"][0]["students"])


def test_accounting_import_commits_drafts_and_publishes_dated_sheet(client):
    bootstrap(client)
    uploaded = client.post(
        "/api/v1/imports",
        files={"file": ("ACCOUNTANCY  RANK LIST.xlsx", workbook("ACCOUNTANCY  RANK LIST.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert uploaded.status_code == 200, uploaded.text
    imported = client.get(f"/api/v1/imports/{uploaded.json()['id']}")
    assert imported.json()["ready"] is True
    committed = client.post(f"/api/v1/imports/{uploaded.json()['id']}/commit")
    assert committed.status_code == 200, committed.text
    assert all(item["status"] == "committed" for item in committed.json()["outcomes"])
    again = client.post(
        "/api/v1/imports",
        files={"file": ("ACCOUNTANCY  RANK LIST.xlsx", workbook("ACCOUNTANCY  RANK LIST.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert again.json()["duplicate"] is False
    assert again.json()["id"] != uploaded.json()["id"]
    marksheets = client.get("/api/v1/marksheets").json()["items"]
    brs = next(item for item in marksheets if item["source_sheet"] == "BRS")
    published = client.post(f"/api/v1/marksheets/{brs['id']}/publish")
    assert published.status_code == 200, published.text
    undated = next(item for item in marksheets if item["source_sheet"] != "BRS")
    blocked = client.post(f"/api/v1/marksheets/{undated['id']}/publish")
    assert blocked.status_code == 422
    students = client.get("/api/v1/students").json()["items"]
    assert any(item["display_name"] == "RISHA FATHIMA" for item in students)
    assert any(item["student_code"] == "IAM-000001" for item in students)
    removed = client.delete(f"/api/v1/imports/{uploaded.json()['id']}")
    assert removed.status_code == 422
    remaining = {item["id"] for item in client.get("/api/v1/imports").json()["items"]}
    assert uploaded.json()["id"] in remaining
    assert again.json()["id"] in remaining
    assert client.get(f"/api/v1/marksheets/{brs['id']}").status_code == 200
    assert any(item["display_name"] == "RISHA FATHIMA" for item in client.get("/api/v1/students").json()["items"])


def test_uncommitted_import_delete_removes_the_workbook_file(client):
    bootstrap(client)
    book = Workbook()
    book.active["A1"] = "Name"
    buffer = BytesIO()
    book.save(buffer)
    uploaded = client.post(
        "/api/v1/imports",
        files={"file": ("notes.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert uploaded.status_code == 200, uploaded.text
    import_id = uploaded.json()["id"]
    database = sync_db(client)
    job = database.import_jobs.find_one({"_id": import_id})
    stored = database.files.find_one({"_id": job["file_id"]})
    path = Path(stored["path"])
    assert path.is_file()
    removed = client.delete(f"/api/v1/imports/{import_id}")
    assert removed.status_code == 200, removed.text
    assert client.get(f"/api/v1/imports/{import_id}").status_code == 404
    assert client.get("/api/v1/imports").json()["items"] == []
    assert database.files.find_one({"_id": job["file_id"]}) is None
    assert not path.exists()
    assert client.delete(f"/api/v1/imports/{import_id}").status_code == 404


def _resolve(preview: dict) -> dict:
    decisions = {"sheets": {}}
    for sheet in preview["sheets"]:
        choice = {}
        if sheet["heading_conflict"]:
            choice["acknowledge_heading"] = True
        groups = {}
        for group in sheet["groups"]:
            if not group["confirmed"]:
                groups[group["id"]] = {"interpretation": group["interpretation"], "confirmed": True}
        if groups:
            choice["groups"] = groups
        seen = set()
        dropped = []
        for group in sheet["groups"]:
            for student in group["students"]:
                if student["name_key"] in seen and student["status"] == "absent":
                    dropped.append(student["row"])
                seen.add(student["name_key"])
        if dropped:
            choice["drop_rows"] = dropped
        if len(sheet["batches"]) > 1:
            session = sheet["batches"][0]["session_key"]
            choice["row_batches"] = {
                str(student["row"]): session
                for group in sheet["groups"]
                for student in group["students"]
            }
        if choice:
            decisions["sheets"][sheet["id"]] = choice
    return decisions


def test_all_sample_workbooks_commit_from_an_empty_catalog(client):
    bootstrap(client)
    for filename in (
        "ACCOUNTANCY  RANK LIST.xlsx",
        "LAW .xlsx",
        "ECONOMICS  RANK LIST -.xlsx",
        "QT.xlsx",
    ):
        uploaded = client.post(
            "/api/v1/imports",
            files={"file": (filename, workbook(filename), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert uploaded.status_code == 200, uploaded.text
        import_id = uploaded.json()["id"]
        preview = client.get(f"/api/v1/imports/{import_id}").json()
        if not preview["ready"]:
            patched = client.patch(f"/api/v1/imports/{import_id}", json=_resolve(preview))
            assert patched.status_code == 200, patched.text
            assert patched.json()["ready"] is True, patched.text
        committed = client.post(f"/api/v1/imports/{import_id}/commit")
        assert committed.status_code == 200, committed.text
    marksheets = client.get("/api/v1/marksheets").json()["items"]
    assert len(marksheets) >= 29


def test_qt_conflicts_commit_once_the_user_confirms_them(client):
    bootstrap(client)
    uploaded = client.post(
        "/api/v1/imports",
        files={"file": ("QT.xlsx", workbook("QT.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert uploaded.status_code == 200, uploaded.text
    preview = client.get(f"/api/v1/imports/{uploaded.json()['id']}").json()
    assert preview["ready"] is False
    decisions = {"sheets": {}}
    for sheet in preview["sheets"]:
        choice = {}
        if sheet["heading_conflict"]:
            choice["acknowledge_heading"] = True
        groups = {}
        for group in sheet["groups"]:
            if not group["confirmed"]:
                groups[group["id"]] = {"interpretation": group["interpretation"], "confirmed": True}
        if groups:
            choice["groups"] = groups
        if len(sheet["batches"]) > 1:
            choice["row_batches"] = {
                str(student["row"]): sheet["batches"][0]["session_key"]
                for group in sheet["groups"]
                for student in group["students"]
            }
        if choice:
            decisions["sheets"][sheet["id"]] = choice
    patched = client.patch(f"/api/v1/imports/{uploaded.json()['id']}", json=decisions)
    assert patched.status_code == 200, patched.text
    assert patched.json()["ready"] is True
    committed = client.post(f"/api/v1/imports/{uploaded.json()['id']}/commit")
    assert committed.status_code == 200, committed.text
    titles = [item["title"] for item in client.get("/api/v1/marksheets").json()["items"]]
    assert sum("CHAPTER -2" in title and "20" not in title for title in titles) == 1
    assert any("20" in title for title in titles)


def test_selected_level_history_revision_and_catalog(client):
    bootstrap(client)
    uploaded = client.post(
        "/api/v1/imports",
        files={"file": ("ACCOUNTANCY  RANK LIST.xlsx", workbook("ACCOUNTANCY  RANK LIST.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    import_id = uploaded.json()["id"]
    patched = client.patch(
        f"/api/v1/imports/{import_id}",
        json={"defaults": {"branch": {"mode": "new", "value": "IAM Kochi"}}},
    )
    assert patched.status_code == 200, patched.text
    preview = client.get(f"/api/v1/imports/{import_id}").json()
    assert preview["sheets"][0]["branch_name"] == "IAM Kochi"
    assert preview["totals"]["students_to_create"] > 0
    history = client.get("/api/v1/imports")
    assert history.status_code == 200
    assert history.json()["items"][0]["id"] == import_id
    assert client.post(f"/api/v1/imports/{import_id}/commit").status_code == 200
    marksheet = client.get("/api/v1/marksheets").json()["items"][0]
    detail = client.get(f"/api/v1/marksheets/{marksheet['id']}").json()
    result_id = detail["results"][0]["id"]
    saved = client.patch(
        f"/api/v1/marksheets/{marksheet['id']}/results/{result_id}",
        json={"score": 1, "edit_version": detail["edit_version"]},
    )
    assert saved.status_code == 200, saved.text
    stale = client.patch(
        f"/api/v1/marksheets/{marksheet['id']}/results/{result_id}",
        json={"score": 2, "edit_version": detail["edit_version"]},
    )
    assert stale.status_code == 409
    catalog = client.get("/api/v1/catalog").json()
    branch = next(item for item in catalog["branches"] if item["name"] == "IAM Kochi")
    archived = client.patch(f"/api/v1/catalog/branch/{branch['id']}", json={"archived": True})
    assert archived.status_code == 200
    assert client.get("/api/v1/catalog").json()["branches"]
    students = [item for item in client.get("/api/v1/catalog").json()["students"] if not item["archived"]]
    preview_merge = client.post(
        "/api/v1/students/merge-preview",
        json={"source_id": students[0]["id"], "target_id": students[1]["id"]},
    )
    assert preview_merge.status_code == 200, preview_merge.text
    refused = client.post(
        "/api/v1/students/merge",
        json={"source_id": students[0]["id"], "target_id": students[1]["id"]},
    )
    assert refused.status_code == 422


def test_every_sample_sheet_can_be_previewed(client):
    bootstrap(client)
    expected = {
        "ACCOUNTANCY  RANK LIST.xlsx": 8,
        "ECONOMICS  RANK LIST -.xlsx": 5,
        "LAW .xlsx": 6,
        "QT.xlsx": 10,
    }
    seen = 0
    for filename, count in expected.items():
        uploaded = client.post(
            "/api/v1/imports",
            files={"file": (filename, workbook(filename), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert uploaded.status_code == 200, uploaded.text
        preview = client.get(f"/api/v1/imports/{uploaded.json()['id']}")
        assert preview.status_code == 200, preview.text
        body = preview.json()
        assert len(body["sheets"]) == count
        assert "planned" in body["totals"]
        assert client.get("/api/v1/catalog").json()["students"] == []
        seen += count
    assert seen == 29


def test_repeated_import_previews_counts_and_confirms_draft_updates(client):
    bootstrap(client)
    uploaded = client.post(
        "/api/v1/imports",
        files={"file": ("ACCOUNTANCY  RANK LIST.xlsx", workbook("ACCOUNTANCY  RANK LIST.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    import_id = uploaded.json()["id"]
    preview = client.get(f"/api/v1/imports/{import_id}").json()
    assert preview["totals"]["planned"]["results"]["insert"] > 0
    assert preview["totals"]["planned"]["results"]["update"] == 0
    assert client.get("/api/v1/catalog").json()["students"] == []
    committed = client.post(f"/api/v1/imports/{import_id}/commit")
    assert committed.status_code == 200, committed.text
    assert committed.json()["summary"]["counts"]["results"]["insert"] > 0
    before = len(client.get("/api/v1/marksheets").json()["items"])
    students_before = len(client.get("/api/v1/catalog").json()["students"])
    again = client.post(
        "/api/v1/imports",
        files={"file": ("ACCOUNTANCY  RANK LIST.xlsx", workbook("ACCOUNTANCY  RANK LIST.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    repeated = client.get(f"/api/v1/imports/{again.json()['id']}").json()
    assert repeated["totals"]["planned"]["results"]["insert"] == 0
    assert repeated["totals"]["planned"]["results"]["unchanged"] > 0
    assert repeated["totals"]["updates"] == 0
    second = client.post(f"/api/v1/imports/{again.json()['id']}/commit")
    assert second.status_code == 200, second.text
    assert second.json()["summary"]["counts"]["results"]["insert"] == 0
    assert len(client.get("/api/v1/marksheets").json()["items"]) == before
    assert len(client.get("/api/v1/catalog").json()["students"]) == students_before
    detail = client.get(f"/api/v1/marksheets/{client.get('/api/v1/marksheets').json()['items'][0]['id']}").json()
    target = next(item for item in detail["results"] if item["score"] not in (None, 1))
    changed = client.patch(
        f"/api/v1/marksheets/{detail['id']}/results/{target['id']}",
        json={"score": 1, "edit_version": detail["edit_version"]},
    )
    assert changed.status_code == 200, changed.text
    third = client.post(
        "/api/v1/imports",
        files={"file": ("ACCOUNTANCY  RANK LIST.xlsx", workbook("ACCOUNTANCY  RANK LIST.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    updated = client.get(f"/api/v1/imports/{third.json()['id']}").json()
    assert updated["totals"]["updates"] >= 1
    denied = client.post(f"/api/v1/imports/{third.json()['id']}/commit")
    assert denied.status_code == 422
    assert denied.json()["error"]["code"] == "import.confirm_updates"
    restored = client.post(f"/api/v1/imports/{third.json()['id']}/commit", json={"confirm_updates": True})
    assert restored.status_code == 200, restored.text
    assert restored.json()["summary"]["counts"]["results"]["update"] >= 1
    after = client.get(f"/api/v1/marksheets/{detail['id']}").json()
    assert next(item for item in after["results"] if item["id"] == target["id"])["score"] != 1


def test_published_score_can_be_corrected_from_the_preview_or_a_file(client):
    bootstrap(client)
    uploaded = client.post(
        "/api/v1/imports",
        files={"file": ("ACCOUNTANCY  RANK LIST.xlsx", workbook("ACCOUNTANCY  RANK LIST.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert client.post(f"/api/v1/imports/{uploaded.json()['id']}/commit").status_code == 200
    marksheets = client.get("/api/v1/marksheets").json()["items"]
    brs = next(item for item in marksheets if item["source_sheet"] == "BRS")
    assert client.post(f"/api/v1/marksheets/{brs['id']}/publish").status_code == 200
    detail = client.get(f"/api/v1/marksheets/{brs['id']}").json()
    target = next(item for item in detail["results"] if item["status"] == "scored" and item["score"] != 1)
    original = target["score"]
    corrected = client.post(
        f"/api/v1/marksheets/{brs['id']}/correct",
        json={"reason": "Temporary change", "edit_version": detail["edit_version"], "changes": [{"result_id": target["id"], "score": 1}]},
    )
    assert corrected.status_code == 200, corrected.text
    assert client.post(f"/api/v1/marksheets/{brs['id']}/publish").status_code == 200
    again = client.post(
        "/api/v1/imports",
        files={"file": ("ACCOUNTANCY  RANK LIST.xlsx", workbook("ACCOUNTANCY  RANK LIST.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    preview = client.get(f"/api/v1/imports/{again.json()['id']}").json()
    assert preview["ready"] is False
    assert any(item["code"] == "import.correction_needed" for item in preview["blockers"])
    assert client.post(f"/api/v1/imports/{again.json()['id']}/commit").status_code == 422
    problem = next(
        student
        for sheet in preview["sheets"] if sheet["name"] == "BRS"
        for group in sheet["groups"]
        for student in group["students"]
        if student.get("change") == "reject" and student["display_name"] == target["display_name"]
    )
    book = Workbook()
    grid = book.active
    grid.append(["Sheet", "Row", "Student", "Score", "Reason"])
    grid.append(["BRS", problem["row"], problem["display_name"], original, "Restore the marklist score"])
    buffer = BytesIO()
    book.save(buffer)
    applied = client.post(
        f"/api/v1/imports/{again.json()['id']}/corrections",
        files={"file": ("corrections.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["applied"]
    fixed = client.get(f"/api/v1/imports/{again.json()['id']}").json()
    assert fixed["ready"] is True
    assert fixed["totals"]["updates"] >= 1
    finished = client.post(f"/api/v1/imports/{again.json()['id']}/commit", json={"confirm_updates": True})
    assert finished.status_code == 200, finished.text
    pending = client.get(f"/api/v1/marksheets/{brs['id']}").json()
    assert pending["awaiting_approval"] is True
    assert next(item for item in pending["results"] if item["display_name"] == target["display_name"])["score"] == original
    assert client.post(f"/api/v1/marksheets/{brs['id']}/publish").status_code == 200
    restored = client.get(f"/api/v1/marksheets/{brs['id']}").json()
    assert next(item for item in restored["results"] if item["display_name"] == target["display_name"])["score"] == original


def test_modernization_acceptance_covers_preview_counts_cancel_and_scope(client):
    bootstrap(client)
    uploaded = client.post(
        "/api/v1/imports",
        files={"file": ("QT.xlsx", workbook("QT.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    import_id = uploaded.json()["id"]
    preview = client.get(f"/api/v1/imports/{import_id}").json()
    assert len(preview["sheets"]) == 10
    assert preview["ready"] is False
    assert any(len(sheet["batches"]) > 1 for sheet in preview["sheets"])
    assert client.get("/api/v1/catalog").json()["students"] == []
    blocked = client.post(f"/api/v1/imports/{import_id}/commit")
    assert blocked.status_code == 422
    assert client.get("/api/v1/catalog").json()["students"] == []
    cancelled = client.post(f"/api/v1/imports/{import_id}/cancel")
    assert cancelled.status_code == 200
    assert client.post(f"/api/v1/imports/{import_id}/commit").status_code == 422
    assert client.get("/api/v1/imports").json()["items"][0]["state"] == "cancelled"
    assert client.get("/api/v1/catalog").json()["students"] == []

    retry = client.post(
        "/api/v1/imports",
        files={"file": ("QT.xlsx", workbook("QT.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    retry_id = retry.json()["id"]
    ready = client.get(f"/api/v1/imports/{retry_id}").json()
    patched = client.patch(f"/api/v1/imports/{retry_id}", json=_resolve(ready))
    assert patched.json()["ready"] is True
    planned = client.get(f"/api/v1/imports/{retry_id}").json()["totals"]["planned"]["results"]
    committed = client.post(f"/api/v1/imports/{retry_id}/commit")
    assert committed.status_code == 200, committed.text
    actual = committed.json()["summary"]["counts"]["results"]
    assert actual["insert"] == planned["insert"]
    assert actual["update"] == planned["update"] == 0
    marksheets = len(client.get("/api/v1/marksheets").json()["items"])
    students = len(client.get("/api/v1/catalog").json()["students"])
    again = client.post(
        "/api/v1/imports",
        files={"file": ("QT.xlsx", workbook("QT.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    repeated = client.get(f"/api/v1/imports/{again.json()['id']}").json()
    if not repeated["ready"]:
        client.patch(f"/api/v1/imports/{again.json()['id']}", json=_resolve(repeated))
        repeated = client.get(f"/api/v1/imports/{again.json()['id']}").json()
    assert repeated["totals"]["planned"]["results"]["insert"] == 0
    second = client.post(f"/api/v1/imports/{again.json()['id']}/commit", json={"confirm_updates": True})
    assert second.status_code == 200, second.text
    assert second.json()["summary"]["counts"]["results"]["insert"] == 0
    assert len(client.get("/api/v1/marksheets").json()["items"]) == marksheets
    assert len(client.get("/api/v1/catalog").json()["students"]) == students

    created = client.post(
        "/api/v1/users",
        json={
            "name": "Viewer",
            "email": "viewer@iam.test",
            "password": "correct-horse",
            "role": "viewer",
            "scope": {},
            "acknowledge_scope": True,
        },
    )
    assert created.status_code == 200, created.text
    assert client.post("/api/v1/auth/logout").status_code == 200
    signed_in = client.post("/api/v1/auth/login", json={"email": "viewer@iam.test", "password": "correct-horse"})
    assert signed_in.status_code == 200, signed_in.text
    forbidden = client.post(
        "/api/v1/imports",
        files={"file": ("QT.xlsx", workbook("QT.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert forbidden.status_code == 403
    assert client.post(f"/api/v1/imports/{retry_id}/commit").status_code == 403


def test_exam_date_can_be_changed_after_publish(client):
    bootstrap(client)
    database = sync_db(client)
    institute_id = database.institutes.find_one()["_id"]
    branch = client.post("/api/v1/branches", json={"name": "Tirur"})
    course = client.post("/api/v1/courses", json={"name": "CA Foundation"})
    assert client.post(f"/api/v1/branches/{branch.json()['id']}/courses", json={"course_id": course.json()["id"]}).status_code == 200
    batch = client.post(
        f"/api/v1/branches/{branch.json()['id']}/batches",
        json={"course_id": course.json()["id"], "name": "September 2026"},
    )
    subject = client.post(f"/api/v1/courses/{course.json()['id']}/subjects", json={"name": "Accounting"})
    paper = client.post(f"/api/v1/subjects/{subject.json()['id']}/items", json={"kind": "paper", "name": "Paper 1"})
    assert batch.status_code == subject.status_code == paper.status_code == 200
    student_id = str(ObjectId())
    database.students.insert_one({
        "_id": student_id,
        "institute_id": institute_id,
        "display_name": "Meera Nair",
        "student_code": "IAM-000099",
        "name_key": "meera nair",
    })
    database.enrollments.insert_one({
        "_id": str(ObjectId()),
        "institute_id": institute_id,
        "student_id": student_id,
        "branch_id": branch.json()["id"],
        "course_id": course.json()["id"],
        "batch_id": batch.json()["id"],
    })
    root_item = next(
        item["id"] for item in client.get(f"/api/v1/courses/{course.json()['id']}/syllabus").json()["items"] if item["title"] == "Accounting"
    )
    assert client.post(f"/api/v1/courses/{course.json()['id']}/syllabus/publish").status_code == 200
    exam = client.post(
        "/api/v1/exams",
        json={
            "title": "Unit 1",
            "exam_date": "2026-10-01",
            "maximum": 20,
            "subject_id": subject.json()["id"],
            "syllabus_item_ids": [root_item],
            "batch_ids": [batch.json()["id"]],
        },
    )
    assert exam.status_code == 200, exam.text
    sheet_id = exam.json()["marksheet_id"]
    exam_id = exam.json()["id"]
    detail = client.get(f"/api/v1/marksheets/{sheet_id}").json()
    result = next(row for row in detail["results"] if row.get("student_code") == "IAM-000099" or row.get("display_name") == "Meera Nair")
    assert client.patch(
        f"/api/v1/marksheets/{sheet_id}/results/{result['id']}",
        json={"student_id": student_id, "status": "scored", "score": 16, "edit_version": detail["edit_version"]},
    ).status_code == 200
    assert client.post(f"/api/v1/marksheets/{sheet_id}/publish").status_code == 200

    moved = client.patch(f"/api/v1/exams/{exam_id}", json={"exam_date": "2026-10-15"})
    assert moved.status_code == 200, moved.text
    assert moved.json()["exam_date"] == "2026-10-15"
    detail = client.get(f"/api/v1/marksheets/{sheet_id}").json()
    assert detail["status"] == "published"
    assert detail["exam_date"] == "2026-10-15"
    assert database.exams.find_one({"_id": exam_id})["exam_date"] == "2026-10-15"
    assert database.assessments.find_one({"_id": database.marksheets.find_one({"_id": sheet_id})["assessment_id"]})["exam_date"] == "2026-10-15"
    assert all(row["exam_date"] == "2026-10-15" for row in database.results.find({"marksheet_id": sheet_id}))

    again = client.patch(f"/api/v1/marksheets/{sheet_id}", json={"exam_date": "2026-10-20"})
    assert again.status_code == 200, again.text
    assert again.json()["exam_date"] == "2026-10-20"
    assert database.exams.find_one({"_id": exam_id})["exam_date"] == "2026-10-20"
