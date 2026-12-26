"""Turn OCR boxes and ruled grids into editable Word form pages."""
import re
from bisect import bisect_right
from statistics import median
from unicodedata import east_asian_width

from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor


HAN = re.compile(r"[\u3400-\u9fff]")
CHECKBOX_FONTS = {"□": "SimSun", "☐": "Segoe UI Symbol", "☑": "Segoe UI Symbol", "☒": "Segoe UI Symbol"}


def units(text):
    return sum(1 if east_asian_width(c) in "WFA" or c in CHECKBOX_FONTS else .55 for c in text)


def line_groups(boxes):
    """Combine pieces on a baseline without joining adjacent lines or cells."""
    groups = []
    for box in sorted(boxes, key=lambda b: b[2] + b[4]):
        if groups:
            last = groups[-1][0]
            if abs(box[2] + box[4] - last[2] - last[4]) < min(box[4]-box[2], last[4]-last[2]):
                groups[-1].append(box)
                continue
        groups.append([box])
    for group in groups:
        group.sort(key=lambda b: b[1])
        text, left, top, right, bottom = group[0]
        for part, x, y, end, base in group[1:]:
            gap = min(16, round((x-right) / max(1, .82 * (bottom-top))))
            text += "　" * max(0, gap) + part
            top, right, bottom = min(top, y), max(right, end), max(bottom, base)
        # Preserve space for handwritten entries that a text recognizer collapses.
        text = re.sub(r"(?<![0-9０-９])年\s*月\s*日", "年　月　日", text)
        text = re.sub(r"(?<=[于：:])\s*年　月　日", "　　年　月　日", text)
        text = re.sub(r"（\s*）", "（　）", text)
        yield text, left, top, right, bottom


def add_line(p, text, size, *, title=False, spread=0, bold=False, stretch=100):
    # In a Latin typeface the empty square can be less than half an em.
    # Give checkboxes a CJK face and their own full-width, editable run.
    parts = re.split(r"([□☐☑☒])", text)
    bold = bold and bool(HAN.search(text))
    face = "FangSong" if bold else "SimSun"
    if title and spread > 0 and len(text) > 1:
        # Word counts the tracking after the last character as well.
        parts = [text[:-1], text[-1]]
    for i, part in enumerate(parts):
        if not part and text:
            continue
        checkbox = CHECKBOX_FONTS.get(part)
        run = p.add_run(part)
        run.font.name = checkbox or (face if bold else "Times New Roman")
        run.font.size = Pt(max(5, int(size * 2) / 2))
        run.bold = (title or bold) and not checkbox
        props = run._element.get_or_add_rPr()
        props.get_or_add_rFonts().set(qn("w:eastAsia"), checkbox or face)
        if title:
            run.font.color.rgb = RGBColor(0, 0, 0)
            gap = OxmlElement("w:spacing")
            gap.set(qn("w:val"), str(int(spread * 20)) if i < len(parts)-1 else "0")
            props.insert_element_before(gap, "w:sz")
        elif stretch != 100 and not checkbox:
            width = OxmlElement("w:w")
            width.set(qn("w:val"), str(stretch))
            props.insert_element_before(width, "w:sz")


def paragraph(p, text, size, spacing, align=WD_ALIGN_PARAGRAPH.LEFT, *, title=False, spread=0,
              bold=False, stretch=100):
    if title:
        p.style = "Title"
        # Remove the built-in Word theme's decorative underline and collapsed spacing.
        style = p.style.element.get_or_add_pPr()
        for decoration in style.xpath("./w:pBdr|./w:contextualSpacing"):
            style.remove(decoration)
    fmt = p.paragraph_format
    fmt.space_before = fmt.space_after = Pt(0)
    fmt.line_spacing = Pt(spacing)
    fmt.widow_control = False
    p.alignment = align
    # Keep Word's automatic Latin/CJK gaps and document grid from changing the fitted lines.
    for attr in ("autoSpaceDE", "autoSpaceDN", "snapToGrid"):
        flag = OxmlElement("w:" + attr)
        flag.set(qn("w:val"), "0")
        p._p.get_or_add_pPr().insert_element_before(flag, "w:spacing")
    add_line(p, text, size, title=title, spread=spread, bold=bold, stretch=stretch)


