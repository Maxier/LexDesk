"""Internal, single-job conversion endpoint. The OA API owns identity and file history."""
import hashlib
import json
import os
import re
import signal
import subprocess
import tempfile
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore

from docx import Document
from docx.oxml.ns import qn
from docx.shared import Pt
from scan_form import write_form
import stamp


MAX_INPUT = 10 * 1024 * 1024
MAX_OUTPUT = 24 * 1024 * 1024
slot = BoundedSemaphore(1)
UNMAPPED_GLYPH = re.compile(r"[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f\ue000-\uf8ff\ufffd-\uffff\U000f0000-\U0010fffd]|\(cid:\d+\)")
HAN = r"\u3400-\u9fff"
CJK_SPACING = re.compile(rf"(?<=[{HAN}，。、；：！？（）《》]) (?=[{HAN}，。、；：！？（）《》])")
LIST_ITEM = re.compile(r"^(?:[（(][一二三四五六七八九十\d]+[）)]|[一二三四五六七八九十\d]+[.、．)）]|[•●])")


def run(args, deadline, *, failure_message="无法读取文档，请确认文件完整且已解除密码保护"):
    with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          start_new_session=True) as proc:
        try:
            out, _ = proc.communicate(timeout=max(0.1, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
            raise ValueError("转换超时，请缩小文件后重试")
        if proc.returncode:
            raise ValueError(failure_message)
        return out


def native_page_text(src, page, deadline):
    flags = ["-f", str(page), "-l", str(page)]
    native = run(["pdftotext", *flags, "-layout", "-nopgbrk", "-enc", "UTF-8", src, "-"], deadline)
    native = native.decode("utf-8", "replace")
    visible = sum(not char.isspace() for char in native)
    unmapped = sum(len(match[0]) for match in UNMAPPED_GLYPH.finditer(native))
    # A broken ToUnicode map can return nonempty text made of private-use glyphs or CID placeholders.
    if visible and unmapped * 10 < visible:
        return native


def scan_page_texts(src, pages, deadline):
    output = src.with_name("scan-text.json")
    run(["/usr/local/bin/python", Path(__file__).with_name("scan_ocr.py"), src, output, *map(str, pages)],
        deadline, failure_message="扫描文字识别失败，请检查文件后重试")
    return json.loads(output.read_text(encoding="utf-8"))


def editable_paragraphs(text):
    paragraph = previous = ""
    previous_indent = 0
    for raw_line in text.splitlines():
        line = raw_line.strip()
        indent = len(raw_line) - len(raw_line.lstrip())
        # Rejoin likely Chinese prose wraps. Keep standalone fields, numbered clauses and rows
        # with column spacing on their own lines.
        wrapped = (previous and line and previous_indent <= indent <= previous_indent + 4
                   and len(re.findall(rf"[{HAN}]", previous)) >= 18
                   and not previous.endswith(tuple("。！？；：.!?;:"))
                   and not re.search(r"\t| {2,}", previous + "\n" + line)
                   and not LIST_ITEM.match(line) and re.match(rf"^[{HAN}]", line)
                   and (len(line) >= 12 or line.endswith(tuple("。！？；.!?;"))))
        if wrapped:
            paragraph += line
        else:
            if paragraph:
                yield paragraph
            paragraph = raw_line.rstrip() if line else ""
        previous = line
        previous_indent = indent
    if paragraph:
        yield paragraph


def editable_word(src, output, deadline):
    info = run(["pdfinfo", "-f", "1", "-l", "60", src], deadline)
    pages = re.search(rb"(?m)^Pages:\s+(\d+)", info)
    if not pages or not 1 <= int(pages[1]) <= 60:
        raise ValueError("PDF 转 Word 支持 1 至 60 页")
    document = Document()
    dimensions = {int(n): (float(w), float(h)) for n, w, h in re.findall(
        rb"(?m)^Page\s+(\d+) size:\s+([\d.]+) x ([\d.]+) pts", info)}
    section = document.sections[0]
    original_layout = {name: getattr(section, name) for name in (
        "page_width", "page_height", "top_margin", "bottom_margin", "left_margin", "right_margin")}
    normal = document.styles["Normal"]
    normal.element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:eastAsia"), "SimSun")
    normal.paragraph_format.space_after = Pt(3)
    texts = [native_page_text(src, n, deadline) for n in range(1, int(pages[1]) + 1)]
    scanned = [n for n, text in enumerate(texts, start=1) if text is None]
    if scanned:
        for n, text in zip(scanned, scan_page_texts(src, scanned, deadline), strict=True):
            if isinstance(text, dict):
                text["lines"] = [[CJK_SPACING.sub("", value), *box] for value, *box in text["lines"] if value.strip()]
                texts[n - 1] = text
            else:
                texts[n - 1] = CJK_SPACING.sub("", text)
    has_text = False
    for n, text in enumerate(texts, start=1):
        separate = n > 1 and (isinstance(text, dict) or isinstance(texts[n-2], dict))
        if separate:
            section = document.add_section()
            separator = document.paragraphs[-1].paragraph_format
            separator.space_before = separator.space_after = Pt(0)
            separator.line_spacing = Pt(1)
            for name, value in original_layout.items():
                setattr(section, name, value)
        if isinstance(text, dict):
            w, h = dimensions.get(n, (595, 842))
            if (w > h) != (text["width"] > text["height"]):
                w, h = h, w
            write_form(document, text, w)
            has_text |= bool(text["lines"])
            continue
        text = re.sub(r"[\x00-\x08\x0b-\x0c\x0e-\x1f\ufffe\uffff]", "", text)
        paragraphs = list(editable_paragraphs(text))
        has_text |= bool(paragraphs)
        for index, paragraph in enumerate(paragraphs or [""]):
            item = document.add_paragraph(paragraph)
            if n > 1 and not separate and index == 0:
                item.paragraph_format.page_break_before = True
    if not has_text:
        raise ValueError("未识别到可编辑文字，请检查扫描清晰度")
    document.save(output)


def convert(ext, data, directory):
    src = directory / ("source." + ext)
    src.write_bytes(data)
    deadline = time.monotonic() + 100
    if ext == "pdf":
        if not data.startswith(b"%PDF-"):
            raise ValueError("请选择有效的 PDF 文件")
        output = directory / "result.docx"
        editable_word(src, output, deadline)
    else:
        if ext == "doc":
            if not data.startswith(bytes.fromhex("D0CF11E0A1B11AE1")) or "WordDocument".encode("utf-16le") not in data:
                raise ValueError("请选择有效的 Word DOC 文件")
        else:
            try:
                with zipfile.ZipFile(src) as archive:
                    entry = "word/document.xml" if ext == "docx" else "xl/workbook.xml"
                    if entry not in archive.namelist() or sum(x.file_size for x in archive.infolist()) > 80 * 1024**2:
                        raise ValueError("文件格式不匹配或解压体积过大")
            except zipfile.BadZipFile:
                raise ValueError("请选择未加密的 DOCX 或 XLSX 文件")
        profile = (directory / "profile").as_uri()
        run(["soffice", "-env:UserInstallation=" + profile, "--headless", "--convert-to",
             "pdf", "--outdir", directory, src], deadline)
        output = directory / "source.pdf"
    if not output.is_file() or not 0 < output.stat().st_size <= MAX_OUTPUT:
        raise ValueError("转换结果为空或超过 24 MB")
    return output.read_bytes()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_error(404) if self.path != "/ready" else self.reply(200, b"ok")

    def reply(self, status, data, pages=None, box=None, page_hash=None):
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        if pages:
            self.send_header("X-Page-Count", str(pages))
        if page_hash:
            self.send_header("X-Page-Hash", page_hash)
        if box:
            self.send_header("X-Seal-Width", str(box[0]))
            self.send_header("X-Seal-Height", str(box[1]))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        ext = self.path.removeprefix("/convert/")
        stamping = re.fullmatch(r"/seal/(preview|apply|opinion-preview|opinion-apply)/(docx|pdf|doc)", self.path)
        check_image = self.path == "/seal/validate-image"
        if not stamping and not check_image and (self.path != "/convert/" + ext or ext not in ("docx", "xlsx", "pdf")):
            return self.send_error(404)
        # Independent API processes can share this worker. Allow a short handoff
        # without running two memory-intensive conversions at the same time.
        if not slot.acquire(timeout=2):
            return self.reply(503, "转换服务正忙，请稍后重试".encode())
        try:
            try:
                response = self.process_document(ext, stamping, check_image)
            finally:
                # Cleanup must finish and the slot must be available before
                # the client can receive success and start the next request.
                slot.release()
            self.reply(*response)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def process_document(self, ext, stamping, check_image):
        try:
            size = int(self.headers.get("Content-Length", 0))
            if check_image and not 0 < size <= 2 * 1024**2:
                raise ValueError("印章图片须在 2 MB 以内")
            if not 0 < size <= (130 * 1024**2 if stamping else MAX_INPUT):
                raise ValueError("合同和章图合计须在 130 MB 以内" if stamping else "文件大小须在 10 MB 以内")
            self.connection.settimeout(15)
            data = self.rfile.read(size)
            if len(data) != size:
                raise ValueError("文件上传不完整")
            if check_image:
                return 200, stamp.validate_image(data).encode()
            with tempfile.TemporaryDirectory() as temp:
                if stamping:
                    mode, ext = stamping.groups()
                    original = int(self.headers["X-Original-Length"])
                    page = int(self.headers["X-Page"])
                    if not 0 < original <= size or size-original > 2*1024**2:
                        raise ValueError("合同或印章文件长度无效")
                    reader = stamp.prepare(ext, data[:original], Path(temp), convert)
                    box = page_hash = None
                    if mode.startswith("opinion-"):
                        if mode == "opinion-preview" and page == 0:
                            page = len(reader.pages)
                        box = stamp.opinion_size(reader, page, data[original:])
                        # Word fields and pagination may change on re-conversion. Compare the visible
                        # page, not PDF metadata such as creation timestamps.
                        result = stamp.render(reader, page, Path(temp), run)
                        page_hash = hashlib.sha256(f"{page}/{len(reader.pages)}:".encode() + result).hexdigest()
                        if mode == "opinion-apply" and page_hash != self.headers.get("X-Page-Hash"):
                            raise ValueError("预览后的文书版面已变化，请退补后重新定位")
                        if mode == "opinion-apply" and not all(
                            abs(actual - float(self.headers["X-" + name])) < 1e-7
                            for actual, name in zip(box, ("Width", "Height"))
                        ):
                            raise ValueError("文书版面或印章尺寸已变化，请退补后重新定位")
                    if mode == "preview":
                        result = stamp.render(reader, page, Path(temp), run)
                    elif mode.endswith("apply"):
                        result = stamp.apply(reader, page, data[original:], *(float(self.headers["X-"+k]) for k in ("Left","Top","Width")))
                    return 200, result, len(reader.pages), box, page_hash
                return 200, convert(ext, data, Path(temp))
        except (ValueError, TimeoutError) as error:
            return 422, str(error).encode()
        except (BrokenPipeError, ConnectionResetError):
            raise
        except Exception:
            return 500, "转换失败，请检查文件并重试".encode()


if __name__ == "__main__":
    ThreadingHTTPServer(("", 8080), Handler).serve_forever()
