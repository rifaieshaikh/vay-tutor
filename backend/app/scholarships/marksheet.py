"""Render the IAM Tirur scholarship marksheet image from the blank template."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

TEMPLATE_PATH = Path(__file__).resolve().parent / "assets" / "scholarship_marksheet_blank.jpg"

# Bump when drawing layout changes so cached JPEGs regenerate.
RENDER_VERSION = 3

# Calibrated for the 723×1024 blank template (5 info rows; no Rank row on the blank).
# Colons are column-aligned near x≈275 — values must start after that column.
INFO_X = 290
INFO_ROWS = {
    "name": 321,
    "roll_number": 351,
    "school_name": 381,
    "stream": 411,
    "class_label": 441,
}
# Rank sits on the Class row, right side — the blank has no sixth info line.
RANK_RIGHT_X = 620
MARKS_CX = 401
MARKS_ROWS = {
    "subject_marks": 580,
    "gk_marks": 627,
    "total_marks": 668,
}

STREAM_LABELS = {
    "commerce": "Commerce",
    "science": "Science",
}


def _font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    mac = "/System/Library/Fonts/Supplemental/"
    candidates = [
        f"{mac}Arial Bold.ttf" if bold else f"{mac}Arial.ttf",
        "/Library/Fonts/Arial Bold.ttf" if bold else "/Library/Fonts/Arial.ttf",
        (
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
            if bold
            else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
        ),
        "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def _draw_left(draw: ImageDraw.ImageDraw, text: str, x: int, y: int, font) -> None:
    if not text:
        return
    bbox = draw.textbbox((0, 0), text, font=font)
    height = bbox[3] - bbox[1]
    draw.text((x, y - height / 2), text, fill=(15, 35, 70), font=font)


def _draw_right(draw: ImageDraw.ImageDraw, text: str, right_x: int, y: int, font) -> None:
    if not text:
        return
    bbox = draw.textbbox((0, 0), text, font=font)
    width = bbox[2] - bbox[0]
    height = bbox[3] - bbox[1]
    draw.text((right_x - width, y - height / 2), text, fill=(15, 35, 70), font=font)


def _draw_centered(draw: ImageDraw.ImageDraw, text: str, cx: int, y: int, font) -> None:
    bbox = draw.textbbox((0, 0), text, font=font)
    width = bbox[2] - bbox[0]
    height = bbox[3] - bbox[1]
    draw.text((cx - width / 2, y - height / 2), text, fill=(15, 35, 70), font=font)


def render_marksheet(
    *,
    name: str,
    roll_number: str,
    school_name: str,
    stream: str,
    class_label: str,
    subject_marks: int | float,
    gk_marks: int | float,
    total_marks: int | float | None = None,
    rank: int | None = None,
) -> bytes:
    image = Image.open(TEMPLATE_PATH).convert("RGB")
    draw = ImageDraw.Draw(image)
    body = _font(20)
    bold = _font(20, bold=True)
    stream_label = STREAM_LABELS.get((stream or "").strip().casefold(), (stream or "").strip().title())
    total = total_marks if total_marks is not None else int(subject_marks) + int(gk_marks)

    _draw_left(draw, (name or "").strip(), INFO_X, INFO_ROWS["name"], body)
    _draw_left(draw, (roll_number or "").strip(), INFO_X, INFO_ROWS["roll_number"], body)
    _draw_left(draw, (school_name or "").strip(), INFO_X, INFO_ROWS["school_name"], body)
    _draw_left(draw, stream_label, INFO_X, INFO_ROWS["stream"], body)
    _draw_left(draw, (class_label or "").strip(), INFO_X, INFO_ROWS["class_label"], body)
    if rank is not None:
        _draw_right(draw, f"Rank {int(rank)}", RANK_RIGHT_X, INFO_ROWS["class_label"], bold)

    _draw_centered(draw, str(int(subject_marks)), MARKS_CX, MARKS_ROWS["subject_marks"], bold)
    _draw_centered(draw, str(int(gk_marks)), MARKS_CX, MARKS_ROWS["gk_marks"], bold)
    _draw_centered(draw, str(int(total)), MARKS_CX, MARKS_ROWS["total_marks"], bold)

    from io import BytesIO

    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=95)
    return buffer.getvalue()


def default_caption(name: str) -> str:
    who = (name or "Student").strip() or "Student"
    return (
        f"Congratulations {who}! You are eligible for the Talent Search Scholarship "
        f"(EXAM 2026-27). For more details, contact IAM TIRUR office: 9747 48 6666."
    )
