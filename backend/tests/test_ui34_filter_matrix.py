"""UI-34 filter/sort matrix coverage for register list APIs."""

from uuid import uuid4

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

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


def _seed_catalog(client):
    bootstrap(client)
    database = sync_db(client)
    institute_id = database.institutes.find_one()["_id"]
    branch, course, batch, other_batch, subject, other_subject, paper = (str(ObjectId()) for _ in range(7))
    offering = str(ObjectId())
    database.branches.insert_one({"_id": branch, "institute_id": institute_id, "name": "Tirur", "name_key": "tirur"})
    database.courses.insert_one({"_id": course, "institute_id": institute_id, "name": "Foundation", "name_key": "foundation"})
    database.offerings.insert_one({"_id": offering, "institute_id": institute_id, "branch_id": branch, "course_id": course})
    database.batches.insert_many(
        [
            {
                "_id": batch,
                "institute_id": institute_id,
                "branch_id": branch,
                "course_id": course,
                "name": "September 2026",
                "name_key": "september 2026",
                "offering_id": offering,
                "session_key": "2026-09",
            },
            {
                "_id": other_batch,
                "institute_id": institute_id,
                "branch_id": branch,
                "course_id": course,
                "name": "January 2027",
                "name_key": "january 2027",
                "offering_id": offering,
                "session_key": "2027-01",
            },
        ]
    )
    database.subjects.insert_many(
        [
            {"_id": subject, "institute_id": institute_id, "course_id": course, "name": "Accounting", "name_key": "accounting"},
            {"_id": other_subject, "institute_id": institute_id, "course_id": course, "name": "Law", "name_key": "law"},
        ]
    )
    database.papers.insert_one({"_id": paper, "institute_id": institute_id, "subject_id": subject, "number": 1, "name": "Paper 1"})
    return database, institute_id, branch, course, batch, other_batch, subject, other_subject, paper


def _create_sheet(client, *, title, branch, course, batch, subject, paper, exam_type, exam_date, attempt="original", maximum=20):
    created = client.post(
        "/api/v1/marksheets",
        json={
            "title": title,
            "branch_id": branch,
            "course_id": course,
            "batch_id": batch,
            "subject_id": subject,
            "paper_id": paper,
            "exam_type": exam_type,
            "maximum": maximum,
            "exam_date": exam_date,
            "attempt": attempt,
        },
    )
    assert created.status_code == 200, created.text
    return created.json()["id"]


def test_marksheet_list_filters_sort_and_pagination(client):
    database, _institute, branch, course, batch, other_batch, subject, other_subject, paper = _seed_catalog(client)
    unit_a = _create_sheet(
        client,
        title="Alpha unit",
        branch=branch,
        course=course,
        batch=batch,
        subject=subject,
        paper=paper,
        exam_type="unit",
        exam_date="2026-09-10",
    )
    unit_b = _create_sheet(
        client,
        title="Beta unit",
        branch=branch,
        course=course,
        batch=batch,
        subject=subject,
        paper=paper,
        exam_type="unit",
        exam_date="2026-09-20",
    )
    chapter = _create_sheet(
        client,
        title="Chapter paper",
        branch=branch,
        course=course,
        batch=other_batch,
        subject=other_subject,
        paper=paper,
        exam_type="chapter",
        exam_date="2026-10-05",
    )
    assert client.post(f"/api/v1/marksheets/{unit_a}/publish").status_code == 200

    by_type = client.get("/api/v1/marksheets", params={"exam_type": "unit", "page": 1, "page_size": 8})
    assert by_type.status_code == 200, by_type.text
    assert {item["id"] for item in by_type.json()["items"]} == {unit_a, unit_b}

    by_status = client.get("/api/v1/marksheets", params={"status": "published", "page": 1})
    assert {item["id"] for item in by_status.json()["items"]} == {unit_a}

    by_subject = client.get("/api/v1/marksheets", params={"subject_id": subject, "page": 1})
    assert {item["id"] for item in by_subject.json()["items"]} == {unit_a, unit_b}

    by_batch = client.get("/api/v1/marksheets", params={"batch_id": other_batch, "page": 1})
    assert {item["id"] for item in by_batch.json()["items"]} == {chapter}

    by_dates = client.get(
        "/api/v1/marksheets",
        params={"exam_date_from": "2026-09-15", "exam_date_to": "2026-09-30", "page": 1},
    )
    assert {item["id"] for item in by_dates.json()["items"]} == {unit_b}

    by_search = client.get("/api/v1/marksheets", params={"q": "Chapter", "page": 1})
    assert {item["id"] for item in by_search.json()["items"]} == {chapter}

    by_title = client.get("/api/v1/marksheets", params={"sort": "title", "page": 1, "page_size": 8})
    titles = [item["title"] for item in by_title.json()["items"]]
    assert titles == sorted(titles, key=str.casefold)

    by_date = client.get("/api/v1/marksheets", params={"sort": "exam_date", "page": 1, "page_size": 8})
    dates = [item.get("exam_date") or "" for item in by_date.json()["items"]]
    assert dates == sorted(dates)

    page_one = client.get("/api/v1/marksheets", params={"page": 1, "page_size": 2, "sort": "title"})
    assert page_one.status_code == 200, page_one.text
    assert page_one.json()["total"] == 3
    assert len(page_one.json()["items"]) == 2
    page_two = client.get("/api/v1/marksheets", params={"page": 2, "page_size": 2, "sort": "title"})
    assert len(page_two.json()["items"]) == 1
    assert {item["id"] for item in page_one.json()["items"]} | {item["id"] for item in page_two.json()["items"]} == {
        unit_a,
        unit_b,
        chapter,
    }

    empty = client.get("/api/v1/marksheets", params={"exam_type": "chapter", "subject_id": subject, "page": 1})
    assert empty.json()["total"] == 0
    assert empty.json()["items"] == []

    # Keep local DB reference used so fixture teardown stays consistent with other suites.
    assert database.marksheets.count_documents({}) >= 3


