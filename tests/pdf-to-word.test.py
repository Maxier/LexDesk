"""Run with the document-converter image's Python and system tools."""
import io
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader, PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from converter import convert, run
from scan_form import write_form


TITLE = "诉讼费用退费账户确认书"
FIRST_LINE = "1. 当事人应当如实提供用于接收诉讼费用退费的有效银行账号，"
CONTINUED_LINE = "并签字确认。"


def font_match(family):
    return subprocess.check_output(["fc-match", "-f", "%{file}\n%{index}", family], text=True).splitlines()


def native_pdf():
    data = io.BytesIO()
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    pdf = Canvas(data, pagesize=A4)
    pdf.setFont("STSong-Light", 12)
    for index, line in enumerate((TITLE, FIRST_LINE, CONTINUED_LINE, "2. 联系电话：12345678901")):
        pdf.drawString(60, 780 - index * 16, line)
    pdf.showPage()
    pdf.setFont("Helvetica", 12)
    pdf.drawString(60, 780, "Reference ABC-123")
    pdf.save()
    return data.getvalue()


def scanned_pdf():
    font_path, face = font_match("Noto Serif CJK SC")
    font = ImageFont.truetype(font_path, size=48, index=int(face))
    image = Image.new("L", (2480, 3508), "white")
    draw = ImageDraw.Draw(image)
    for index, line in enumerate((TITLE, "请核对退费银行账号", "Reference ABC-123")):
        draw.text((260, 340 + index * 110), line, font=font, fill=0)

    data = io.BytesIO()
    pdf = Canvas(data, pagesize=A4)
    pdf.drawImage(ImageReader(image), 0, 0, width=A4[0], height=A4[1])
    pdf.showPage()
    pdf.setFont("Helvetica", 12)
    pdf.drawString(60, 780, "Native page between scans")
    pdf.showPage()
    pdf.drawImage(ImageReader(image), 0, 0, width=A4[0], height=A4[1])
    # An invisible, nonempty text layer whose font map points to private-use characters.
    font_path, _ = font_match("Liberation Sans")
    pdfmetrics.registerFont(TTFont("BrokenMap", font_path))
    hidden = pdf.beginText(60, 780)
    hidden.setFont("BrokenMap", 12)
    hidden.setTextRenderMode(3)
    hidden.textLine("BBBBBB")
    pdf.drawText(hidden)
    pdf.save()
    pdf_reader = PdfReader(data)
    writer = PdfWriter(clone_from=pdf_reader)
    fonts = writer.pages[2]["/Resources"]["/Font"]
    for font in fonts.values():
        font = font.get_object()
        if "/ToUnicode" in font:
            stream = DecodedStreamObject()
            stream.set_data(font["/ToUnicode"].get_data().replace(b"<42> <0042>", b"<42> <E042>"))
            font[NameObject("/ToUnicode")] = stream
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def scanned_form_pdf():
    font_path, face = font_match("Noto Serif CJK SC")
    font = ImageFont.truetype(font_path, size=52, index=int(face))
    image = Image.new("L", (2480, 3508), "white")
    draw = ImageDraw.Draw(image)
    draw.text((1040, 240), "登记确认书", font=font, fill=0)
    for x in [260, 810, 2210]:
        draw.line((x, 420, x-6, 1670), fill=0, width=4)
    for y in [420, 630, 1130, 1390, 1670]:
        draw.line((255, y, 2210, y+3), fill=0, width=4)
    for y, text in [(480, "姓名"), (830, "告知事项"), (1210, "收款账号"), (1480, "日期")]:
        draw.text((390, y), text, font=font, fill=0)
    draw.text((870, 705), "请准确填写收款信息。", font=font, fill=0)
    draw.text((870, 945), "请核对开户银行。", font=font, fill=0)
    draw.text((260, 1770), "经办人签字", font=font, fill=0)
    data = io.BytesIO()
    pdf = Canvas(data, pagesize=A4)
    pdf.drawString(60, 780, "Text before form")
    pdf.showPage()
    pdf.drawImage(ImageReader(image), 0, 0, width=A4[0], height=A4[1])
    pdf.showPage()
    pdf.drawString(60, 780, "Text after form")
    pdf.save()
    return data.getvalue()


