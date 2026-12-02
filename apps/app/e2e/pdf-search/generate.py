#!/usr/bin/env python3
"""Generate the small, redistributable PDFs and independent word geometry.

Run via: uv run --with reportlab --with pillow --with pymupdf python generate.py
Requires pdftoppm. PDF_SEARCH_EVAL_VAULT can point to the Diana
vault to refresh the truth for the optional existing-PDF cases.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

import pymupdf

from PIL import Image
from reportlab import rl_config
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

HERE = Path(__file__).resolve().parent
WIDTH, HEIGHT = 612, 792


def native():
    import reportlab

    font = Path(reportlab.__file__).parent / "fonts/Vera.ttf"
    pdfmetrics.registerFont(TTFont("Vera", font))
    pdf = canvas.Canvas(str(HERE / "native.pdf"), pagesize=(WIDTH, HEIGHT), invariant=1)
    pdf.setFont("Helvetica", 23)
    pdf.drawString(58, 702, "Before amber beacon after; amber beacon again.")
    pdf.drawString(58, 625, "wrapped amber")
    pdf.drawString(58, 596, "beacon downstairs")
    pdf.drawString(58, 490, "A synchro-")
    pdf.drawString(58, 461, "nized signal")
    pdf.drawString(58, 385, "A double-")
    pdf.drawString(58, 356, "blind trial")
    pdf.setFont("Vera", 21)
    pdf.drawString(58, 280, "A café near the ofﬁce")
    pdf.showPage()

    pdf.setPageRotation(90)
    pdf.setCropBox((22, 18, 772, 595))
    pdf.setFont("Helvetica", 26)
    pdf.drawString(62, 550, "Vertical marker")
    pdf.drawString(160, 420, "amber beacon comes back")
    pdf.showPage()
    pdf.save()


def scanned():
    rl_config.useA85 = 0  # Store the JPEGs as binary streams.
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        master = folder / "master.pdf"
        pdf = canvas.Canvas(str(master), pagesize=(WIDTH, HEIGHT), invariant=1)
        for top, bottom in [
            ("Indigo lantern", "Before indigo lantern after."),
            ("A cobalt compass", "then indigo lantern again."),
        ]:
            pdf.setFont("Helvetica", 28)
            pdf.drawString(70, 650, top)
            pdf.drawString(70, 360, bottom)
            pdf.showPage()
        pdf.save()
        subprocess.run(["pdftoppm", "-r", "180", "-gray", str(master), str(folder / "scan")], check=True)
        pdf = canvas.Canvas(str(HERE / "scanned.pdf"), pagesize=(WIDTH, HEIGHT), invariant=1)
        for ppm in sorted(folder.glob("scan-*.pgm")):
            jpeg = ppm.with_suffix(".jpg")
            with Image.open(ppm) as image:
                image.save(jpeg, quality=80, optimize=True)
            pdf.drawImage(str(jpeg), 0, 0, width=WIDTH, height=HEIGHT)
            pdf.showPage()
        pdf.save()
        return page_words(master)


def page_words(path):
    # PyMuPDF is independent of the viewer's PDF.js canvas and text layer.
    # Use visible page coordinates including the fixture's CropBox and rotation.
    result = []
    with pymupdf.open(path) as pdf:
        for page in pdf:
            width, height = page.rect.width, page.rect.height
            words = []
            for x0, y0, x1, y1, text, *_ in page.get_text("words"):
                rotated = pymupdf.Rect(x0, y0, x1, y1) * page.rotation_matrix
                words.append((text, [round(value / (width if i % 2 == 0 else height), 6)
                                     for i, value in enumerate(rotated)]))
            result.append(words)
    return result


def expected(queries, pages):
    cases = []
    for query, starts in queries.items():
        # Case data explicitly names the visible words including a split hyphen,
        # punctuation or accent when it differs from the typed search.
        needle = starts or query
        pattern = re.compile(re.escape(needle), re.I)
        hits = []
        for i, words in enumerate(pages, 1):
            joined = " ".join(text for text, _ in words)
            for match in pattern.finditer(joined):
                start = joined.count(" ", 0, match.start())
                end = joined.count(" ", 0, match.end()) + 1
                hits.append({"page": i, "words": [box for _, box in words[start:end]]})
        assert hits, query
        cases.append({"query": query, "hits": hits})
    return cases


native()
data = [{
    "file": "native.pdf",
    "cases": expected({
        "AMBER beacon": None, "synchronized": "synchro- nized",
        "double-blind": "double- blind", "CAFE": "café", "office": "ofﬁce", "vertical marker": None,
    }, page_words(HERE / "native.pdf")),
}, {
    "file": "scanned.pdf",
    "cases": expected({"indigo lantern": None, "cobalt compass": None}, scanned()),
}]
vault = os.getenv("PDF_SEARCH_EVAL_VAULT")
if vault:
    for path, queries in [
        ("sources/people/providers/msk/robson/tutt-2021-olympia-olaparib.pdf",
         {"invasive disease": None, "placebo": None, "author manuscript": None}),
        ("sources/resources/companies/noetik/noetik-sitc2025-poster.pdf",
         {"virtual cell": None, "OCTO-vc": None}),
        ("sources/research/elicit/2026-09-05-pneumonitis-biomarkers/primary-records/keytruda-2026-07.pdf",
         {"immune-mediated nephritis": None, "renal cell carcinoma": None}),
    ]:
        file = Path(vault) / path
        data.append({
            "file": path, "vault": True, "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
            "cases": expected(queries, page_words(file)),
        })
truth_file = HERE / "truth.json"
if not vault and truth_file.exists():
    data.extend(suite for suite in json.loads(truth_file.read_text()) if suite.get("vault"))

suites = []
for suite in data:
    source = {key: value for key, value in suite.items() if key != "cases"}
    cases = []
    for case in suite["cases"]:
        hits = ",\n        ".join(json.dumps(hit, separators=(",", ":")) for hit in case["hits"])
        cases.append('      {"query": ' + json.dumps(case["query"]) + ', "hits": [\n        ' + hits + '\n      ]}')
    suites.append("  " + json.dumps(source)[:-1] + ', "cases": [\n' + ",\n".join(cases) + "\n  ]}")
truth_file.write_text("[\n" + ",\n".join(suites) + "\n]\n")
