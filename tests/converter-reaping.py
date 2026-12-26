"""Run as the converter's entry process, with the same init setting as the service."""
import io
import tempfile
import time
import unittest
from pathlib import Path
from threading import Timer
from unittest.mock import Mock, patch

from docx import Document
from converter import Handler, convert, slot


def zombies():
    processes = []
    for path in Path("/proc").glob("[0-9]*/stat"):
        try:
            name, state, *_ = path.read_text().split()[1:]
        except FileNotFoundError:
            continue
        if state == "Z":
            processes.append(name)
    return processes


class ConverterLifetime(unittest.TestCase):
    @staticmethod
    def request():
        handler = Handler.__new__(Handler)
        handler.path = "/convert/docx"
        handler.headers = {"Content-Length": "2"}
        handler.connection = Mock()
        handler.rfile = io.BytesIO(b"QA")
        statuses = []
        def capture(status, *_):
            free = slot.acquire(blocking=False)
            if free:
                slot.release()
            statuses.append((status, free))
        handler.reply = capture
        with patch("converter.convert", return_value=b"%PDF-test"):
            handler.do_POST()
        return statuses

    def test_reply_does_not_block_the_next_conversion(self):
        self.assertEqual(self.request(), [(200, True)])

    def test_brief_contention_waits_for_the_existing_conversion(self):
        self.assertTrue(slot.acquire(blocking=False))
        timer = Timer(0.15, slot.release)
        timer.start()
        try:
            self.assertEqual(self.request(), [(200, True)])
        finally:
            timer.join()

    def test_office_helpers_are_reaped(self):
        document = Document()
        document.add_paragraph("QA")
        data = io.BytesIO()
        document.save(data)
        for _ in range(2):
            with tempfile.TemporaryDirectory() as directory:
                pdf = convert("docx", data.getvalue(), Path(directory))
                self.assertTrue(pdf.startswith(b"%PDF-"))
        for _ in range(20):
            if not zombies():
                return
            time.sleep(0.1)
        self.assertEqual(zombies(), [])


if __name__ == "__main__":
    unittest.main()