def fill_cell(cell, boxes, left, width, height, scale, dense=False):
    lines = list(line_groups(boxes))
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
    if not lines:
        paragraph(cell.paragraphs[0], "", 10, min(14, height))
        return
    # Use common type and leading within a cell. At-least heights let edited text grow.
    leading = (height - 2) / len(lines)
    body = len(lines) > 1 and any(HAN.search(b[0]) for b in lines)
    # Fit glyph height separately from horizontal advance. A single long line
    # should not reduce the point size of an entire block of Chinese text.
    inner = max(1, width - 8)
    size = min(15, (1 if body else .90) * median(b[4]-b[2] for b in lines) * scale,
               leading * .81, inner / max(1, max(units(b[0]) for b in lines)) / (.8 if body else 1))
    size = max(5, int(size * 2) / 2)
    leading = max(size * 1.2, min(leading, size * 1.7))
    previous = None
    for i, (text, x, _, end, _) in enumerate(lines):
        start, stop = (x-left) * scale, (end-left) * scale
        align = WD_ALIGN_PARAGRAPH.LEFT
        if start > .55 * width:
            align = WD_ALIGN_PARAGRAPH.RIGHT
        elif abs(start + stop - width) < .18 * width and (len(lines) == 1 or start > .12 * width):
            align = WD_ALIGN_PARAGRAPH.CENTER
        stretch = 100
        if body and len(text) >= 4 and HAN.search(text):
            target = min(inner, stop - start)
            stretch = max(80, min(105, int(100 * target / (size * units(text)))))
        if (previous and align == previous[1] == WD_ALIGN_PARAGRAPH.LEFT and previous[2] >= width * .88
                and not re.match(r"^(?:[□☐☑☒•]|[（(]?\d+[、.)）]|[一二三四五六七八九十]+、)", text)
                and not previous[0].endswith(("。", "；", "！", "？", "："))):
            # A manual line break keeps the scanned line ending without
            # splitting the editable clause into unrelated paragraphs.
            p.runs[-1].add_break()
            add_line(p, text, size, stretch=stretch, bold=dense)
        else:
            p = cell.add_paragraph() if i else cell.paragraphs[0]
            paragraph(p, text, size, leading, align, stretch=stretch, bold=dense)
        previous = text, align, stop


def add_table(document, grid, boxes, scale, margin, dense=False):
    xs, ys = grid
    cells = [[[] for _ in xs[1:]] for _ in ys[1:]]
    for box in boxes:
        _, x, y, right, bottom = box
        col = bisect_right(xs, (x+right)/2) - 1
        row = bisect_right(ys, (y+bottom)/2) - 1
        cells[row][col].append(box)
    table = document.add_table(rows=len(cells), cols=len(cells[0]), style="Table Grid")
    table.autofit = False
    props = table._tbl.tblPr
    indent = OxmlElement("w:tblInd")
    indent.set(qn("w:type"), "dxa")
    indent.set(qn("w:w"), str(round((xs[0] * scale - margin + 3) * 20)))
    props.append(indent)
    margins = OxmlElement("w:tblCellMar")
    for edge in ("left", "right", "top", "bottom"):
        element = OxmlElement("w:" + edge)
        element.set(qn("w:type"), "dxa")
        element.set(qn("w:w"), "60" if edge in ("left", "right") else "0")
        margins.append(element)
    props.append(margins)
    widths = [(end-x) * scale for x, end in zip(xs, xs[1:])]
    for col, width in zip(table.columns, widths):
        col.width = Pt(width)
    for i, row in enumerate(table.rows):
        # Table Grid adds a shared half-point border between successive rows.
        height = max(1, (ys[i+1]-ys[i]) * scale - .5)
        row.height = Pt(height)
        for j, cell in enumerate(row.cells):
            cell.width = Pt(widths[j])
            fill_cell(cell, cells[i][j], xs[j], widths[j], height, scale, dense)


