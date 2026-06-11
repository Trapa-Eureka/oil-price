#!/usr/bin/env python3
"""Parse DOE Philippines weekly NCR price monitoring PDF into JSON.

The PDF is a table: AREA (city) x PRODUCT rows, brand columns each holding
a min/max price pair. Output shape:

{
  "week": "...",
  "cities": {
    "Quezon City": {
      "DIESEL": {
        "brands": {"PETRON": [76.10, 76.40], ...},
        "overall": [68.94, 79.70],
        "common": 74.60
      },
      ...
    }
  }
}
"""
import json
import re
import sys
from pathlib import Path

import pdfplumber

BRANDS = ["PETRON", "SHELL", "CALTEX", "PHOENIX", "TOTAL", "FLYING V",
          "UNIOIL", "SEAOIL", "PTT", "INDEPENDENT", "OVERALL RANGE",
          "COMMON PRICE"]
PRODUCTS = ["RON 100", "RON 97", "RON 95", "RON 91", "DIESEL",
            "DIESEL PLUS", "KEROSENE"]
NUM_RE = re.compile(r"^\d{2,3}\.\d{2}$")


def group_lines(words, tol=3.0):
    """Group words into lines by their vertical midpoint."""
    lines = {}
    for w in words:
        mid = (w["top"] + w["bottom"]) / 2
        key = None
        for k in lines:
            if abs(k - mid) <= tol:
                key = k
                break
        if key is None:
            lines[mid] = [w]
        else:
            lines[key].append(w)
    return [sorted(ws, key=lambda w: w["x0"]) for _, ws in sorted(lines.items())]


def find_columns(lines):
    """Locate brand header columns from the header line; returns {brand: (x0, x1)}."""
    for ws in lines:
        text = " ".join(w["text"] for w in ws)
        if "PETRON" in text and "SHELL" in text:
            cols = {}
            i = 0
            words = ws
            n = len(words)
            while i < n:
                t = words[i]["text"]
                two = f"{t} {words[i+1]['text']}" if i + 1 < n else ""
                if two in ("FLYING V", "OVERALL RANGE", "COMMON PRICE"):
                    cols[two] = (words[i]["x0"], words[i + 1]["x1"])
                    i += 2
                elif t in BRANDS:
                    cols[t] = (words[i]["x0"], words[i]["x1"])
                    i += 1
                else:
                    i += 1
            return cols
    return None


def product_of(ws):
    """Find a product label anywhere in the line (city names can precede it)."""
    texts = [w["text"] for w in ws]
    for prod in sorted(PRODUCTS, key=len, reverse=True):
        parts = prod.split()
        for i in range(len(texts) - len(parts) + 1):
            if texts[i: i + len(parts)] == parts:
                return prod, ws[:i] + ws[i + len(parts):]
    return None, ws


NCR_CITIES = ["Caloocan City", "Quezon City", "Manila City", "Pasig City",
              "Taguig City", "Makati City", "Parañaque City", "Las Piñas City",
              "Muntinlupa City", "Pasay City", "Marikina City",
              "Valenzuela City", "Navotas City", "Malabon City",
              "Mandaluyong City", "San Juan City", "Pateros"]


def is_subsequence(needle, haystack):
    it = iter(haystack)
    return all(c in it for c in needle)


def normalize_city(label, used):
    """Match a (possibly garbled/overprinted) label to a known NCR city.

    Overlaid text interleaves two names' characters, so subsequence matching
    recovers the candidates; prefer one we haven't seen yet.
    """
    compact = re.sub(r"[^a-zñ]", "", label.lower())
    candidates = [c for c in NCR_CITIES
                  if is_subsequence(re.sub(r"[^a-zñ]", "", c.lower().replace(" city", "")), compact)]
    fresh = [c for c in candidates if c not in used]
    if fresh:
        return max(fresh, key=len)
    if candidates:
        return max(candidates, key=len)
    return label


def assign(cols, x):
    """Assign an x position to the nearest brand column center, generously."""
    best, dist = None, 1e9
    for brand, (x0, x1) in cols.items():
        c = (x0 + x1) / 2
        d = abs(x - c)
        if d < dist:
            best, dist = brand, d
    return best


def parse(pdf_path):
    cities = {}
    week = None
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            words = page.extract_words()
            lines = group_lines(words)
            cols = find_columns(lines)
            if not cols:
                continue
            current_city_words = []
            current_product_rows = {}

            def flush():
                nonlocal current_city_words, current_product_rows
                if current_city_words and current_product_rows:
                    label = " ".join(current_city_words)
                    city = normalize_city(label, cities)
                    cities[city] = current_product_rows
                current_city_words = []
                current_product_rows = {}

            for ws in lines:
                text = " ".join(w["text"] for w in ws)
                if week is None:
                    m = re.search(r"week of ([A-Za-z]+ \d+-\d+, \d{4})", text)
                    if m:
                        week = m.group(1)
                if "PREVAILING RETAIL" in text or "Date of Monitoring" in text:
                    break
                if "PETRON" in text and "SHELL" in text:
                    continue  # header line
                prod, rest = product_of(
                    [w for w in ws if NUM_RE.match(w["text"]) is None] or ws)
                # left-of-table words on this line = city label fragments
                table_x0 = min(x0 for x0, _ in cols.values()) - 5
                city_frag = [w["text"] for w in ws
                             if w["x1"] < table_x0 - 60 and not NUM_RE.match(w["text"])
                             and w["text"] not in ("#N/A", "-")]
                # product rows for a new city start at RON 100
                if prod == "RON 100" and current_product_rows:
                    flush()
                if city_frag:
                    current_city_words.extend(city_frag)
                if not prod:
                    continue
                nums = {}
                for w in ws:
                    if not NUM_RE.match(w["text"]):
                        continue
                    brand = assign(cols, (w["x0"] + w["x1"]) / 2)
                    nums.setdefault(brand, []).append(float(w["text"]))
                if not nums:
                    continue
                entry = {"brands": {}, "overall": None, "common": None}
                for brand, vals in nums.items():
                    if brand == "OVERALL RANGE":
                        entry["overall"] = [min(vals), max(vals)]
                    elif brand == "COMMON PRICE":
                        entry["common"] = vals[0]
                    else:
                        entry["brands"][brand] = [min(vals), max(vals)]
                current_product_rows[prod] = entry
            flush()
    return {"week": week, "region": "NCR", "cities": cities}


if __name__ == "__main__":
    pdf_path = sys.argv[1] if len(sys.argv) > 1 else "data/doe_ncr.pdf"
    out_path = sys.argv[2] if len(sys.argv) > 2 else "web/data/prices.json"
    result = parse(pdf_path)
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text(json.dumps(result, indent=1))
    n_cities = len(result["cities"])
    print(f"week: {result['week']}, cities: {n_cities}")
    for city, prods in result["cities"].items():
        diesel = prods.get("DIESEL", {})
        print(f"  {city}: products={list(prods)} diesel_overall={diesel.get('overall')}")
