from __future__ import annotations

from io import BytesIO
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.errors import AppError
from app.main import create_app
from app.scholarships.importing import (
    MAX_ROWS,
    assign_ranks_to_rows,
    build_rows_from_raw,
    inspect_workbook,
    inspect_workbook_sheets,
    revalidate_row,
)
from app.scholarships.marksheet import caption_for, default_caption, render_marksheet
from app.scholarships.routes import _valid_phone
from app.scholarships.scoring import score_entry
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


def _sheet(rows: list[list], headers: list[str] | None = None) -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.append(headers or ["Name", "Roll Number", "Mobile", "Class", "Stream", "Subject Marks", "GK Marks"])
    for row in rows:
        sheet.append(row)
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _multi_sheet(sheets: list[tuple[str, list[str] | None, list[list]]]) -> bytes:
    book = Workbook()
    book.remove(book.active)
    for name, headers, rows in sheets:
        sheet = book.create_sheet(name)
        sheet.append(headers or ["Name", "Roll Number", "Mobile", "Class", "Stream", "Subject Marks", "GK Marks"])
        for row in rows:
            sheet.append(row)
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def test_render_marksheet_jpeg():
    from pathlib import Path

    from PIL import Image
    from io import BytesIO

    payload = render_marksheet(
        name="Sample Student",
        roll_number="R001",
        school_name="GHSS Tirur",
        stream="commerce",
        class_label="+2",
        subject_marks=72,
        gk_marks=18,
        qualified=True,
    )
    assert payload[:2] == b"\xff\xd8"
    assert len(payload) > 10_000
    assets = Path(__file__).resolve().parents[1] / "app" / "scholarships" / "assets"
    assert (assets / "scholarship_marksheet_blank.jpg").exists()
    assert (assets / "scholarship_marksheet_fail_blank.jpg").exists()
    # No rank drawn — gap above MARK LIST stays clean.
    image = Image.open(BytesIO(payload))
    gap = image.crop((220, 458, 480, 478))
    dark = sum(1 for px in gap.getdata() if sum(px) < 400)
    assert dark < 40

    empty_roll = render_marksheet(
        name="Aisha",
        roll_number="",
        school_name="GHSS",
        stream="science",
        class_label="12",
        subject_marks=70,
        gk_marks=10,
        qualified=True,
    )
    assert empty_roll[:2] == b"\xff\xd8"

    fail = render_marksheet(
        name="Bilal",
        roll_number="R2",
        school_name="GHSS",
        stream="commerce",
        class_label="12",
        subject_marks=40,
        gk_marks=5,
        qualified=False,
    )
    assert fail[:2] == b"\xff\xd8"
    assert len(fail) > 10_000


def test_default_caption_includes_name():
    text = default_caption("Aisha")
    assert "Aisha" in text
    assert "9747" in text
    assert "eligible" in text.casefold()


def test_caption_for_qualified_and_not():
    yes = caption_for("Aisha", qualified=True)
    no = caption_for("Bilal", qualified=False)
    assert "eligible" in yes.casefold()
    assert "haven't qualified" in no.casefold()
    assert "Keep going" in no


def test_score_entry_moderation_and_threshold():
    from app.scholarships.scoring import split_moderation

    # Cycle rule with subject=4, GK=2.
    assert split_moderation(2, 4, 2) == (0, 2)
    assert split_moderation(4, 4, 2) == (4, 0)
    assert split_moderation(6, 4, 2) == (4, 2)
    assert split_moderation(8, 4, 2) == (4, 4)
    assert split_moderation(10, 4, 2) == (8, 2)
    assert split_moderation(12, 4, 2) == (8, 4)

    exam = {
        "subject_max": 80,
        "gk_max": 20,
        "subject_mark_per_question": 4,
        "gk_mark_per_question": 2,
        "qualification_percent": 60,
    }
    scored = score_entry(78, 18, exam, marks_mode="components", moderation=8)
    assert scored["subject_moderation_share"] == 4
    assert scored["gk_moderation_share"] == 4
    assert scored["moderated_subject"] == 80  # clamped 78+4
    assert scored["moderated_gk"] == 20  # clamped 18+4
    assert scored["total_marks"] == 100
    assert scored["percentage"] == 100
    assert scored["qualified"] is True

    edge_pass = score_entry(48, 10, exam, marks_mode="components", moderation=0)
    assert edge_pass["total_marks"] == 58
    assert edge_pass["percentage"] == 58
    assert edge_pass["qualified"] is False

    edge_qualify = score_entry(48, 12, exam, marks_mode="components", moderation=0)
    assert edge_qualify["percentage"] == 60
    assert edge_qualify["qualified"] is True

    # Excel-style: 60+18 with moderation 4 → all 4 to subject → 64+18 = 82
    sayed = score_entry(60, 18, exam, marks_mode="components", moderation=4)
    assert sayed["subject_moderation_share"] == 4
    assert sayed["gk_moderation_share"] == 0
    assert sayed["moderated_subject"] == 64
    assert sayed["moderated_gk"] == 18
    assert sayed["total_marks"] == 82

    total_only = score_entry(0, 0, exam, marks_mode="total", raw_total=55)
    assert total_only["moderated_subject"] == 0
    assert total_only["moderated_gk"] == 0
    assert total_only["total_marks"] == 55
    assert total_only["qualified"] is False