def test_student_sort_ties_null_performance_and_code_direction(client):
    database, institute_id, branch, course, batch, _other_batch, subject, _other_subject, paper = _seed_catalog(client)
    alpha, beta, gamma = (str(ObjectId()) for _ in range(3))
    database.students.insert_many(
        [
            {"_id": alpha, "institute_id": institute_id, "display_name": "ALPHA TIE", "student_code": "IAM-000301", "name_key": "alpha tie"},
            {"_id": beta, "institute_id": institute_id, "display_name": "BETA TIE", "student_code": "IAM-000302", "name_key": "beta tie"},
            {"_id": gamma, "institute_id": institute_id, "display_name": "GAMMA NONE", "student_code": "IAM-000300", "name_key": "gamma none"},
        ]
    )
    database.enrollments.insert_many(
        [
            {"_id": str(ObjectId()), "institute_id": institute_id, "student_id": alpha, "branch_id": branch, "course_id": course, "batch_id": batch},
            {"_id": str(ObjectId()), "institute_id": institute_id, "student_id": beta, "branch_id": branch, "course_id": course, "batch_id": batch},
            {"_id": str(ObjectId()), "institute_id": institute_id, "student_id": gamma, "branch_id": branch, "course_id": course, "batch_id": batch},
        ]
    )
    sheet = _create_sheet(
        client,
        title="Tie sheet",
        branch=branch,
        course=course,
        batch=batch,
        subject=subject,
        paper=paper,
        exam_type="unit",
        exam_date="2026-09-12",
    )
    assert client.post(f"/api/v1/marksheets/{sheet}/results", json={"student_id": alpha, "status": "scored", "score": 18}).status_code == 200
    assert client.post(f"/api/v1/marksheets/{sheet}/results", json={"student_id": beta, "status": "scored", "score": 18}).status_code == 200
    assert client.post(f"/api/v1/marksheets/{sheet}/publish").status_code == 200

    by_code = client.get("/api/v1/students", params={"page": 1, "sort": "code", "direction": "asc", "batch_id": batch})
    assert by_code.status_code == 200, by_code.text
    codes = [item["student_code"] for item in by_code.json()["items"]]
    assert codes == sorted(codes)

    by_code_desc = client.get("/api/v1/students", params={"page": 1, "sort": "code", "direction": "desc", "batch_id": batch})
    assert [item["student_code"] for item in by_code_desc.json()["items"]] == list(reversed(codes))

    by_pct = client.get("/api/v1/students", params={"page": 1, "sort": "percentage", "batch_id": batch})
    assert by_pct.status_code == 200, by_pct.text
    rows = by_pct.json()["items"]
    scored = [item for item in rows if (item.get("performance") or {}).get("percentage") is not None]
    unscored = [item for item in rows if (item.get("performance") or {}).get("percentage") is None]
    assert {item["id"] for item in scored} == {alpha, beta}
    assert {item["id"] for item in unscored} == {gamma}
    assert scored[0]["performance"]["percentage"] == scored[1]["performance"]["percentage"] == 90


