"""Scholarship moderation, percentage, and qualification scoring."""

from __future__ import annotations

from typing import Any

from app.scholarships.importing import GK_MAX, SUBJECT_MAX

DEFAULT_QUALIFICATION_PERCENT = 60


def exam_scoring_defaults() -> dict[str, int]:
    return {
        "subject_max": SUBJECT_MAX,
        "gk_max": GK_MAX,
        "subject_moderation": 0,
        "gk_moderation": 0,
        "qualification_percent": DEFAULT_QUALIFICATION_PERCENT,
    }


def normalize_exam_settings(exam: dict[str, Any] | None) -> dict[str, int]:
    defaults = exam_scoring_defaults()
    exam = exam or {}
    subject_max = int(exam.get("subject_max") or defaults["subject_max"])
    gk_max = int(exam.get("gk_max") or defaults["gk_max"])
    if subject_max < 1:
        subject_max = defaults["subject_max"]
    if gk_max < 1:
        gk_max = defaults["gk_max"]
    subject_moderation = max(0, int(exam.get("subject_moderation") or 0))
    gk_moderation = max(0, int(exam.get("gk_moderation") or 0))
    qualification_percent = int(
        exam["qualification_percent"]
        if exam.get("qualification_percent") is not None
        else defaults["qualification_percent"]
    )
    qualification_percent = max(0, min(100, qualification_percent))
    return {
        "subject_max": subject_max,
        "gk_max": gk_max,
        "subject_moderation": subject_moderation,
        "gk_moderation": gk_moderation,
        "qualification_percent": qualification_percent,
    }


def infer_marks_mode(
    *,
    subject_marks: int | float | None,
    gk_marks: int | float | None,
    total_marks: int | float | None,
    marks_mode: str | None = None,
) -> str:
    if marks_mode in {"components", "total"}:
        return marks_mode
    subject = int(subject_marks or 0)
    gk = int(gk_marks or 0)
    total = int(total_marks or 0)
    if subject == 0 and gk == 0 and total > 0:
        return "total"
    return "components"


def _half_up_percent(total: int, denom: int) -> int:
    if denom <= 0:
        return 0
    return int(100 * total / denom + 0.5)


def score_entry(
    raw_subject: int | float | None,
    raw_gk: int | float | None,
    exam: dict[str, Any] | None,
    *,
    marks_mode: str | None = None,
    raw_total: int | float | None = None,
) -> dict[str, Any]:
    settings = normalize_exam_settings(exam)
    subject_max = settings["subject_max"]
    gk_max = settings["gk_max"]
    denom = subject_max + gk_max
    mode = infer_marks_mode(
        subject_marks=raw_subject,
        gk_marks=raw_gk,
        total_marks=raw_total if raw_total is not None else (int(raw_subject or 0) + int(raw_gk or 0)),
        marks_mode=marks_mode,
    )

    if mode == "total":
        total_source = raw_total if raw_total is not None else int(raw_subject or 0) + int(raw_gk or 0)
        total = min(max(0, int(total_source)), denom)
        moderated_subject = 0
        moderated_gk = 0
    else:
        moderated_subject = min(int(raw_subject or 0) + settings["subject_moderation"], subject_max)
        moderated_gk = min(int(raw_gk or 0) + settings["gk_moderation"], gk_max)
        total = moderated_subject + moderated_gk

    percentage = _half_up_percent(total, denom)
    return {
        "marks_mode": mode,
        "moderated_subject": moderated_subject,
        "moderated_gk": moderated_gk,
        "total_marks": total,
        "percentage": percentage,
        "qualified": percentage >= settings["qualification_percent"],
    }
