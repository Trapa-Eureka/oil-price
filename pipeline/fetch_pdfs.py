#!/usr/bin/env python3
"""Download the latest DOE weekly price-monitoring PDF for each region.

Scrapes the DOE article listing pages (server-rendered HTML) for document
links, picks the newest per region, downloads into data/, and verifies the
file is a real PDF (the CMS intermittently returns Cloudflare 522 text).
"""
import re
import subprocess
import sys
from pathlib import Path

DATA = Path(__file__).parent.parent / "data"
BASE = ("https://doe.gov.ph/articles/group/liquid-fuels"
        "?maincat=Retail+Pump+Prices&subcategory={sub}&display_type=Card")

# anchor text that looks like a week range, e.g. "June 2 to 8" / "Nov 11 - 17"
WEEK_TEXT = r"[A-Z][a-z]+\.?\s*\d{1,2}\s*(?:to|-|–|&ndash;)\s*(?:[A-Z][a-z]+\.?\s*)?\d{1,2}"

REGIONS = [
    # (output file, subcategory, anchor-text filter or None=week pattern)
    ("doe_ncr.pdf", "NCR+Pump+Prices", None),
    ("doe_visayas.pdf", "Visayas+Pump+Prices", None),
    ("doe_mindanao.pdf", "Mindanao+Pump+Prices", None),
    ("doe_nluzon.pdf", "North+Luzon+Pump+Prices", None),
    ("doe_sluzon_iva.pdf", "South+Luzon+Pump+Prices", r"Region\s+IV\s*-?\s*A"),
    ("doe_sluzon_ivb.pdf", "South+Luzon+Pump+Prices", r"Region\s+IV\s*-?\s*B"),
    ("doe_sluzon_v.pdf", "South+Luzon+Pump+Prices", r"Region\s+V\s*\b(?!I)"),
]

ANCHOR_RE = re.compile(
    r'<a href="(https://prod-cms\.doe\.gov\.ph/documents/d/guest/[^"]+)"[^>]*>(.*?)</a>',
    re.S)


def fetch(url):
    return subprocess.run(
        ["curl", "-sL", "--max-time", "60", "-A", "Mozilla/5.0", url],
        capture_output=True, text=True, check=True).stdout


MONTHS = {m: i + 1 for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun",
     "jul", "aug", "sep", "oct", "nov", "dec"])}
YEAR_RE = re.compile(r">\s*(20\d\d)\s*<")
WEEK_RE = re.compile(WEEK_TEXT)


def week_date(text):
    """Parse a week label to its END (month, day) — cross-year weeks like
    'December 30 to January 5' are filed under the ending year, so the end
    date is what sorts correctly within the year group."""
    m = re.search(r"(?:to|-|–)\s*([A-Z][a-z]+)\.?\s*(\d{1,2})", text)
    if m and MONTHS.get(m.group(1)[:3].lower()):
        return (MONTHS[m.group(1)[:3].lower()], int(m.group(2)))
    m = re.search(r"([A-Z][a-z]+)\.?\s*\d{1,2}\s*(?:to|-|–)\s*(\d{1,2})", text)
    if m and MONTHS.get(m.group(1)[:3].lower()):
        return (MONTHS[m.group(1)[:3].lower()], int(m.group(2)))
    m = re.search(r"([A-Z][a-z]+)\.?\s*(\d{1,2})", text)
    if m and MONTHS.get(m.group(1)[:3].lower()):
        return (MONTHS[m.group(1)[:3].lower()], int(m.group(2)))
    return None


def latest_link(html, text_filter):
    """Pick the anchor with the newest (year, month, day).

    The listing nests anchors under year/month groups (newest year first), so
    page order is NOT chronological. Walk the page linearly tracking the last
    year marker and, for region-named anchors (South Luzon), the last
    week-label text seen before the anchor.
    """
    events = []  # (pos, kind, payload)
    for m in YEAR_RE.finditer(html):
        events.append((m.start(), "year", int(m.group(1))))
    for m in ANCHOR_RE.finditer(html):
        text = re.sub(r"<[^>]+>|&nbsp;", " ", m.group(2)).strip()
        events.append((m.start(), "anchor", (m.group(1), text)))
    # week labels (South Luzon groups its region links under a date <li>)
    for m in WEEK_RE.finditer(html):
        events.append((m.start(), "week", m.group(0)))
    events.sort(key=lambda e: e[0])

    pat = re.compile(text_filter) if text_filter else None
    year, last_week = None, None
    best = None  # ((y, mon, day), href, label)
    for _, kind, payload in events:
        if kind == "year":
            year = payload
        elif kind == "week":
            last_week = payload
        else:
            href, text = payload
            if pat:
                if not pat.search(text):
                    continue
                wd = week_date(last_week or "")
                label = f"{last_week} · {text}" if last_week else text
            else:
                if not WEEK_RE.search(text):
                    continue
                wd = week_date(text)
                label = text
            if wd is None or year is None:
                continue
            key = (year, wd[0], wd[1])
            if best is None or key > best[0]:
                best = (key, href, label)
    return (best[1], f"{best[2]} ({best[0][0]})") if best else None


def download_pdf(url, out_path, tries=4):
    for i in range(tries):
        subprocess.run(["curl", "-sL", "--max-time", "120", "-A", "Mozilla/5.0",
                        "-o", str(out_path), url], check=True)
        head = out_path.read_bytes()[:5]
        if head == b"%PDF-":
            return True
        subprocess.run(["sleep", "3"])
    return False


def main():
    DATA.mkdir(exist_ok=True)
    page_cache = {}
    failures = []
    for fname, sub, text_filter in REGIONS:
        html = page_cache.setdefault(sub, fetch(BASE.format(sub=sub)))
        hit = latest_link(html, text_filter)
        if not hit:
            failures.append(f"{fname}: no link found")
            continue
        url, label = hit
        ok = download_pdf(url, DATA / fname)
        print(f"{'OK ' if ok else 'FAIL'} {fname:22s} <- {label}  ({url})")
        if not ok:
            failures.append(f"{fname}: download failed ({url})")
    if failures:
        print("FAILURES:", *failures, sep="\n  ", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
