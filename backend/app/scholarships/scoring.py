"""Scholarship moderation, percentage, and qualification scoring."""

from __future__ import annotations

from typing import Any

from app.scholarships.importing import GK_MAX, SUBJECT_MAX

DEFAULT_QUALIFICATION_PERCENT = 60
DEFAULT_SUBJECT_MARK_PER_QUESTION = 4
DEFAULT_GK_MARK_PER_QUESTION = 2


def exam_scoring_defaults() -> dict[str, int]:
    return {
        "subject_max": SUBJECT_MAX,
        "gk_max": GK_MAX,
        "subject_mark_per_question": DEFAULT_SUBJECT_MARK_PER_QUESTION,
        "gk_mark_per_question": DEFAULT_GK_MARK_PER_QUESTION,
        "qualification_percent": DEFAULT_QUALIFICATION_PERCENT,
        # Legacy exam-level moderation kept at 0; per-student moderation is used instead.
        "subject_moderation": 0,
        "gk_moderation": 0,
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
    subject_per = int(
        exam.get("subject_mark_per_question")
        if exam.get("subject_mark_per_question") is not None
        else defaults["subject_mark_per_question"]
    )
    gk_per = int(
        exam.get("gk_mark_per_question")
        if exam.get("gk_mark_per_question") is not None
        else defaults["gk_mark_per_question"]
    )
    subject_per = max(1, subject_per)
    gk_per = max(1, gk_per)
    qualification_percent = int(
        exam["qualification_percent"]
        if exam.get("qualification_percent") is not None
        else defaults["qualification_percent"]
    )
    qualification_percent = max(0, min(100, qualification_percent))
    return {
        "subject_max": subject_max,
        "gk_max": gk_max,
        "subject_mark_per_question": subject_per,
        "gk_mark_per_question": gk_per,
        "qualification_percent": qualification_percent,
        "subject_moderation": 0,
        "gk_moderation": 0,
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


def split_moderation(
    moderation: int | float | None,
    subject_per_question: int | float | None,
    gk_per_question: int | float | None,
) -> tuple[int, int]:
    """Split lump-sum moderation into subject/GK using per-question chunks.

    With subject=4 and GK=2 (cycle 6):
      2 → (0, 2), 4 → (4, 0), 6 → (4, 2), 8 → (4, 4),
      10 → (8, 2), 12 → (8, 4).

    Full cycles of (subject_per + gk_per) give one subject chunk + one GK chunk.
    Remainder equal to gk_per goes to GK; equal to subject_per goes to subject.
    Any leftover odd remainder is applied to subject first, then GK.
    """
    total_mod = max(0, int(moderation or 0))
    subject_per = max(0, int(subject_per_question or 0))
    gk_per = max(0, int(gk_per_question or 0))
    cycle = subject_per + gk_per
    if total_mod <= 0 or cycle <= 0:
        return 0, 0

    full_cycles, remainder = divmod(total_mod, cycle)
    subject_share = full_cycles * subject_per
    gk_share = full_cycles * gk_per

    if remainder == 0:
        return subject_share, gk_share
    if gk_per and remainder == gk_per:
        return subject_share, gk_share + gk_per
    if subject_per and remainder == subject_per:
        return subject_share + subject_per, gk_share

    # Odd / unexpected remainder: assign whole per-question chunks first, then leftovers.
    leftover = remainder
    if subject_per and leftover >= subject_per:
        chunks, leftover = divmod(leftover, subject_per)
        subject_share += chunks * subject_per
    if gk_per and leftover >= gk_per:
        chunks, leftover = divmod(leftover, gk_per)
        gk_share += chunks * gk_per
    if leftover:
        subject_share += leftover
    return subject_share, gk_share


def resolve_mark_weights(
    entry: dict[str, Any] | None = None,
    exam: dict[str, Any] | None = None,
) -> tuple[int, int]:
    settings = normalize_exam_settings(exam)
    entry = entry or {}
    subject_per = entry.get("subject_mark_per_question")
    gk_per = entry.get("gk_mark_per_question")
    if subject_per is None:
        subject_per = settings["subject_mark_per_question"]
    if gk_per is None:
        gk_per = settings["gk_mark_per_question"]
    return max(1, int(subject_per or 1)), max(1, int(gk_per or 1))


def score_entry(
    raw_subject: int | float | None,
    raw_gk: int | float | None,
    exam: dict[str, Any] | None,
    *,
    marks_mode: str | None = None,
    raw_total: int | float | None = None,
    moderation: int | float | None = None,
    subject_mark_per_question: int | float | None = None,
    gk_mark_per_question: int | float | None = None,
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

    subject_per = (
        int(subject_mark_per_question)
        if subject_mark_per_question is not None
        else settings["subject_mark_per_question"]
    )
    gk_per = (
        int(gk_mark_per_question)
        if gk_mark_per_question is not None
        else settings["gk_mark_per_question"]
    )
    subject_per = max(1, subject_per)
    gk_per = max(1, gk_per)
    total_moderation = max(0, int(moderation or 0))
    subject_mod_share, gk_mod_share = split_moderation(total_moderation, subject_per, gk_per)

    if mode == "total":
        # Sheet already includes moderation in the single total column.
        total_source = raw_total if raw_total is not None else int(raw_subject or 0) + int(raw_gk or 0)
        total = min(max(0, int(total_source)), denom)
        moderated_subject = 0
        moderated_gk = 0
    else:
        moderated_subject = min(int(raw_subject or 0) + subject_mod_share, subject_max)
        moderated_gk = min(int(raw_gk or 0) + gk_mod_share, gk_max)
        total = moderated_subject + moderated_gk

    percentage = _half_up_percent(total, denom)
    return {
        "marks_mode": mode,
        "moderation": total_moderation,
        "subject_moderation_share": subject_mod_share,
        "gk_moderation_share": gk_mod_share,
        "subject_mark_per_question": subject_per,
        "gk_mark_per_question": gk_per,
        "moderated_subject": moderated_subject,
        "moderated_gk": moderated_gk,
        "total_marks": total,
        "percentage": percentage,
        "qualified": percentage >= settings["qualification_percent"],
    }
