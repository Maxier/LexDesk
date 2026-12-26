"""Run as the converter's entry process, with the same init setting as the service."""
import io
import tempfile
import time
import unittest
from pathlib import Path

from docx import Document
from converter import convert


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
