"""Render IAM Tirur scholarship marksheet images (qualified and not-qualified)."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ASSETS = Path(__file__).resolve().parent / "assets"
QUALIFIED_TEMPLATE_PATH = ASSETS / "scholarship_marksheet_blank.jpg"
FAIL_TEMPLATE_PATH = ASSETS / "scholarship_marksheet_fail_blank.jpg"

# Bump when drawing layout or templates change so cached JPEGs regenerate.
RENDER_VERSION = 6

# Calibrated for the 723×1024 qualified blank.
# Vertical label/value separator is ~x=276; values start after it.
QUALIFIED_LAYOUT = {
    "info_x": 300,
    "info_max_x": 655,
    "info_rows": {
        "name": 321,
        "roll_number": 351,
        "school_name": 381,
        "stream": 411,
        "class_label": 441,
    },
    "marks_cx": 401,
    "marks_rows": {
        "subject_marks": 580,
        "gk_marks": 627,
        "total_marks": 668,
    },
    "font_size": 20,
}

# Failure blank is 1055×1491; printed ":" sits near x=434 — values must clear it.
FAIL_LAYOUT = {
    "info_x": 462,
    "info_max_x": 955,
    "info_rows": {
        "name": 470,
        "roll_number": 512,
        "school_name": 554,
        "stream": 595,
        "class_label": 635,
    },
    "marks_cx": 587,
    "marks_rows": {
        "subject_marks": 830,
        "gk_marks": 890,
        "total_marks": 943,
    },
    "font_size": 28,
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


def _text_width(draw: ImageDraw.ImageDraw, text: str, font) -> float:
    bbox = draw.textbbox((0, 0), text, font=font)
    return float(bbox[2] - bbox[0])


def _fit_left_text(
    draw: ImageDraw.ImageDraw,
    text: str,
    *,
    max_width: int,
    font,
    min_size: int,
) -> tuple[str, ImageFont.ImageFont | ImageFont.FreeTypeFont]:
    """Keep text inside max_width: shrink font, then ellipsize if still too long."""
    value = (text or "").strip()
    if not value or max_width <= 0:
        return value, font

    size = getattr(font, "size", None)
    candidates: list[ImageFont.ImageFont | ImageFont.FreeTypeFont] = [font]
    if isinstance(size, int) and size > min_size:
        for next_size in range(size - 1, min_size - 1, -1):
            candidates.append(_font(next_size, bold=("Bold" in (getattr(font, "path", "") or ""))))

    for candidate in candidates:
        if _text_width(draw, value, candidate) <= max_width:
            return value, candidate

    fitted = candidates[-1]
    ellipsis = "…"
    if _text_width(draw, ellipsis, fitted) > max_width:
        return "", fitted
    trimmed = value
    while trimmed:
        trial = trimmed.rstrip() + ellipsis
        if _text_width(draw, trial, fitted) <= max_width:
            return trial, fitted
        trimmed = trimmed[:-1]
    return ellipsis, fitted


def _draw_left(
    draw: ImageDraw.ImageDraw,
    text: str,
    x: int,
    y: int,
    font,
    *,
    max_x: int | None = None,
    min_size: int = 12,
) -> None:
    if not text:
        return
    draw_font = font
    value = text
    if max_x is not None and max_x > x:
        value, draw_font = _fit_left_text(
            draw,
            text,
            max_width=int(max_x - x),
            font=font,
            min_size=min_size,
        )
        if not value:
            return
    bbox = draw.textbbox((0, 0), value, font=draw_font)
    height = bbox[3] - bbox[1]
    draw.text((x, y - height / 2), value, fill=(15, 35, 70), font=draw_font)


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
    qualified: bool = True,
) -> bytes:
    template = QUALIFIED_TEMPLATE_PATH if qualified else FAIL_TEMPLATE_PATH
    layout = QUALIFIED_LAYOUT if qualified else FAIL_LAYOUT
    image = Image.open(template).convert("RGB")
    draw = ImageDraw.Draw(image)
    size = int(layout["font_size"])
    body = _font(size)
    bold = _font(size, bold=True)
    stream_label = STREAM_LABELS.get((stream or "").strip().casefold(), (stream or "").strip().title())
    total = total_marks if total_marks is not None else int(subject_marks) + int(gk_marks)

    info_x = int(layout["info_x"])
    info_max_x = int(layout.get("info_max_x") or (info_x + 320))
    info_rows = layout["info_rows"]
    min_size = 14 if qualified else 18
    _draw_left(
        draw,
        (name or "").strip(),
        info_x,
        int(info_rows["name"]),
        body,
        max_x=info_max_x,
        min_size=min_size,
    )
    _draw_left(draw, (roll_number or "").strip(), info_x, int(info_rows["roll_number"]), body)
    _draw_left(
        draw,
        (school_name or "").strip(),
        info_x,
        int(info_rows["school_name"]),
        body,
        max_x=info_max_x,
        min_size=min_size,
    )
    _draw_left(draw, stream_label, info_x, int(info_rows["stream"]), body)
    _draw_left(draw, (class_label or "").strip(), info_x, int(info_rows["class_label"]), body)

    marks_cx = int(layout["marks_cx"])
    marks_rows = layout["marks_rows"]
    _draw_centered(draw, str(int(subject_marks)), marks_cx, int(marks_rows["subject_marks"]), bold)
    _draw_centered(draw, str(int(gk_marks)), marks_cx, int(marks_rows["gk_marks"]), bold)
    _draw_centered(draw, str(int(total)), marks_cx, int(marks_rows["total_marks"]), bold)

    from io import BytesIO

    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=95)
    return buffer.getvalue()


def caption_for(name: str, *, qualified: bool) -> str:
    who = (name or "Student").strip() or "Student"
    if qualified:
        return (
            f"Congratulations {who}! You are eligible for the Talent Search Scholarship "
            f"(EXAM 2026-27). For more details, contact IAM TIRUR office: 9747 48 6666."
        )
    return (
        f"Keep going, {who}! You haven't qualified for the Talent Search Scholarship "
        f"(EXAM 2026-27) this time. Keep learning, improve your preparation, and try again. "
        f"For more details, contact IAM TIRUR office: 9747 48 6666."
    )


def default_caption(name: str) -> str:
    """Back-compat alias for the qualified caption."""
    return caption_for(name, qualified=True)