def test_valid_phone_accepts_indian_mobile():
    assert _valid_phone("9876543210")
    assert _valid_phone("+91 98765 43210")


def test_valid_phone_rejects_placeholder_digits():
    with pytest.raises(AppError):
        _valid_phone("00000000")
    with pytest.raises(AppError):
        _valid_phone("12345")


def test_inspect_workbook_suggests_mapping_without_school_column():
    payload = _sheet(
        [
            ["Aisha", "R1", "9876543210", "+2", "Arts", 70, 18],
            ["Bilal", "R2", "", "", "Commerce", 70, 5],
        ]
    )
    inspected = inspect_workbook(payload)
    assert inspected["suggested_mapping"]["name"] == 0
    assert "school_name" not in inspected["suggested_mapping"]
    assert len(inspected["raw_rows"]) == 2


def test_inspect_skips_title_row_and_maps_mark_column():
    payload = _sheet(
        [
            ["SL.NO.", "NAME", "MARK", "SCHOLARSHIP"],
            [1, "Aisha", 90, "QUALIFIED"],
            [2, "Bilal", 40, "-"],
        ],
        headers=["IAM TIRUR TALENT SEARCH & SCHOLARSHIP EXAM RESULT-2026", None, None, None],
    )
    inspected = inspect_workbook(payload)
    assert inspected["header_row"] == 2
    assert inspected["suggested_mapping"]["name"] == 1
    assert inspected["suggested_mapping"]["total_marks"] == 2
    assert inspected["status_column_index"] == 3
    assert inspected["raw_rows"][0]["included"] is True
    assert inspected["raw_rows"][1]["included"] is True
    rows = build_rows_from_raw(
        raw_rows=inspected["raw_rows"],
        mapping=inspected["suggested_mapping"],
        defaults={"school_name": "SNMHSS", "class_label": "12", "stream": "commerce"},
    )
    assert rows[0]["total_marks"] == 90
    assert rows[0]["issues"] == []
    assert rows[0]["marks_mode"] == "total"
    assert rows[1]["included"] is True
    assert rows[1]["total_marks"] == 40