class PdfToWordTest(unittest.TestCase):
    def test_wide_scanned_title_fits_word_including_final_character_spacing(self):
        # Layout units are points. Word includes the trailing spacing on every run.
        page = {"width": 595, "height": 842,
                "tables": [([90, 190, 510], [144, 350, 698])],
                "lines": [["示例市人民法院登记表", 88, 72, 514, 101],
                          ["申请人", 113, 245, 160, 263],
                          ["签字", 390, 794, 424, 810],
                          ["时间：年月日", 390, 812, 509, 831]]}
        document = Document()
        write_form(document, page, 595)
        title = document.paragraphs[0]
        self.assertEqual(title.text, page["lines"][0][0])
        def spacing(run):
            e = run._r.find("w:rPr/w:spacing", run._r.nsmap)
            return int(e.get(qn("w:val"))) / 20 if e is not None else 0
        advance = sum(len(run.text) * (run.font.size.pt + spacing(run)) for run in title.runs)
        self.assertGreater(advance, 380)
        self.assertLess(advance, 420)
        self.assertEqual(spacing(title.runs[-1]), 0)
        section = document.sections[0]
        used = section.top_margin.pt + sum(r.height.pt for r in document.tables[0].rows)
        for p in document.paragraphs:
            fmt = p.paragraph_format
            used += fmt.space_before.pt + fmt.line_spacing.pt + fmt.space_after.pt
        # Reserve the actual bottom margin and room for Word's final paragraph.
        # An unconditional 32pt reserve used to displace the entire scanned page.
        self.assertGreaterEqual(section.page_height.pt - used, section.bottom_margin.pt + 7)
        self.assertAlmostEqual(section.top_margin.pt, 72, delta=9)

    def test_scanned_clauses_keep_printed_lines_and_full_size_checkboxes(self):
        # Three columns, two related lines in a single clause, and a second option.
        page = {"width": 595, "height": 842, "dense_print": True,
                "tables": [([52, 115, 221, 543], [110, 150, 220, 260])],
                "lines": [["授权登记", 250, 61, 340, 83],
                          ["委托人", 61, 123, 106, 138],
                          ["办理范围", 55, 176, 111, 191],
                          ["□委托事项包括材料提交、文书签收、一审、二审、", 226, 158, 527, 170],
                          ["再审。", 226, 176, 262, 188],
                          ["□仅提交申请材料。", 226, 194, 330, 206],
                          ["□已确认", 53, 280, 120, 296],
                          ["签字：", 390, 760, 436, 775],
                          ["日期：年月日", 390, 782, 541, 797]]}
        doc = Document()
        write_form(doc, page, 595)
        table = doc.tables[0]
        self.assertAlmostEqual(sum(r.height.pt + .5 for r in table.rows), 150, delta=.1)
        first, second = table.cell(1, 2).paragraphs
        self.assertEqual(first.text, page["lines"][3][0] + "\n再审。")
        self.assertEqual(second.text, "□仅提交申请材料。")
        for p in (first, second, doc.paragraphs[1]):
            symbol, text = p.runs[:2]
            self.assertEqual(symbol.text, "□")
            self.assertEqual(symbol.font.name, "SimSun")
            self.assertEqual(symbol.font.size, text.font.size)
        self.assertTrue(first.runs[1].bold)
        self.assertEqual(first.runs[1].font.size.pt, 12)
        self.assertEqual(table.cell(0, 1).text, "")
        table.cell(0, 1).text = "示例申请人"
        stream = io.BytesIO()
        doc.save(stream)
        with tempfile.TemporaryDirectory() as temp:
            rendered = PdfReader(io.BytesIO(convert("docx", stream.getvalue(), Path(temp))))
        self.assertEqual(len(rendered.pages), 1)
        self.assertIn("示例申请人", rendered.pages[0].extract_text().replace(" ", ""))

    def test_dense_cell_preserves_point_size_with_horizontal_fit(self):
        page = {"width": 600, "height": 800,
                "tables": [([80, 165, 400], [120, 165, 205])],
                "lines": [["一二三四五六七八九十一二三四五六七八九十", 168, 125, 397, 138],
                          ["一二三四五六七八九十", 168, 144, 284, 157]]}
        doc = Document()
        write_form(doc, page, 600)
        p = doc.tables[0].cell(0, 1).paragraphs[0]
        self.assertEqual(p.text.count("\n"), 1)
        self.assertEqual(p.runs[0].font.size.pt, 13)
        self.assertFalse(p.runs[0].bold)
        width = p.runs[0]._r.xpath("./w:rPr/w:w")[0]
        self.assertLess(int(width.get(qn("w:val"))), 100)

    def test_native_text_wraps_and_page_break(self):
        with tempfile.TemporaryDirectory() as temp:
            result = Document(io.BytesIO(convert("pdf", native_pdf(), Path(temp))))
        lines = [item.text.strip() for item in result.paragraphs]
        self.assertEqual(lines, [TITLE, FIRST_LINE + CONTINUED_LINE, "2. 联系电话：12345678901", "Reference ABC-123"])
        self.assertTrue(result.paragraphs[-1].paragraph_format.page_break_before)

    def test_ocr_scanned_page_and_broken_text_layer(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            source = directory / "scan.pdf"
            source.write_bytes(scanned_pdf())
            extracted = run(["pdftotext", "-f", "3", "-l", "3", source, "-"], time.monotonic() + 10)
            self.assertIn("\ue042", extracted.decode())
            result = Document(io.BytesIO(convert("pdf", source.read_bytes(), directory)))
        lines = [item.text.strip() for item in result.paragraphs]
        scanned_page = [TITLE, "请核对退费银行账号", "Reference ABC-123"]
        self.assertEqual(lines, scanned_page + ["Native page between scans"] + scanned_page)
        self.assertTrue(result.paragraphs[3].paragraph_format.page_break_before)
        self.assertTrue(result.paragraphs[4].paragraph_format.page_break_before)

    def test_scanned_grid_preserves_blank_cells_and_surrounding_text(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            word = convert("pdf", scanned_form_pdf(), directory)
            result = Document(io.BytesIO(word))
            self.assertEqual(len(result.tables), 1)
            table = result.tables[0]
            self.assertEqual((len(table.rows), len(table.columns)), (4, 2))
            self.assertEqual([row.cells[0].text for row in table.rows], ["姓名", "告知事项", "收款账号", "日期"])
            self.assertEqual(table.cell(1, 1).text, "请准确填写收款信息。\n请核对开户银行。")
            self.assertTrue(all(not table.cell(i, 1).text for i in (0, 2, 3)))
            self.assertEqual([p.text for p in result.paragraphs if p.text],
                             ["Text before form", "登记确认书", "经办人签字", "Text after form"])
            self.assertEqual(len(result.inline_shapes), 0)
            rendered = PdfReader(io.BytesIO(convert("docx", word, directory)))
            self.assertEqual(len(rendered.pages), 3)


if __name__ == "__main__":
    unittest.main()
