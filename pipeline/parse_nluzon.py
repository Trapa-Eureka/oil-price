#!/usr/bin/env python3
"""Parse the scanned North Luzon DOE PDF (OCR'd) — a layout the regional parser
cannot read.

Unlike the Visayas/Mindanao/South-Luzon reports, the North Luzon scan has NO
machine-readable "PETRON ... PRODUCT" brand header (OCR drops it), and its brand
cells are doubled and unlabeled, so per-brand prices are not recoverable. What IS
reliable on every row is the printed overall range ("LO - HI") and the common
price after it — which is all the app needs (priceFor() falls back to the
city-wide overall range when a station's brand is absent).

Layout, left → right:  PROVINCE   CITY/MUNICIPALITY   PRODUCT   <brand cells>   LO - HI | COMMON

  - Province labels print once per province group (vertically centred, may span
    two OCR lines) and cover several city blocks.
  - Each city block is the fixed product cycle: RON 100, 97, 95, 91, DIESEL,
    DIESEL PLUS, KEROSENE (rows may be missing when a product isn't sold).
  - Column x-offsets drift page to page (scan margins), so province/city/product
    boundaries are calibrated per page rather than hard-coded.

Returns {week, region, areas: {"City|Province": {city, province, region, products}}}
matching parse_doe_regional, so build_all can consume it the same way.
"""
import json
import re
import sys

PROD_ORDER = ["RON 100", "RON 97", "RON 95", "RON 91",
              "DIESEL", "DIESEL PLUS", "KEROSENE"]
PROD_IDX = {p: i for i, p in enumerate(PROD_ORDER)}
NUM_RE = re.compile(r"\d{1,3}\.\d{1,2}")
PRICE_RE = re.compile(r"\d{2,3}\.\d{2}")            # real ₱/L prices (skips 0.00)
RANGE_RE = re.compile(r"(\d{2,3}\.\d{2})\s*[-=~_]\s*(\d{2,3}\.\d{2})")
BOILERPLATE = re.compile(
    r"Republic|Department of Energy|Kagawaran|FIELD OFFICE|PRICE MONITORING|"
    r"For the week|BAGONG|PILIPINAS|REGION", re.I)
PROD_NOISE = {"RON", "DIESEL", "PLUS", "KEROSENE", "KERO",
              "100", "97", "95", "91", "|", "]", "}", ")", "(", "[",
              "-", "=", "~", "_", "#N/A", "#NIA", "#N/IA", "#N/", "I"}


def group_lines(words, tol=3.0):
    lines = {}
    for w in words:
        mid = (w["top"] + w["bottom"]) / 2
        key = next((k for k in lines if abs(k - mid) <= tol), None)
        lines.setdefault(key if key is not None else mid, []).append(w)
    return [(k, sorted(ws, key=lambda w: w["x0"]))
            for k, ws in sorted(lines.items())]


def detect_product(tokens):
    t = " ".join(tokens).upper()
    if "KERO" in t:
        return "KEROSENE"
    if "PLUS" in t:
        return "DIESEL PLUS"
    if "DIESEL" in t:
        return "DIESEL"
    if "100" in t or "1OO" in t:
        return "RON 100"
    # OCR confuses the octane digit (RON 91 -> "RON 94"/"9O"), so snap any 9x
    # label token to the nearest real grade {91, 95, 97}
    m = re.search(r"\b9\d\b", t)
    if m:
        n = int(m.group())
        return "RON 97" if n >= 97 else "RON 95" if n >= 95 else "RON 91"
    return None


def split_boundary(xs):
    """Largest gap in a sorted x list → province|city split point."""
    xs = sorted(xs)
    if len(xs) < 2:
        return None
    gap, at = 0, None
    for a, b in zip(xs, xs[1:]):
        if b - a > gap:
            gap, at = b - a, (a + b) / 2
    return at if gap >= 20 else None


def clean_city(tokens):
    out = []
    for t in tokens:
        t = t.strip("|]}{)([/\\.")
        if not t or t.upper() in PROD_NOISE:
            continue
        # OCR fuses "<NAME>CITY"; split so it geocodes
        m = re.match(r"^(.+?)(CITY)$", t, re.I)
        if m and len(m.group(1)) >= 3:
            out.extend([m.group(1), "City"])
        else:
            out.append(t)
    return " ".join(out).strip()


