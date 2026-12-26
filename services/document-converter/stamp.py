"""Place a raster seal on the visible page of an approved contract."""
import io
import math
import time

from PIL import Image
from pypdf import PdfReader, PdfWriter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas


def validate_image(data):
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.format not in ("PNG", "JPEG") or image.width * image.height > 16_000_000:
                raise ValueError("请上传 1600 万像素以内的 PNG 或 JPG 印章图片")
            media_type = Image.MIME[image.format]
            image.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
        return media_type
    except (OSError, SyntaxError, Image.DecompressionBombError) as error:
        raise ValueError("无法读取印章图片，请重新选择 PNG 或 JPG 文件") from error


def prepare(ext, data, directory, convert):
    if ext == "pdf" and data.startswith(b"%PDF-"):
        pdf = data
    elif ext in ("docx", "doc"):
        pdf = convert(ext, data, directory)
    else:
        raise ValueError("文书须为 PDF、DOC 或 DOCX")
    reader = PdfReader(io.BytesIO(pdf))
    if reader.is_encrypted or not 1 <= len(reader.pages) <= 3000:
        raise ValueError("请选择未加密且不超过 3000 页的文书")
    return reader


def render(reader, number, directory, run):
    page = prepare_page(reader, number)
    writer = PdfWriter()
    writer.add_page(page)
    one = directory / "preview.pdf"
    with one.open("wb") as output:
        writer.write(output)
    prefix = directory / "preview"
    run(["pdftoppm", "-cropbox", "-scale-to", "1100", "-singlefile", "-png", one, prefix], time.monotonic() + 40)
    return prefix.with_suffix(".png").read_bytes()


def prepare_page(reader, number):
    if not 1 <= number <= len(reader.pages):
        raise ValueError("页码超出文书范围")
    page = reader.pages[number - 1]
    if page.rotation:
        page.transfer_rotation_to_content()
    return page


def opinion_size(reader, number, image):
    # The preview and final document use the same visible page dimensions.
    page = prepare_page(reader, number)
    box = page.cropbox
    with Image.open(io.BytesIO(image)) as seal:
        ratio = seal.height / seal.width
    width = min(42 / 25.4 * 72, float(box.width) * .45, float(box.height) * .45 / ratio)
    return width / float(box.width), width * ratio / float(box.height)


def apply(reader, number, image, left, top, width):
    page = prepare_page(reader, number)
    box = page.cropbox
    w, h = float(box.width), float(box.height)
    with Image.open(io.BytesIO(image)) as seal:
        if seal.format not in ("PNG", "JPEG") or seal.width * seal.height > 16000000:
            raise ValueError("请使用 PNG 或 JPG 印章图片（不超过 1600 万像素）")
        height = width * w * seal.height / (h * seal.width)
        if not all(math.isfinite(v) for v in (left, top, width, height)) or not (
            0 < width <= 1 and 0 <= left <= 1 - width + 1e-7 and 0 <= top <= 1 - height + 1e-7
        ):
            raise ValueError("请将印章完整放在页面内")
        layer = io.BytesIO()
        canvas = Canvas(layer, pagesize=(w, h))
        canvas.drawImage(ImageReader(seal.convert("RGBA")), left*w, (1-top-height)*h,
                         width*w, height*h, mask="auto")
        canvas.save()
    writer = PdfWriter()
    writer.append(reader)
    overlay = PdfReader(layer).pages[0]
    writer.pages[number - 1].merge_translated_page(overlay, float(box.left), float(box.bottom))
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()
