#!/usr/bin/env python3
"""Parse DOE regional price monitoring PDFs (PROVINCE | CITY/MUNICIPALITY layout).

Used for Visayas, Mindanao, South Luzon reports. Cells hold a single price,
a "min - max" range, or markers ("-", "None", "No LFRO").

Column calibration: header-word centers are unreliable (stacked two-line
headers, wide cells), but the "-" glyph is printed at every cell's center —
both as empty-cell marker and as range separator — so clustered dash x
positions give exact column anchors, mapped 1:1 onto the header brand order.

Province labels print once, vertically centered per province group, so each
city block takes the nearest label by y distance.

Returns {week, region, areas: {"City|Province": {city, province, region, products}}}
"""
import json
import re
import sys
from pathlib import Path

import pdfplumber

BRANDS = ["PETRON", "SHELL", "CALTEX", "PHOENIX", "TOTAL", "FLYING V",
          "UNIOIL", "SEAOIL", "PTT", "JETTI", "MY GAS", "CLEAN FUEL",
          "CLEANFUEL", "INDEPENDENT"]
META_COLS = ["OVERALL RANGE", "COMMON PRICE"]
PRODUCTS = ["RON 100", "RON 97", "RON 95", "RON 91", "DIESEL",
            "DIESEL PLUS", "KEROSENE"]
NUM_RE = re.compile(r"\d{1,3}\.\d{1,2}")
PRODUCT_TOKENS = {"RON", "100", "97", "95", "91", "DIESEL", "PLUS", "KEROSENE"}
HEADER_TOKENS = {"CITY", "/", "MUNICIPALITY", "PROVINCE", "PRODUCT", "CITY/"}
SKIP_WORDS = {"-", "None", "NONE", "No", "LFRO", "#N/A", "N/A"} | PRODUCT_TOKENS | HEADER_TOKENS
BOILERPLATE = re.compile(
    r"Republic of|DEPARTMENT OF|Kagawaran|Oil Industry|PRICE MONITORING|"
    r"For the week|FOR THE PERIOD|REGIONS? |Field Office|MONITORING|PREVAILING",
    re.I)


def group_lines(words, tol=0.8):
    lines = {}
    for w in words:
        mid = (w["top"] + w["bottom"]) / 2
        key = next((k for k in lines if abs(k - mid) <= tol), None)
        if key is None:
            lines[mid] = [w]
        else:
            lines[key].append(w)
    return [(k, sorted(ws, key=lambda w: w["x0"])) for k, ws in sorted(lines.items())]


def find_header(lines):
    """Collect header columns from the band of lines around the PETRON row.

    Headers span multiple stacked lines (CITY/ over MUNICIPALITY, OVERALL over
    RANGE), so gather all words within +/-14px of the brand header line.
    """
    y0 = next((y for y, ws in lines
               if "PETRON" in (t := " ".join(w["text"] for w in ws)) and "PRODUCT" in t), None)
    if y0 is None:
        return None
    band = sorted((w for y, ws in lines if abs(y - y0) <= 14 for w in ws),
                  key=lambda w: w["x0"])
    cols = {}
    i, n = 0, len(band)
    while i < n:
        t = band[i]["text"]
        two = f"{t} {band[i+1]['text']}" if i + 1 < n else ""
        if two in ("FLYING V", "MY GAS", "CLEAN FUEL", "OVERALL RANGE", "COMMON PRICE"):
            cols[two] = (band[i]["x0"], band[i + 1]["x1"])
            i += 2
        elif t in BRANDS + ["PROVINCE", "PRODUCT"] or t in ("OVERALL", "COMMON"):
            key = {"OVERALL": "OVERALL RANGE", "COMMON": "COMMON PRICE"}.get(t, t)
            cols.setdefault(key, (band[i]["x0"], band[i]["x1"]))
            i += 1
        elif t.startswith("CITY") or t == "MUNICIPALITY":
            cur = cols.get("CITY")
            span = (band[i]["x0"], band[i]["x1"])
            cols["CITY"] = (min(cur[0], span[0]), max(cur[1], span[1])) if cur else span
            i += 1
        else:
            i += 1
    return cols