def write_form(document, page, page_width):
    scale = page_width / page["width"]
    section = document.sections[-1]
    grids = page["tables"]
    dense = page.get("dense_print", False)
    margin = min(xs[0] for xs, _ in grids) * scale
    right = max(xs[-1] for xs, _ in grids) * scale
    section.page_width = Pt(page_width)
    section.page_height = Pt(page["height"] * scale)
    section.left_margin, section.right_margin = Pt(margin), Pt(page_width - right)
    section.bottom_margin = Pt(8)
    remaining = page["lines"]
    blocks = []
    for grid in grids:
        xs, ys = grid
        inside, outside = [], []
        for box in remaining:
            _, x, y, end, base = box
            target = inside if (xs[0] <= (x+end)/2 < xs[-1] and ys[0] <= (y+base)/2 < ys[-1]) else outside
            target.append(box)
        blocks.append((ys[0], ys[-1], grid, inside))
        remaining = outside
    for box in line_groups(remaining):
        blocks.append((box[2], box[4], None, box))
    blocks.sort(key=lambda item: item[0])
    section.top_margin = Pt(max(0, blocks[0][0] * scale - 2))
    cursor = section.top_margin.pt
    outside_heights = [b - t for t, b, grid, _ in blocks if not grid and t > grids[-1][1][-1]]
    usual_height = median(outside_heights) if outside_heights else 0
    for index, (top, bottom, grid, content) in enumerate(blocks):
        if grid:
            add_table(document, grid, content, scale, margin, dense)
            cursor += (bottom - top) * scale
            continue
        text, x, _, end, _ = content
        title = top < grids[0][1][0] and abs((x + end) * scale - margin - right) < page_width * .12
        available = right - margin
        offset = 0 if title or x * scale - margin < 12 else max(0, x * scale - margin - 3)
        height = bottom - top
        if top > grids[-1][1][-1] and .7 * usual_height <= height <= 1.3 * usual_height:
            height = usual_height
        size = min(25 if title else 14, height * scale * (1.03 if title else .88),
                   (available-offset-2) / max(1, units(text)))
        size = max(7, size)
        leading = size * (1.30 if title else 1.10)
        # Respect the scanned width of blank parenthesized fields (e.g. a year).
        if "（　）" in text and min((end-x)*scale, available-offset) >= (units(text) + 1) * size:
            text = text.replace("（　）", "（　　）", 1)
        spread = 0
        if title and len(text) > 1:
            target = min((end-x) * scale, available * .985)
            spread = max(0, (target - len(text) * size) / (len(text)-1))
        p = document.add_paragraph()
        paragraph(p, text, size, leading, WD_ALIGN_PARAGRAPH.CENTER if title else WD_ALIGN_PARAGRAPH.LEFT,
                  title=title, spread=spread, bold=not title and dense)
        before = max(0, (top + bottom) * scale / 2 - leading / 2 - cursor)
        p.paragraph_format.space_before = Pt(before)
        p.paragraph_format.left_indent = Pt(offset)
        cursor += leading + before
        if index + 1 < len(blocks) and blocks[index+1][2]:
            after = max(0, blocks[index+1][0] * scale - cursor)
            p.paragraph_format.space_after = Pt(after)
            cursor += after

    # Dense scans often run right to the bottom edge. Reclaim spare top
    # whitespace for the final lines without clipping rows or shrinking type.
    reserve = section.bottom_margin.pt + 8
    overflow = max(0, cursor + reserve - section.page_height.pt)
    spare_top = max(0, section.top_margin.pt - 36)
    if overflow and spare_top:
        section.top_margin = Pt(section.top_margin.pt - min(overflow, spare_top))
