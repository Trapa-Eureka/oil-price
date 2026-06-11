#!/usr/bin/env python3
"""OCR a scanned DOE PDF into per-page word lists (pdfplumber-compatible).

Renders pages at 300dpi (pdftoppm), runs tesseract TSV, scales pixel boxes to
PDF points, and flattens each TSV line's words to a uniform top so the
parser's tight line-grouping tolerance works on jittery OCR boxes.

Results are cached as JSON next to the PDF (re-OCR only when the PDF changes).
"""
import csv
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

DPI = 300
SCALE = 72.0 / DPI
MIN_CONF = 35.0


def ocr_pdf(pdf_path, cache_path=None):
    pdf_path = Path(pdf_path)
    digest = hashlib.sha256(pdf_path.read_bytes()).hexdigest()[:16]
    cache_path = Path(cache_path) if cache_path else pdf_path.with_suffix(".ocr.json")
    if cache_path.exists():
        cached = json.loads(cache_path.read_text())
        if cached.get("digest") == digest:
            return cached["pages"]

    # tesseract refuses /tmp paths under sandbox; keep workdir beside the PDF
    with tempfile.TemporaryDirectory(dir=pdf_path.parent) as td:
        subprocess.run(["pdftoppm", "-r", str(DPI), "-png",
                        str(pdf_path), f"{td}/pg"], check=True)
        pages = []
        for png in sorted(Path(td).glob("pg-*.png")):
            out = png.with_suffix("")
            subprocess.run(["tesseract", str(png), str(out), "tsv"],
                           check=True, capture_output=True)
            pages.append(tsv_to_words(out.with_suffix(".tsv")))
    cache_path.write_text(json.dumps({"digest": digest, "pages": pages}))
    return pages


def tsv_to_words(tsv_path):
    rows = list(csv.reader(open(tsv_path), delimiter="\t", quoting=csv.QUOTE_NONE))
    lines = {}
    for r in rows[1:]:
        if len(r) != 12 or not r[11].strip():
            continue
        try:
            conf = float(r[10])
        except ValueError:
            continue
        if conf < MIN_CONF:
            continue
        key = (r[1], r[2], r[3], r[4])  # page, block, par, line
        lines.setdefault(key, []).append(r)
    words = []
    for rs in lines.values():
        top = sum(int(r[7]) for r in rs) / len(rs) * SCALE
        bottom = sum(int(r[7]) + int(r[9]) for r in rs) / len(rs) * SCALE
        for r in rs:
            x0 = int(r[6]) * SCALE
            words.append({"text": r[11], "x0": x0,
                          "x1": x0 + int(r[8]) * SCALE,
                          "top": top, "bottom": bottom})
    return words


if __name__ == "__main__":
    pages = ocr_pdf(sys.argv[1])
    print(f"pages: {len(pages)}, words: {sum(len(p) for p in pages)}")