def dash_anchors(lines, min_x):
    """Cluster x centers of '-' glyphs (right of the labels) into column anchors."""
    xs = sorted((w["x0"] + w["x1"]) / 2
                for _, ws in lines for w in ws
                if w["text"] == "-" and w["x0"] > min_x)
    clusters = []
    for x in xs:
        if clusters and x - clusters[-1][-1] < 14:
            clusters[-1].append(x)
        else:
            clusters.append([x])
    # ignore sparse clusters (stray hyphens)
    return [sum(c) / len(c) for c in clusters if len(c) >= 2]


def product_of(texts):
    for prod in sorted(PRODUCTS, key=len, reverse=True):
        parts = prod.split()
        for i in range(len(texts) - len(parts) + 1):
            if texts[i: i + len(parts)] == parts:
                return prod
    return None


MONTHS_RE = re.compile(
    r"^(January|February|March|April|May|June|July|August|September|"
    r"October|November|December|\d{1,2},?|\d{4}|Date:?|of)$", re.I)


CITY_NOISE = {"city", "ciry", "cily", "cty", "crry"}  # OCR variants


def clean_name(tokens):
    out = [t for t in tokens
           if t not in SKIP_WORDS and not MONTHS_RE.match(t)
           and t.lower().strip("|]/\\") not in CITY_NOISE]
    return " ".join(t.strip("|]/\\") for t in out).strip()


def strip_template_strays(pages_words):
    """Drop words repeated at identical positions across 3+ pages.

    Some DOE PDFs carry template leftovers (e.g. a stray 'Boracay'/'Aklan' on
    every Visayas page) that overprint real labels. Keep only the first
    occurrence — the page where the label is genuine.
    """
    from collections import Counter
    # header/product/brand words legitimately repeat at fixed positions
    safe = set(SKIP_WORDS) | {"OVERALL", "RANGE", "COMMON", "PRICE"}
    for b in BRANDS:
        safe.update(b.split())
    keys = Counter()
    for words in pages_words:
        for w in words:
            if not NUM_RE.search(w["text"]) and w["text"] not in safe:
                keys[(w["text"], round(w["x0"]), round(w["top"]))] += 1
    strays = {k for k, n in keys.items() if n >= 3}
    seen = set()
    cleaned = []
    for words in pages_words:
        out = []
        for w in words:
            k = (w["text"], round(w["x0"]), round(w["top"]))
            if k in strays:
                if k in seen:
                    continue
                seen.add(k)
            out.append(w)
        cleaned.append(out)
    return cleaned


def parse(pdf_path):
    with pdfplumber.open(pdf_path) as pdf:
        return parse_pages([p.extract_words() for p in pdf.pages])


