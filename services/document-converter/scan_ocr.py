"""Recognize scanned PDF pages locally with one PaddleOCR instance per conversion."""

import json
import re
import subprocess
import sys
from functools import cache
from pathlib import Path

import cv2
import numpy as np
from paddleocr import PaddleOCR, TextRecognition


MODELS = Path("/opt/ocr-models")
DETECTION_MODEL = "PP-OCRv6_small_det"
RECOGNITION_MODEL = "PP-OCRv6_small_rec"
HAN_CHARACTER = re.compile(r"[\u3400-\u9fff\U00020000-\U000323af]")
HAN_NUMERALS = "零〇一二两三四五六七八九十百千万亿兆壹贰貳叁參肆伍陆陸柒捌玖拾佰仟萬億廿卅卌"
ENGINE_OPTIONS = {
    "engine": "onnxruntime",
    "device": "cpu",
    "engine_config": {
        "intra_op_num_threads": 2,
        "inter_op_num_threads": 1,
        "enable_cpu_mem_arena": False,
    },
}


@cache
def line_recognizer():
    return TextRecognition(
        **ENGINE_OPTIONS,
        model_name=RECOGNITION_MODEL,
        model_dir=str(MODELS / RECOGNITION_MODEL),
    )


def ruling_positions(mask, axis):
    # Require a nearly continuous rule, not a row of disjoint strokes.
    tolerance = 2 * (mask.shape[axis] // 300) + 1
    mask = cv2.dilate(mask, np.ones((1, tolerance) if axis == 0 else (tolerance, 1), np.uint8))
    positions = np.flatnonzero(np.count_nonzero(mask, axis=axis) >= mask.shape[axis] * 0.75)
    if not positions.size:
        return []
    return [round(group.mean()) for group in np.split(positions, np.where(np.diff(positions) > 4)[0] + 1)]


def ruled_tables(gray):
    """Find closed rectangular grids. Keep the original page coordinate system."""
    height, width = gray.shape
    ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)[1]

    def rules(w, h):
        # A little transverse tolerance keeps slightly slanted scan lines connected.
        expanded = cv2.dilate(ink, np.ones((3, 3), np.uint8))
        return cv2.morphologyEx(expanded, cv2.MORPH_OPEN, np.ones((h, w), np.uint8))

    horizontal = rules(max(45, width // 22), 1)
    vertical = rules(1, max(45, height // 36))
    _, labels, stats, _ = cv2.connectedComponentsWithStats(horizontal | vertical)
    del labels
    tables = []
    for x, y, w, h, _ in stats[1:]:
        if w < width * .18 or h < height * .05:
            continue
        xs = [int(x) + p for p in ruling_positions(vertical[y:y+h, x:x+w], 0)]
        ys = [int(y) + p for p in ruling_positions(horizontal[y:y+h, x:x+w], 1)]
        if not (3 <= len(xs) <= 33 and 3 <= len(ys) <= 121 and len(xs) * len(ys) <= 1200):
            continue
        if (xs[-1] - xs[0] < .94 * w or ys[-1] - ys[0] < .94 * h
                or min(np.diff(xs)) < width / 120 or min(np.diff(ys)) < height / 240):
            continue
        tables.append((xs, ys))
    return sorted(tables, key=lambda grid: grid[1][0])


def recheck_form_line(image, text, score, box, tables):
    left, top, right, bottom = map(int, box)
    height = bottom - top
    if height <= 0 or right - left < 3 * height or not HAN_CHARACTER.search(text):
        return text
    # A detector can miss a leading glyph on a tightly spaced line outside the grid.
    # Only restore a Han prefix when there is ink there and the rest matches exactly.
    aligned = [xs[0] for xs, ys in tables if not ys[0] <= (top + bottom) / 2 <= ys[-1]
               and .45 * height < left - xs[0] < 1.35 * height]
    start = min(aligned, default=left)
    if start != left and np.count_nonzero(image[top:bottom, start:left, 0] < 128) < height ** 2 * .045:
        start = left
    if start == left and (score >= .98 or not text.endswith(tuple("，。：；"))):
        return text
    crop = image[max(0, top-1):bottom+1, max(0, start-5 if start < left else left):right+4]
    pad = max(3, round(height * .24))
    crop = cv2.copyMakeBorder(crop, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    result, = line_recognizer().predict(crop)
    candidate = result["rec_text"].replace("☐", "□")
    if result["rec_score"] >= .98 and candidate:
        if (start < left and candidate[1:] == text and HAN_CHARACTER.fullmatch(candidate[0])
                and candidate[0] not in HAN_NUMERALS):
            return candidate
        if (result["rec_score"] > score + .01 and candidate[:-1] == text[:-1]
                and candidate[-1] in "，。：；" and text[-1] in "，。：；"):
            return candidate
    return text


def checked_lines(image, result, tables=()):
    for text, score, box in zip(result["rec_texts"], result["rec_scores"], result["rec_boxes"], strict=True):
        left, top, right, bottom = map(int, box)
        height = bottom - top
        if tables:
            form_line = recheck_form_line(image, text, score, box, tables)
            if form_line != text:
                yield form_line
                continue
        if score >= 0.99 or not HAN_CHARACTER.search(text) or height <= 0 or right - left < 3 * height:
            yield text
            continue

        # Recheck horizontal Chinese lines from the original pixels. The extra space preserves
        # strokes near the detector's edges without using the tight, perspective-warped crop.
        margin = max(2, round(height * 0.07))
        crop = image[max(0, top - margin):bottom + margin, max(0, left - margin):right + margin]
        border = max(4, round(height * 0.27))
        crop = cv2.copyMakeBorder(crop, border, border, border, border, cv2.BORDER_CONSTANT, value=(255, 255, 255))
        recheck, = line_recognizer().predict(crop)
        candidate = recheck["rec_text"]
        changes = [(old, new) for old, new in zip(text, candidate) if old != new]
        # Accept one well-supported Han substitution. Leave numbers, Latin text and punctuation
        # to the first pass, and do not apply insertions or deletions automatically.
        if (recheck["rec_score"] >= max(0.98, score + 0.01) and len(text) == len(candidate)
                and len(changes) == 1
                and all(HAN_CHARACTER.fullmatch(char) and char not in HAN_NUMERALS for char in changes[0])):
            yield candidate
        else:
            yield text


def dense_print(gray, boxes):
    """Estimate stroke weight from long CJK lines, excluding labels and fill-in blanks."""
    coverage = []
    for text, x, y, right, bottom in boxes:
        height = bottom - y
        count = len(HAN_CHARACTER.findall(text))
        if count < 8 or height <= 0 or not .55 * count <= (right - x) / height <= 1.5 * len(text):
            continue
        crop = gray[max(0, y):bottom, max(0, x):right]
        if crop.size:
            coverage.append(1 - cv2.mean(crop)[0] / 255)
    return len(coverage) >= 3 and float(np.median(coverage)) >= .225


def scan_pages(src, pages):
    ocr = PaddleOCR(
        **ENGINE_OPTIONS,
        text_detection_model_name=DETECTION_MODEL,
        text_detection_model_dir=str(MODELS / DETECTION_MODEL),
        text_recognition_model_name=RECOGNITION_MODEL,
        text_recognition_model_dir=str(MODELS / RECOGNITION_MODEL),
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        text_det_limit_type="max",
        text_det_limit_side_len=1600,
    )
    prefix = src.with_name("scan")
    image = prefix.with_suffix(".png")
    for page in pages:
        # Keep one rendered page on disk. The long edge is approximately 300 dpi for A4.
        subprocess.run(["pdftoppm", "-f", page, "-l", page, "-cropbox", "-scale-to", "3508",
                        "-singlefile", "-gray", "-png", src, prefix], check=True)
        gray = cv2.imread(str(image), cv2.IMREAD_GRAYSCALE)
        tables = ruled_tables(gray)
        pixels = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
        result, = ocr.predict(pixels)
        lines = list(checked_lines(pixels, result, tables))
        if tables:
            boxes = [[text, *map(int, box)] for text, box in zip(lines, result["rec_boxes"], strict=True)]
            yield {"width": pixels.shape[1], "height": pixels.shape[0], "tables": tables,
                   "lines": boxes, "dense_print": dense_print(gray, boxes)}
        else:
            yield "\n".join(lines)
        del result, pixels, gray
        image.unlink()


if __name__ == "__main__":
    source, output, *page_numbers = sys.argv[1:]
    text = list(scan_pages(Path(source), page_numbers))
    Path(output).write_text(json.dumps(text, ensure_ascii=False), encoding="utf-8")
