"""Decimal scoring for online assessment answers. Written answers are never scored here."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_DOWN, ROUND_HALF_EVEN, ROUND_HALF_UP, Decimal, InvalidOperation

ROUNDING = {"half_up": ROUND_HALF_UP, "half_even": ROUND_HALF_EVEN, "down": ROUND_DOWN}
MULTIPLE_STRATEGIES = ("all_or_nothing", "proportional_correct", "right_minus_wrong")
ZERO = Decimal("0")


@dataclass(frozen=True)
class Marking:
    correct: Decimal = Decimal("1")
    incorrect: Decimal = ZERO
    unanswered: Decimal = ZERO
    floor_at_zero: bool = False
    places: int = 2
    rounding: str = "half_up"


def to_decimal(value) -> Decimal:
    try:
        number = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        raise ValueError("Enter a number.") from None
    if not number.is_finite():
        raise ValueError("Enter a number.")
    return number


def round_score(value: Decimal, places: int = 2, rounding: str = "half_up") -> Decimal:
    if places < 0 or places > 2 or rounding not in ROUNDING:
        raise ValueError("Use 0 to 2 decimal places and a known rounding rule.")
    return value.quantize(Decimal(1).scaleb(-places), rounding=ROUNDING[rounding])


def _finish(value: Decimal, rule: Marking) -> Decimal:
    if rule.floor_at_zero and value < ZERO:
        value = ZERO
    return round_score(value, rule.places, rule.rounding)


def _blank(answer) -> bool:
    return answer is None or answer == "" or answer == [] or answer == ()


def score_single_choice(answer, key, rule: Marking) -> Decimal:
    if _blank(answer):
        return _finish(rule.unanswered, rule)
    return _finish(rule.correct if str(answer) == str(key) else rule.incorrect, rule)


def score_true_false(answer, key: bool, rule: Marking) -> Decimal:
    if answer is None or answer == "":
        return _finish(rule.unanswered, rule)
    if isinstance(answer, str):
        answer = answer.strip().lower() in {"true", "t", "yes", "1"}
    return _finish(rule.correct if bool(answer) == bool(key) else rule.incorrect, rule)


def score_multiple_select(answer, key, rule: Marking, strategy: str = "all_or_nothing") -> Decimal:
    if strategy not in MULTIPLE_STRATEGIES:
        raise ValueError("Choose a known multiple select strategy.")
    chosen = {str(item) for item in answer or []}
    right = {str(item) for item in key or []}
    if not chosen:
        return _finish(rule.unanswered, rule)
    hits = len(chosen & right)
    misses = len(chosen - right)
    if strategy == "all_or_nothing":
        value = rule.correct if chosen == right else rule.incorrect
    elif strategy == "proportional_correct":
        value = rule.correct * hits / len(right) if right and not misses else rule.incorrect
    else:
        share = rule.correct / len(right) if right else ZERO
        value = share * hits - share * misses
    return _finish(value, rule)


def score_numeric(answer, key, rule: Marking, tolerance=ZERO) -> Decimal:
    if _blank(answer):
        return _finish(rule.unanswered, rule)
    try:
        given = to_decimal(answer)
    except ValueError:
        return _finish(rule.incorrect, rule)
    close = abs(given - to_decimal(key)) <= abs(to_decimal(tolerance))
    return _finish(rule.correct if close else rule.incorrect, rule)