def test_inspect_maps_two_row_subject_gk_mark_headers():
    """School sheets often merge SUBJECT/GK over Correct Answer + Mark columns."""
    book = Workbook()
    sheet = book.active
    sheet.append([None, "NAME", "SUBJECT(4 Marks)", None, "GK (2 Marks)", None, "TOTAL", "MODERATION", "TOTAL"])
    sheet.append(["SL.NO", None, "Correct Answer", "Mark", "Correct Answer", "Mark", None, None, None])
    sheet.append([1, "MUHAMMED ISHAK T", 18, 72, 9, 18, 90, None, 90])
    sheet.append([2, "SAYED AHAMMED", 15, 60, 9, 18, 78, 4, 82])
    sheet.append([3, None, 8, 32, 8, 16, 48, 8, 56])  # missing name — still imported for review
    buffer = BytesIO()
    book.save(buffer)
    payload = buffer.getvalue()

    inspected = inspect_workbook_sheets(payload)["sheets"][0]
    mapping = inspected["suggested_mapping"]
    assert inspected["header_row"] == 1
    assert mapping["name"] == 1
    assert mapping["subject_correct"] == 2
    assert mapping["subject_marks"] == 3  # Mark under SUBJECT, not Correct Answer
    assert mapping["gk_correct"] == 4
    assert mapping["gk_marks"] == 5  # Mark under GK
    assert mapping["moderation"] == 7
    assert mapping["total_marks"] == 8  # final TOTAL after moderation
    assert inspected["mark_weights"] == {"subject": 4, "gk": 2}
    assert len(inspected["raw_rows"]) == 3
    assert inspected["raw_rows"][0]["source_row"] == 3
    assert inspected["raw_rows"][0]["cells"][3] == "72"

    labels = {header["index"]: header["label"] for header in inspected["headers"]}
    assert "Correct Answer" in labels[2]
    assert labels[3].endswith("Mark")

    rows = build_rows_from_raw(
        raw_rows=inspected["raw_rows"],
        mapping=mapping,
        defaults={"school_name": "SNM HSS PARAPPANANGADI", "class_label": "", "stream": ""},
        subject_mark_per_question=4,
        gk_mark_per_question=2,
    )
    assert rows[0]["name"] == "MUHAMMED ISHAK T"
    assert rows[0]["subject_marks"] == 72
    assert rows[0]["gk_marks"] == 18
    assert rows[0]["subject_correct"] == 18
    assert rows[0]["gk_correct"] == 9
    assert rows[0]["moderation"] == 0
    assert rows[0]["total_marks"] == 90
    assert rows[0]["sheet_total"] == 90
    assert rows[0]["marks_mode"] == "components"
    assert rows[0]["issues"] == []
    assert rows[1]["subject_marks"] == 60
    assert rows[1]["gk_marks"] == 18
    assert rows[1]["moderation"] == 4
    assert rows[1]["subject_moderation_share"] == 4
    assert rows[1]["gk_moderation_share"] == 0
    assert rows[1]["moderated_subject"] == 64
    assert rows[1]["moderated_gk"] == 18
    assert rows[1]["total_marks"] == 82
    assert rows[1]["sheet_total"] == 82
    assert rows[2]["name"] == ""
    assert rows[2]["moderation"] == 8
    assert rows[2]["total_marks"] == 56
    assert any(issue["field"] == "name" for issue in rows[2]["issues"])


def test_build_rows_applies_school_default_and_nullable_fields():
    inspected = inspect_workbook(
        _sheet(
            [
                ["Aisha", "R1", "9876543210", "", "Arts", 70, 18],
                ["Bilal", "", "", "", "Commerce", 70, 5],
            ]
        )
    )
    rows = build_rows_from_raw(
        raw_rows=inspected["raw_rows"],
        mapping=inspected["suggested_mapping"],
        defaults={"school_name": "GHSS Tirur", "class_label": "+2", "stream": ""},
    )
    assert rows[0]["school_name"] == "GHSS Tirur"
    assert rows[0]["class_label"] == "+2"
    assert any(issue["field"] == "stream" for issue in rows[0]["issues"])
    assert rows[1]["roll_number"] == ""
    assert rows[1]["issues"] == []
    assert rows[0]["rank"] == 1
    assert rows[1]["rank"] == 2


def test_inspect_rejects_row_cap():
    rows = [["Student %s" % index, f"R{index}", "", "", "Commerce", 50, 10] for index in range(MAX_ROWS + 1)]
    with pytest.raises(AppError) as raised:
        inspect_workbook(_sheet(rows))
    assert raised.value.code == "scholarship.too_many_rows"


def test_inspect_workbook_sheets_returns_each_sheet_with_sample():
    payload = _multi_sheet(
        [
            (
                "Sheet1",
                ["SL.NO.", "NAME", "CONTACT NO.", "MARK", "SCHOLARSHIP"],
                [[1, "Aisha", "9876543210", 90, "QUALIFIED"], [2, "Bilal", "", 40, "-"]],
            ),
            (
                "SCHOOL COPY",
                ["NAME", "MARK", "SCHOLARSHIP"],
                [["Cara", 80, "QUALIFIED"], ["Dana", 50, "-"]],
            ),
        ]
    )
    inspected = inspect_workbook_sheets(payload)
    assert len(inspected["sheets"]) == 2
    first, second = inspected["sheets"]
    assert first["name"] == "Sheet1"
    assert first["suggested_mapping"]["phone"] == 2
    assert first["suggested_mapping"]["total_marks"] == 3
    assert len(first["sample_rows"]) == 2
    assert first["sample_rows"][1]["included"] is True
    assert second["name"] == "SCHOOL COPY"
    assert second["suggested_mapping"]["name"] == 0
    assert second["raw_rows"][1]["included"] is True


def test_competition_rank_ties():
    ranked = assign_ranks_to_rows(
        [
            {"name_key": "a", "total_marks": 90},
            {"name_key": "b", "total_marks": 90},
            {"name_key": "c", "total_marks": 80},
        ]
    )
    assert ranked[0]["rank"] == 1
    assert ranked[1]["rank"] == 1
    assert ranked[2]["rank"] == 3


