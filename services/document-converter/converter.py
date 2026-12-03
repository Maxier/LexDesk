"""Internal, single-job conversion endpoint. The OA API owns identity and file history."""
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
import stamp


MAX_INPUT = 10 * 1024 * 1024
MAX_OUTPUT = 24 * 1024 * 1024
slot = BoundedSemaphore(1)


def run(args, deadline):
    with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          start_new_session=True) as proc:
        try:
            out, _ = proc.communicate(timeout=max(0.1, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
            raise ValueError("转换超时，请缩小文件后重试")
        if proc.returncode:
            raise ValueError("无法读取文档，请确认文件完整且已解除密码保护")
        return out


def editable_word(src, output, deadline):
    info = run(["pdfinfo", src], deadline)
    pages = re.search(rb"(?m)^Pages:\s+(\d+)", info)
    if not pages or not 1 <= int(pages[1]) <= 60:
        raise ValueError("PDF 转 Word 支持 1 至 60 页")
    document = Document()
    has_text = False
    for n in range(1, int(pages[1]) + 1):
        flags = ["-f", str(n), "-l", str(n)]
        text = run(["pdftotext", *flags, "-layout", "-enc", "UTF-8", src, "-"], deadline)
        if not text.strip():
            prefix = src.parent / "scan"
            run(["pdftoppm", *flags, "-scale-to", "2200", "-singlefile", "-png", src, prefix], deadline)
            text = run(["tesseract", prefix.with_suffix(".png"), "stdout", "-l", "chi_sim+eng"], deadline)
        if n > 1:
            document.add_page_break()
        for line in text.decode("utf-8", "replace").strip().splitlines():
            line = re.sub(r"[\x00-\x08\x0b-\x1f\ufffe\uffff]", "", line)
            if line.strip():
                document.add_paragraph(line.rstrip())
                has_text = True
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

    def reply(self, status, data, pages=None):
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        if pages:
            self.send_header("X-Page-Count", str(pages))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        ext = self.path.removeprefix("/convert/")
        stamping = re.fullmatch(r"/seal/(preview|apply)/(docx|pdf)", self.path)
        check_image = self.path == "/seal/validate-image"
        if not stamping and not check_image and (self.path != "/convert/" + ext or ext not in ("docx", "xlsx", "pdf")):
            return self.send_error(404)
        if not slot.acquire(blocking=False):
            return self.reply(503, "转换服务正忙，请稍后重试".encode())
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
                return self.reply(200, stamp.validate_image(data).encode())
            with tempfile.TemporaryDirectory() as temp:
                if stamping:
                    mode, ext = stamping.groups()
                    original = int(self.headers["X-Original-Length"])
                    page = int(self.headers["X-Page"])
                    if not 0 < original <= size or size-original > 2*1024**2:
                        raise ValueError("合同或印章文件长度无效")
                    reader = stamp.prepare(ext, data[:original], Path(temp), convert)
                    if mode == "preview":
                        result = stamp.render(reader, page, Path(temp), run)
                    else:
                        result = stamp.apply(reader, page, data[original:], *(float(self.headers["X-"+k]) for k in ("Left","Top","Width")))
                    self.reply(200, result, len(reader.pages))
                else:
                    self.reply(200, convert(ext, data, Path(temp)))
        except (ValueError, TimeoutError) as error:
            self.reply(422, str(error).encode())
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self.reply(500, "转换失败，请检查文件并重试".encode())
        finally:
            slot.release()


if __name__ == "__main__":
    ThreadingHTTPServer(("", 8080), Handler).serve_forever()
