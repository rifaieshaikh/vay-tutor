from uuid import uuid4

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_m2 import bootstrap, sync_db

API = "/api/v1"
MCQ = {
    "format": "single_choice",
    "stem": "2 + 2 = ?",
    "choices": [{"id": "a", "text": "3"}, {"id": "b", "text": "4"}],
    "key": "b",
    "explanation": "Basic sum.",
}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_NAME", f"vay_test_{uuid4().hex}")
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("WORKER_ENABLED", "0")
    monkeypatch.setenv("DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("COOKIE_SECURE", "0")
    with TestClient(create_app()) as test_client:
        yield test_client


def _ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def _course(client, name="CA Foundation"):
    return _ok(client.post(f"{API}/courses", json={"name": name}))["id"]


def _enable(client, course_id, template="ca-topic-practice"):
    return _ok(client.post(f"{API}/courses/{course_id}/assessment-types", json={"template_id": template}))


def _question(client, course_id, **over):
    return _ok(client.post(f"{API}/courses/{course_id}/question-bank", json={**MCQ, **over}))


def _paper(*question_ids, **section):
    return [{
        "title": "Paper 1",
        "sections": [{"title": "Section A", **section, "groups": [
            {"questions": [{"question_id": item} for item in question_ids]},
        ]}],
    }]


def _syllabus_pick(client, course_id):
    """A published syllabus item to cover; the course gets a subject and a published syllabus first."""
    published = _ok(client.get(f"{API}/courses/{course_id}/syllabus/published"))
    if not published["published"]:
        client.post(f"{API}/courses/{course_id}/subjects", json={"name": "Accounting"})
        _ok(client.get(f"{API}/courses/{course_id}/syllabus"))
        _ok(client.post(f"{API}/courses/{course_id}/syllabus/publish"))
        published = _ok(client.get(f"{API}/courses/{course_id}/syllabus/published"))
    return published["items"][0]["id"]


def _draft(client, course_id, question_ids, type_key="ca-topic-practice", **over):
    body = {
        "title": "Quiz", "type_key": type_key, "papers": _paper(*question_ids),
        "syllabus_item_ids": [_syllabus_pick(client, course_id)], **over,
    }
    return _ok(client.post(f"{API}/courses/{course_id}/online-assessments", json=body))


def _publish(client, assessment_id):
    return _ok(client.post(f"{API}/online-assessments/{assessment_id}/publish"))


def _student(client):
    database = sync_db(client)
    institute = database.institutes.find_one({})
    student_id = str(ObjectId())
    database.students.insert_one({
        "_id": student_id, "institute_id": institute["_id"], "display_name": "Asha", "student_code": f"IAM-{student_id[-6:]}",
    })
    return student_id


def _start(client, version_id, student_id):
    return _ok(client.post(f"{API}/assessment-versions/{version_id}/attempts", json={"student_id": student_id}))


def _submit(client, attempt_id, answers, key="k1"):
    return client.patch(
        f"{API}/online-attempts/{attempt_id}", json={"answers": answers, "submit": True, "idempotency_key": key}
    )


def _setup(client):
    bootstrap(client)
    course_id = _course(client)
    _enable(client, course_id)
    question = _question(client, course_id)
    draft = _draft(client, course_id, [question["question_id"]])
    return course_id, question, draft


def test_templates_are_seeded_and_enabling_copies_onto_course(client):
    bootstrap(client)
    templates = _ok(client.get(f"{API}/assessment-type-templates"))["items"]
    assert len(templates) == 10
    assert all(item["official"] is False for item in templates)
    assert {item["example_for"] for item in templates} == {"CA Foundation", "CMA India Foundation", "CMA USA Foundation"}

    course_id = _course(client)
    other_id = _course(client, "Other course")
    enabled = _enable(client, course_id, "ca-timed-mock")
    assert enabled["version"] == 1 and enabled["source_template_id"] == "ca-timed-mock"
    assert client.post(
        f"{API}/courses/{course_id}/assessment-types", json={"template_id": "ca-timed-mock"}
    ).status_code == 409
    assert client.post(
        f"{API}/courses/{course_id}/assessment-types", json={"template_id": "nope"}
    ).status_code == 404
    assert _ok(client.get(f"{API}/courses/{other_id}/assessment-types"))["items"] == []

    edited = _ok(client.patch(
        f"{API}/course-assessment-types/{enabled['id']}", json={"body": {"duration_minutes": 75}}
    ))
    assert edited["version"] == 2 and edited["body"]["duration_minutes"] == 75
    assert client.patch(
        f"{API}/course-assessment-types/{enabled['id']}", json={"body": {"purpose": "nonsense"}}
    ).status_code == 422
    library = next(item for item in _ok(client.get(f"{API}/assessment-type-templates"))["items"] if item["id"] == "ca-timed-mock")
    assert library["body"]["duration_minutes"] == 60


def test_online_coverage_must_be_published_syllabus_items(client):
    course_id, question, draft = _setup(client)
    pick = _syllabus_pick(client, course_id)
    assert draft["syllabus_item_ids"] == [pick]

    for ids in ([], ["missing"]):
        refused = client.patch(f"{API}/online-assessments/{draft['id']}", json={"syllabus_item_ids": ids})
        assert refused.status_code == 422
        assert refused.json()["error"]["code"] == "online.syllabus"
    later = _ok(client.post(f"{API}/courses/{course_id}/syllabus/items", json={
        "title": "Later", "type_key": "chapter", "parent_id": pick,
    }))
    unpublished = client.patch(f"{API}/online-assessments/{draft['id']}", json={"syllabus_item_ids": [later["id"]]})
    assert unpublished.status_code == 422
    assert unpublished.json()["error"]["code"] == "online.syllabus"
    assert _ok(client.get(f"{API}/online-assessments/{draft['id']}"))["syllabus_item_ids"] == [pick]

    bare = _ok(client.post(f"{API}/courses/{course_id}/online-assessments", json={
        "title": "Bare", "type_key": "ca-topic-practice", "papers": _paper(question["question_id"]),
    }))
    refused = client.post(f"{API}/online-assessments/{bare['id']}/publish")
    assert refused.status_code == 422 and refused.json()["error"]["code"] == "online.syllabus"
    assert _ok(client.patch(f"{API}/online-assessments/{bare['id']}", json={"syllabus_item_ids": [pick]}))
    published = _publish(client, bare["id"])
    stored = sync_db(client).assessment_versions.find_one({"_id": published["version_id"]})
    assert stored["syllabus_item_ids"] == [pick]


def test_question_versions_keep_earlier_bodies(client):
    bootstrap(client)
    course_id = _course(client)
    first = _question(client, course_id)
    assert first["version"] == 1
    second = _ok(client.post(
        f"{API}/questions/{first['question_id']}/versions", json={**MCQ, "stem": "Two plus two?", "key": "a"}
    ))
    assert second["version"] == 2 and second["question_id"] == first["question_id"]
    listed = _ok(client.get(f"{API}/courses/{course_id}/question-bank"))["items"]
    assert [(item["question_id"], item["version"], item["stem"]) for item in listed] == [
        (first["question_id"], 2, "Two plus two?")
    ]
    rows = sync_db(client).questions.find({"question_id": first["question_id"]}).sort("version", 1)
    assert [row["stem"] for row in rows] == ["2 + 2 = ?", "Two plus two?"]
    bad = client.post(f"{API}/courses/{course_id}/question-bank", json={**MCQ, "key": "zzz"})
    assert bad.status_code == 422


def test_publish_validates_structure_and_copies_question_bodies(client):
    course_id, question, draft = _setup(client)
    empty = _draft(client, course_id, [])
    refused = client.post(f"{API}/online-assessments/{empty['id']}/publish")
    assert refused.status_code == 422 and refused.json()["error"]["code"] == "online.section_empty"
    too_many = _draft(client, course_id, [question["question_id"]])
    client.patch(f"{API}/online-assessments/{too_many['id']}", json={"papers": _paper(question["question_id"], choose=3)})
    assert client.post(f"{API}/online-assessments/{too_many['id']}/publish").json()["error"]["code"] == "online.choose"
    written = _question(client, course_id, format="long_text", choices=[], key=None)
    mixed = _draft(client, course_id, [written["question_id"]])
    assert client.post(f"{API}/online-assessments/{mixed['id']}/publish").json()["error"]["code"] == "online.format"

    published = _publish(client, draft["id"])
    assert published["version"] == 1 and published["maximum"] == "1.00"
    stored = sync_db(client).assessment_versions.find_one({"_id": published["version_id"]})
    assert stored["questions"][0]["stem"] == "2 + 2 = ?" and stored["questions"][0]["key"] == "b"
    assert _publish(client, draft["id"])["version"] == 2


def test_attempt_scores_correct_and_incorrect_and_hides_keys(client):
    _course_id, question, draft = _setup(client)
    qid = question["question_id"]
    version_id = _publish(client, draft["id"])["version_id"]
    right, wrong = _student(client), _student(client)

    started = _start(client, version_id, right)
    assert started["status"] == "in_progress" and started["resumed"] is False
    assert _start(client, version_id, right)["id"] == started["id"]
    text = client.get(f"{API}/online-attempts/{started['id']}").text
    assert '"key"' not in text and "Basic sum." not in text and "score" not in text

    saved = _ok(client.patch(f"{API}/online-attempts/{started['id']}", json={"answers": {qid: "a"}}))
    assert saved["answers"] == {qid: "a"}
    done = _ok(_submit(client, started["id"], {qid: "b"}))
    assert done["status"] == "graded" and done["score"]["total"] == "1.00" and done["score"]["maximum"] == "1.00"
    assert done["questions"][0]["key"] == "b"
    again = _submit(client, started["id"], {qid: "a"})
    assert again.status_code == 200 and again.json()["score"]["total"] == "1.00"
    assert _submit(client, started["id"], {qid: "a"}, key="other").status_code == 409
    assert client.patch(f"{API}/online-attempts/{started['id']}", json={"answers": {qid: "a"}}).status_code == 409

    other = _start(client, version_id, wrong)
    scored = _ok(_submit(client, other["id"], {qid: "a"}))
    assert scored["score"]["total"] == "0.00"
    assert client.patch(
        f"{API}/online-attempts/{other['id']}", json={"submit": True}
    ).status_code == 422


def test_expired_attempt_finalizes_from_saved_answers(client):
    _course_id, question, draft = _setup(client)
    qid = question["question_id"]
    version_id = _publish(client, draft["id"])["version_id"]
    attempt = _start(client, version_id, _student(client))
    _ok(client.patch(f"{API}/online-attempts/{attempt['id']}", json={"answers": {qid: "b"}}))
    sync_db(client).online_attempts.update_one(
        {"_id": attempt["id"]}, {"$set": {"deadline_at": __import__("datetime").datetime(2020, 1, 1)}}
    )
    done = _ok(client.get(f"{API}/online-attempts/{attempt['id']}"))
    assert done["status"] == "graded" and done["score"]["total"] == "1.00"


def test_published_versions_are_isolated_from_later_edits(client):
    course_id, question, draft = _setup(client)
    qid = question["question_id"]
    v1 = _publish(client, draft["id"])["version_id"]
    old = _start(client, v1, _student(client))

    _ok(client.post(f"{API}/questions/{qid}/versions", json={**MCQ, "stem": "Revised", "key": "a"}))
    type_id = _ok(client.get(f"{API}/courses/{course_id}/assessment-types"))["items"][0]["id"]
    _ok(client.patch(f"{API}/course-assessment-types/{type_id}", json={"body": {"marking": {"correct": "5"}}}))
    _ok(client.patch(f"{API}/online-assessments/{draft['id']}", json={"title": "Quiz, revised"}))
    v2 = _publish(client, draft["id"])
    assert v2["version"] == 2 and v2["maximum"] == "5.00"

    done = _ok(_submit(client, old["id"], {qid: "b"}))
    assert done["score"]["total"] == "1.00"
    assert done["questions"][0]["stem"] == "2 + 2 = ?"
    new = _start(client, v2["version_id"], _student(client))
    assert new["questions"][0]["stem"] == "Revised"
    assert _ok(_submit(client, new["id"], {qid: "a"}, key="n"))["score"]["total"] == "5.00"
    assert sync_db(client).assessment_versions.find_one({"_id": v1})["maximum"] == "1.00"


def test_written_answer_waits_for_grading_and_projects_one_result(client):
    bootstrap(client)
    course_id = _course(client)
    subject_id = _ok(client.post(f"{API}/courses/{course_id}/subjects", json={"name": "Accounting"}))["id"]
    _enable(client, course_id, "cma-usa-mixed-written")
    mcq = _question(client, course_id)
    essay = _question(client, course_id, format="long_text", stem="Explain.", choices=[], key=None, marks=4,
                      rubric=[{"id": "r1", "text": "Clarity", "marks": 2}, {"id": "r2", "text": "Depth", "marks": 2}])
    draft = _draft(client, course_id, [mcq["question_id"], essay["question_id"]],
                   type_key="cma-usa-mixed-written", subject_id=subject_id)
    version_id = _publish(client, draft["id"])["version_id"]
    student_id = _student(client)
    database = sync_db(client)
    database.enrollments.insert_one({
        "_id": str(ObjectId()), "institute_id": database.institutes.find_one({})["_id"], "student_id": student_id,
        "branch_id": "branch-1", "course_id": course_id, "batch_id": "batch-1",
    })
    before = {name: database[name].count_documents({}) for name in ("assessments", "attempts", "marksheets", "results")}

    attempt = _start(client, version_id, student_id)
    done = _ok(_submit(client, attempt["id"], {mcq["question_id"]: "b", essay["question_id"]: "Because."}))
    assert done["status"] == "pending_grading" and "score" not in done
    assert {name: database[name].count_documents({}) for name in before} == before

    graded = _ok(client.post(f"{API}/online-attempts/{attempt['id']}/grade", json={
        "items": [{"question_id": essay["question_id"], "rubric": {"r1": 2, "r2": 1}}],
    }))
    assert graded["status"] == "graded" and graded["total"] == "4.00" and graded["maximum"] == "5.00"
    assert graded["outcome"] == "passed" and graded["projected"] is True
    assert {name: database[name].count_documents({}) for name in before} == {k: v + 1 for k, v in before.items()}
    assert database.assessments.count_documents({"identity_key": f"online|{version_id}|{attempt['id']}"}) == 1

    regraded = _ok(client.post(f"{API}/online-attempts/{attempt['id']}/grade", json={
        "items": [{"question_id": essay["question_id"], "score": 0}],
    }))
    assert regraded["total"] == "1.00" and regraded["outcome"] == "failed"
    assert {name: database[name].count_documents({}) for name in before} == {k: v + 1 for k, v in before.items()}
    assert database.results.find_one({"source.online_attempt_id": attempt["id"]})["score"] == 1.0
    too_high = client.post(f"{API}/online-attempts/{attempt['id']}/grade", json={
        "items": [{"question_id": essay["question_id"], "score": 9}],
    })
    assert too_high.status_code == 422


def test_online_work_leaves_imported_marksheet_rows_unchanged(client):
    bootstrap(client)
    database = sync_db(client)
    institute_id = database.institutes.find_one({})["_id"]
    database.assessments.insert_one({"_id": "a1", "institute_id": institute_id, "identity_key": "exam|x"})
    database.marksheets.insert_one({"_id": "m1", "institute_id": institute_id, "assessment_id": "a1"})
    database.results.insert_one({"_id": "r1", "institute_id": institute_id, "marksheet_id": "m1", "score": 7})
    names = ("assessments", "attempts", "marksheets", "results", "exams")
    before = {name: database[name].count_documents({}) for name in names}

    course_id = _course(client)
    _enable(client, course_id)
    question = _question(client, course_id)
    draft = _draft(client, course_id, [question["question_id"]])
    version_id = _publish(client, draft["id"])["version_id"]
    attempt = _start(client, version_id, _student(client))
    _ok(_submit(client, attempt["id"], {question["question_id"]: "b"}))

    assert {name: database[name].count_documents({}) for name in names} == before
    assert database.results.find_one({"_id": "r1"})["score"] == 7