def test_student_sort_by_exam_kind_high_and_low(client):
    database, institute_id, branch, course, batch, _other_batch, subject, _other_subject, paper = _seed_catalog(client)
    high, low, missing = (str(ObjectId()) for _ in range(3))
    database.students.insert_many(
        [
            {"_id": high, "institute_id": institute_id, "display_name": "HIGH UNIT", "student_code": "IAM-000401", "name_key": "high unit"},
            {"_id": low, "institute_id": institute_id, "display_name": "LOW UNIT", "student_code": "IAM-000402", "name_key": "low unit"},
            {"_id": missing, "institute_id": institute_id, "display_name": "MISSING UNIT", "student_code": "IAM-000400", "name_key": "missing unit"},
        ]
    )
    database.enrollments.insert_many(
        [
            {"_id": str(ObjectId()), "institute_id": institute_id, "student_id": high, "branch_id": branch, "course_id": course, "batch_id": batch},
            {"_id": str(ObjectId()), "institute_id": institute_id, "student_id": low, "branch_id": branch, "course_id": course, "batch_id": batch},
            {"_id": str(ObjectId()), "institute_id": institute_id, "student_id": missing, "branch_id": branch, "course_id": course, "batch_id": batch},
        ]
    )
    unit_sheet = _create_sheet(
        client,
        title="Unit ranking",
        branch=branch,
        course=course,
        batch=batch,
        subject=subject,
        paper=paper,
        exam_type="unit",
        exam_date="2026-09-14",
    )
    chapter_sheet = _create_sheet(
        client,
        title="Chapter only",
        branch=branch,
        course=course,
        batch=batch,
        subject=subject,
        paper=paper,
        exam_type="chapter",
        exam_date="2026-09-15",
    )
    database.marksheets.update_one({"_id": unit_sheet}, {"$set": {"exam_kind": "unit-test"}})
    database.marksheets.update_one({"_id": chapter_sheet}, {"$set": {"exam_kind": "chapter-test"}})
    assert client.post(f"/api/v1/marksheets/{unit_sheet}/results", json={"student_id": high, "status": "scored", "score": 18}).status_code == 200
    assert client.post(f"/api/v1/marksheets/{unit_sheet}/results", json={"student_id": low, "status": "scored", "score": 8}).status_code == 200
    assert client.post(f"/api/v1/marksheets/{chapter_sheet}/results", json={"student_id": missing, "status": "scored", "score": 20}).status_code == 200
    assert client.post(f"/api/v1/marksheets/{unit_sheet}/publish").status_code == 200
    assert client.post(f"/api/v1/marksheets/{chapter_sheet}/publish").status_code == 200

    high_to_low = client.get(
        "/api/v1/students",
        params={"page": 1, "sort": "exam:unit-test", "direction": "desc", "batch_id": batch},
    )
    assert high_to_low.status_code == 200, high_to_low.text
    assert [item["id"] for item in high_to_low.json()["items"]] == [high, low, missing]

    low_to_high = client.get(
        "/api/v1/students",
        params={"page": 1, "sort": "exam:unit-test", "direction": "asc", "batch_id": batch},
    )
    assert low_to_high.status_code == 200, low_to_high.text
    assert [item["id"] for item in low_to_high.json()["items"]] == [low, high, missing]


def test_institute_accent_round_trip(client):
    bootstrap(client)
    cleared = client.patch("/api/v1/institute", json={"accent": None})
    assert cleared.status_code == 200, cleared.text
    assert cleared.json().get("accent") in (None, "")

    bad = client.patch("/api/v1/institute", json={"accent": "teal"})
    assert bad.status_code == 422

    saved = client.patch("/api/v1/institute", json={"accent": "#0F6E6B"})
    assert saved.status_code == 200, saved.text
    assert saved.json()["accent"] == "#0f6e6b"

    session = client.get("/api/v1/auth/session")
    assert session.status_code == 200, session.text
    assert session.json()["institute"]["accent"] == "#0f6e6b"