def test_revalidate_row_allows_empty_class_and_stream():
    fixed = revalidate_row(
        {
            "id": "1",
            "included": True,
            "name": "Aisha",
            "roll_number": "",
            "school_name": "GHSS",
            "stream": "",
            "class_label": "",
            "subject_marks": 70,
            "gk_marks": 18,
            "phone": "",
        }
    )
    assert fixed["issues"] == []
    assert fixed["total_marks"] == 88


def test_import_wizard_mapping_commit_publish_and_send_gate(client):
    bootstrap(client)
    exam = client.post(
        "/api/v1/scholarship-exams",
        json={"title": "Talent Search", "exam_date": "2026-04-12", "notes": ""},
    )
    assert exam.status_code == 200, exam.text
    assert exam.json()["qualification_percent"] == 60
    assert exam.json()["subject_mark_per_question"] == 4
    assert exam.json()["gk_mark_per_question"] == 2
    exam_id = exam.json()["id"]

    uploaded = client.post(
        f"/api/v1/scholarship-exams/{exam_id}/imports",
        files={
            "file": (
                "marks.xlsx",
                _sheet(
                    [
                        ["Aisha", "R1", "9876543210", "", "Commerce", 70, 15],
                        ["Broken", "R2", "", "", "Arts", 70, 15],
                        ["Cara", "R3", "", "", "Science", 60, 10],
                    ]
                ),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert uploaded.status_code == 200, uploaded.text
    draft = uploaded.json()
    assert draft["state"] == "needs_setup"
    assert len(draft["sheets"]) == 1
    import_id = draft["id"]
    sheet = draft["sheets"][0]

    setup = client.patch(
        f"/api/v1/scholarship-imports/{import_id}",
        json={
            "sheets": [
                {
                    "id": sheet["id"],
                    "column_mapping": sheet["column_mapping"],
                    "defaults": {
                        "school_name": "GHSS Tirur",
                        "exam_date": "2026-04-20",
                        "class_label": "+2",
                        "stream": "",
                    },
                }
            ]
        },
    )
    assert setup.status_code == 200, setup.text
    assert setup.json()["state"] == "needs_review"
    assert setup.json()["sheets"][0]["defaults"]["school_name"] == "GHSS Tirur"
    broken = next(row for row in setup.json()["rows"] if row["name"] == "Broken")
    cara = next(row for row in setup.json()["rows"] if row["name"] == "Cara")

    patched = client.patch(
        f"/api/v1/scholarship-imports/{import_id}",
        json={"rows": [{"id": broken["id"], "included": False}, {"id": cara["id"], "gk_marks": 12}]},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["invalid_count"] == 0

    committed = client.post(f"/api/v1/scholarship-imports/{import_id}/commit")
    assert committed.status_code == 200, committed.text
    assert committed.json()["created"] == 2

    exam_after = client.get(f"/api/v1/scholarship-exams/{exam_id}").json()
    assert exam_after["exam_date"] == "2026-04-20"

    entries = client.get(f"/api/v1/scholarship-exams/{exam_id}/entries").json()["items"]
    assert len(entries) == 2
    assert all(item["status"] == "draft" for item in entries)
    assert {item["school_name"] for item in entries} == {"GHSS Tirur"}
    aisha = next(item for item in entries if item["name"] == "Aisha")
    assert aisha["phone"] == "9876543210"
    assert aisha["rank"] == 1
    assert aisha["percentage"] == 85
    assert aisha["qualified"] is True
    assert aisha["moderated_subject"] == 70
    cara_entry = next(item for item in entries if item["name"] == "Cara")
    assert cara_entry["percentage"] == 72
    assert cara_entry["qualified"] is True

    settings = client.patch(
        f"/api/v1/scholarship-exams/{exam_id}",
        json={"qualification_percent": 80},
    )
    assert settings.status_code == 200, settings.text
    assert settings.json()["qualification_percent"] == 80

    moderated = client.patch(
        f"/api/v1/scholarship-entries/{aisha['id']}",
        json={"moderation": 6},
    )
    assert moderated.status_code == 200, moderated.text
    assert moderated.json()["moderation"] == 6
    assert moderated.json()["subject_moderation_share"] == 4
    assert moderated.json()["gk_moderation_share"] == 2
    assert moderated.json()["moderated_subject"] == 74
    assert moderated.json()["moderated_gk"] == 17
    assert moderated.json()["total_marks"] == 91
    assert moderated.json()["percentage"] == 91
    assert moderated.json()["qualified"] is True

    after_settings = client.get(f"/api/v1/scholarship-exams/{exam_id}/entries").json()["items"]
    aisha_after = next(item for item in after_settings if item["name"] == "Aisha")
    assert aisha_after["moderation"] == 6
    assert aisha_after["total_marks"] == 91
    assert aisha_after["qualified"] is True
    assert aisha_after["marksheet_file_id"] is None
    cara_after = next(item for item in after_settings if item["name"] == "Cara")
    assert cara_after["moderated_subject"] == 60
    assert cara_after["percentage"] == 72
    assert cara_after["qualified"] is False

    blocked = client.post(
        f"/api/v1/scholarship-entries/{aisha['id']}/send",
        json={"phone": "9876543210"},
    )
    assert blocked.status_code == 422
    assert blocked.json()["error"]["code"] == "scholarship.not_published"

    published = client.post(
        f"/api/v1/scholarship-exams/{exam_id}/publish",
        json={"entry_ids": [aisha["id"]]},
    )
    assert published.status_code == 200, published.text
    assert published.json()["published"] == 1
    assert next(item for item in published.json()["items"] if item["id"] == aisha["id"])["status"] == "published"


def test_discard_import(client):
    bootstrap(client)
    exam_id = client.post(
        "/api/v1/scholarship-exams",
        json={"title": "Talent Search", "exam_date": "", "notes": ""},
    ).json()["id"]
    uploaded = client.post(
        f"/api/v1/scholarship-exams/{exam_id}/imports",
        files={
            "file": (
                "marks.xlsx",
                _sheet([["Aisha", "R1", "", "", "Commerce", 70, 15]]),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    ).json()
    discarded = client.post(f"/api/v1/scholarship-imports/{uploaded['id']}/discard")
    assert discarded.status_code == 200
    assert discarded.json()["state"] == "discarded"


def test_multi_sheet_import_per_sheet_setup_and_commit(client):
    bootstrap(client)
    exam_id = client.post(
        "/api/v1/scholarship-exams",
        json={"title": "Talent Search", "exam_date": "2026-04-12", "notes": ""},
    ).json()["id"]
    uploaded = client.post(
        f"/api/v1/scholarship-exams/{exam_id}/imports",
        files={
            "file": (
                "snmhss.xlsx",
                _multi_sheet(
                    [
                        (
                            "Sheet1",
                            ["NAME", "CONTACT NO.", "MARK"],
                            [["Aisha", "9876543210", 90], ["Bilal", "", 70]],
                        ),
                        (
                            "SCHOOL COPY",
                            ["NAME", "MARK"],
                            [["Cara", 80]],
                        ),
                    ]
                ),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert uploaded.status_code == 200, uploaded.text
    draft = uploaded.json()
    assert len(draft["sheets"]) == 2
    assert draft["sheets"][0]["sample_rows"]
    sheet1, sheet2 = draft["sheets"]

    setup = client.patch(
        f"/api/v1/scholarship-imports/{draft['id']}",
        json={
            "sheets": [
                {
                    "id": sheet1["id"],
                    "column_mapping": sheet1["column_mapping"],
                    "defaults": {
                        "school_name": "SNMHSS A",
                        "exam_date": "2026-04-20",
                        "class_label": "12",
                        "stream": "commerce",
                    },
                },
                {
                    "id": sheet2["id"],
                    "column_mapping": sheet2["column_mapping"],
                    "defaults": {
                        "school_name": "SNMHSS B",
                        "exam_date": "2026-04-21",
                        "class_label": "11",
                        "stream": "science",
                    },
                },
            ]
        },
    )
    assert setup.status_code == 200, setup.text
    body = setup.json()
    assert body["state"] == "needs_review"
    assert body["mapping_ready"] is True
    assert body["included_count"] == 3
    names = {row["name"]: row for row in body["rows"]}
    assert names["Aisha"]["school_name"] == "SNMHSS A"
    assert names["Aisha"]["phone"] == "9876543210"
    assert names["Cara"]["school_name"] == "SNMHSS B"
    assert names["Cara"]["stream"] == "science"

    committed = client.post(f"/api/v1/scholarship-imports/{draft['id']}/commit")
    assert committed.status_code == 200, committed.text
    assert committed.json()["created"] == 3
    entries = client.get(f"/api/v1/scholarship-exams/{exam_id}/entries").json()["items"]
    assert {item["school_name"] for item in entries} == {"SNMHSS A", "SNMHSS B"}