def parse_pages(raw_pages):
    areas = {}
    week, region = None, None
    if True:  # keep indentation of the page loop
        pages_words = strip_template_strays(raw_pages)
        last_cols = None
        for words in pages_words:
            lines = group_lines(words)
            cols = find_header(lines)
            # some reports print the brand header only on the first page; the
            # table columns are identical across pages, so reuse the last seen
            # header layout for header-less pages instead of skipping them
            if cols:
                last_cols = cols
            else:
                cols = last_cols
            if not cols:
                continue
            page_text = " ".join(w["text"] for _, ws in lines for w in ws)
            m = re.search(r"(REGIONS? [\w\- &]+?)(?:\s*\(|$|\s+PRICE|\s+Price)", page_text)
            if m:
                region = m.group(1).strip()
            if week is None:
                m = re.search(r"(?:week|PERIOD)[:; ofF]*([A-Za-z]+ \d+\s*-\s*(?:[A-Za-z]+ )?\d+,? \d{4})",
                              page_text, re.I)
                if m:
                    week = m.group(1)

            # ---- column anchors ----
            brand_order = sorted(
                [(k, v) for k, v in cols.items() if k in BRANDS + META_COLS],
                key=lambda kv: kv[1][0])
            prod_x1 = cols.get("PRODUCT", (120, 150))[1]
            anchors = dash_anchors(lines, prod_x1 + 5)
            names = [k for k, _ in brand_order]
            if len(anchors) == len(names):
                centers = dict(zip(names, anchors))
            elif len(anchors) == len(names) - 1 and names[-1] == "COMMON PRICE":
                centers = dict(zip(names[:-1], anchors))
                centers["COMMON PRICE"] = anchors[-1] + (anchors[-1] - anchors[-2])
            else:  # fallback: header word centers
                centers = {k: (v[0] + v[1]) / 2 for k, v in brand_order}

            def col_of(x):
                return min(centers, key=lambda c: abs(x - centers[c]))

            # ---- pass 1: province labels & data rows ----
            if "CITY" in cols:
                prov_x_max = cols["CITY"][0] - 6
            elif "PROVINCE" in cols:
                prov_x_max = cols["PROVINCE"][1] + 10
            else:
                prov_x_max = 60
            prov_labels = []   # [y, [tokens]]
            blocks = []        # {city_tokens, ys, rows}
            cur = None

            for y, ws in lines:
                texts = [w["text"] for w in ws]
                joined = " ".join(texts)
                if ("PETRON" in joined and "PRODUCT" in joined) or BOILERPLATE.search(joined):
                    continue
                prod = product_of(texts)
                left = [w for w in ws if w["x1"] < cols["PRODUCT"][0] + 2
                        and w["text"] not in SKIP_WORDS]
                prov_frag = [w["text"] for w in left if (w["x0"] + w["x1"]) / 2 < prov_x_max]
                city_frag = [w["text"] for w in left if (w["x0"] + w["x1"]) / 2 >= prov_x_max]

                if prov_frag:
                    if prov_labels and y - prov_labels[-1][0] < 12:
                        prov_labels[-1][1].extend(prov_frag)
                        prov_labels[-1][0] = (prov_labels[-1][0] + y) / 2
                    else:
                        prov_labels.append([y, prov_frag])

                # flush on every city block (RON 100 starts a new one) even when
                # the previous block had no priced rows — otherwise a city whose
                # cells are all "-" (no data that week) never flushes and its
                # label merges into the next city ("Banga Boracay"). Empty blocks
                # are dropped in pass 2.
                if prod == "RON 100" and cur and (cur["rows"] or cur["city_tokens"]):
                    blocks.append(cur)
                    cur = None
                if cur is None:
                    cur = {"city_tokens": [], "ys": [], "rows": {}}
                if city_frag:
                    cur["city_tokens"].extend(city_frag)
                    cur["ys"].append(y)
                if not prod:
                    continue
                cur["ys"].append(y)
                nums = {}
                for w in ws:
                    for val in NUM_RE.findall(w["text"]):
                        v = float(val)
                        if not 30 <= v <= 250:  # pesos/liter sanity (OCR misreads)
                            continue
                        nums.setdefault(col_of((w["x0"] + w["x1"]) / 2), []).append(v)
                if not nums:
                    continue
                entry = {"brands": {}, "overall": None, "common": None}
                for cname, vals in nums.items():
                    if cname == "OVERALL RANGE":
                        entry["overall"] = [min(vals), max(vals)]
                    elif cname == "COMMON PRICE":
                        entry["common"] = vals[0]
                    else:
                        entry["brands"][cname] = [min(vals), max(vals)]
                if entry["brands"]:
                    # column-anchor errors can split the printed OVERALL pair,
                    # so derive the range from brand prices instead
                    los = [v[0] for v in entry["brands"].values()]
                    his = [v[1] for v in entry["brands"].values()]
                    entry["overall"] = [min(los), max(his)]
                if entry["brands"] or entry["overall"]:
                    cur["rows"][prod] = entry
            if cur and cur["rows"]:
                blocks.append(cur)

            # ---- pass 2: attach nearest province label to each block ----
            for b in blocks:
                city = clean_name(b["city_tokens"])
                if not city or not b["rows"]:
                    continue
                yc = sum(b["ys"]) / len(b["ys"])
                prov = ""
                if prov_labels:
                    lbl = min(prov_labels, key=lambda pl: abs(pl[0] - yc))
                    prov = clean_name(lbl[1])
                key = f"{city}|{prov}"
                areas[key] = {"city": city, "province": prov,
                              "region": region or "", "products": b["rows"]}
    return {"week": week, "region": region, "areas": areas}


if __name__ == "__main__":
    result = parse(sys.argv[1])
    print(f"week: {result['week']}  areas: {len(result['areas'])}")
    for key, a in list(result["areas"].items())[:10]:
        d = a["products"].get("DIESEL", {})
        print(f"  {a['city']} ({a['province']}): diesel_overall={d.get('overall')} "
              f"brands={list(d.get('brands', {}))[:4]}")
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(json.dumps(result, ensure_ascii=False, indent=1))