def parse_pages(raw_pages):
    areas = {}
    week, region = None, None
    for words in raw_pages:
        lines = group_lines(words)
        page_text = " ".join(w["text"] for _, ws in lines for w in ws)

        m = re.search(r"((?:Cordillera|Ilocos|llocos|Cagayan|Central)[\w \-]*?"
                      r"\(REGION[ \w]*\)|Cordillera Administrative Region \(CAR\))",
                      page_text)
        if m:
            region = m.group(1).strip()
        if week is None:
            m = re.search(r"([A-Za-z]+ \d{1,2}\s*-\s*\d{1,2},? \d{4})", page_text)
            if m:
                week = m.group(1)

        # ---- per-page column calibration ----
        prod_xs, label_xs = [], []
        for _, ws in lines:
            toks = [w["text"] for w in ws]
            if BOILERPLATE.search(" ".join(toks)):
                continue
            prices = [w for w in ws if PRICE_RE.fullmatch(w["text"])]
            first_price_x = min((w["x0"] for w in prices), default=1e9)
            for w in ws:
                if w["x0"] >= first_price_x:
                    continue
                up = w["text"].upper().strip("|]}{)([")
                if up in ("RON", "DIESEL", "KEROSENE"):
                    prod_xs.append(w["x0"])
                elif re.fullmatch(r"[A-Za-z][A-Za-z.]+", w["text"]):
                    label_xs.append(w["x0"])
        if not prod_xs:
            continue
        prod_x = sorted(prod_xs)[len(prod_xs) // 2]          # median
        # province|city boundary among label tokens left of the product column
        pc = split_boundary([x for x in label_xs if x < prod_x - 4])
        if pc is None:
            pc = prod_x * 0.45                               # fallback

        # ---- collect province labels + city blocks ----
        prov_labels = []      # [y, [tokens]]
        blocks = []           # {city_tokens, ys, rows}
        cur = None
        last_idx = -1
        last_city_y = None
        for y, ws in lines:
            toks = [w["text"] for w in ws]
            joined = " ".join(toks)
            if BOILERPLATE.search(joined):
                continue
            prices = [w for w in ws if PRICE_RE.fullmatch(w["text"])]
            first_price_x = min((w["x0"] for w in prices), default=prod_x + 200)
            left = [w for w in ws if w["x0"] < min(first_price_x, prod_x - 2)]

            prov_frag = [w["text"] for w in left
                         if w["x0"] < pc and w["text"].upper() not in PROD_NOISE
                         and re.search(r"[A-Za-z]", w["text"])]
            city_frag = [w for w in left
                         if w["x0"] >= pc and w["text"].upper() not in PROD_NOISE
                         and re.search(r"[A-Za-z]", w["text"])]
            city_tok = [w["text"] for w in city_frag]

            if prov_frag:
                if prov_labels and y - prov_labels[-1][0] < 13:
                    prov_labels[-1][1].extend(prov_frag)
                else:
                    prov_labels.append([y, prov_frag])

            prod = detect_product(
                [w["text"] for w in ws if w["x0"] < first_price_x])
            idx = PROD_IDX.get(prod, None)

            # block boundary: the product cycle resets (idx repeats/goes back),
            # OR a second city label appears well below this block's first one.
            # The city signal salvages pages where OCR dropped the RON/DIESEL
            # labels (no idx to reset on). It must fire only once the block
            # already has a city — a city label normally prints mid-block (on
            # the RON 91 row), so an early data row must not be orphaned.
            new_city = (city_tok and cur and cur["city_tokens"]
                        and last_city_y is not None and y - last_city_y > 18)
            cycle_reset = idx is not None and idx <= last_idx
            if (cycle_reset or new_city) and cur and (cur["rows"] or cur["city_tokens"]):
                blocks.append(cur)
                cur = None
                last_idx = -1
            if cur is None:
                cur = {"city_tokens": [], "ys": [], "rows": {}}
                last_city_y = None
            if city_tok:
                cur["city_tokens"].extend(city_tok)
                cur["ys"].append(y)
                last_city_y = y
            if prod is None:
                continue
            last_idx = idx

            # printed overall range "LO - HI"; fall back to min/max of the row's
            # prices for single-price towns DOE prints without a dash. FLOOR
            # guards against OCR dropping a digit (₱60.10 for a real ~80) — no
            # real PH pump price is below it, so sub-floor reads are corruption.
            FLOOR = 65.0
            rng = RANGE_RE.findall(joined)
            allp = [float(v) for v in PRICE_RE.findall(joined)
                    if FLOOR <= float(v) <= 250]
            if rng:
                lo, hi = sorted(float(v) for v in rng[-1])
                if lo < FLOOR:                       # corrupted low — re-derive
                    lo = min(allp) if allp else hi
                tail = joined[joined.rfind(rng[-1][1]) + len(rng[-1][1]):]
                commons = [float(v) for v in PRICE_RE.findall(tail)
                           if FLOOR <= float(v) <= 250]
                common = commons[0] if commons else hi
            elif allp:
                lo, hi, common = min(allp), max(allp), allp[-1]
            else:
                continue
            if not (FLOOR <= lo <= hi <= 250):
                continue
            cur["ys"].append(y)
            cur["rows"][prod] = {"brands": {}, "overall": [lo, hi],
                                 "common": common}
        if cur and cur["rows"]:
            blocks.append(cur)

        # ---- attach nearest province label to each block ----
        for b in blocks:
            city = clean_city(b["city_tokens"])
            if not city or not b["rows"]:
                continue
            yc = sum(b["ys"]) / len(b["ys"])
            prov = ""
            if prov_labels:
                lbl = min(prov_labels, key=lambda pl: abs(pl[0] - yc))
                prov = clean_city(lbl[1])
            key = f"{city}|{prov}"
            areas[key] = {"city": city, "province": prov,
                          "region": region or "", "products": b["rows"]}
    return {"week": week, "region": region, "areas": areas}


def parse(pdf_path):
    from ocr_pdf import ocr_pdf
    return parse_pages(ocr_pdf(pdf_path))


if __name__ == "__main__":
    result = parse(sys.argv[1])
    print(f"week: {result['week']}  region: {result['region']}  "
          f"areas: {len(result['areas'])}")
    for key, a in result["areas"].items():
        d = a["products"].get("DIESEL", {})
        print(f"  {a['city']:24s} ({a['province']:18s})  "
              f"diesel={d.get('overall')} common={d.get('common')}")
    if len(sys.argv) > 2:
        import pathlib
        pathlib.Path(sys.argv[2]).write_text(
            json.dumps(result, ensure_ascii=False, indent=1))
