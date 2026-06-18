#!/usr/bin/env python3
"""Build web/data/prices.json + stations.json from DOE PDFs, GeoNames, OSM.

Steps:
1. Parse NCR PDF (city x brand) and regional PDFs (province/municipality x brand).
2. Geocode each DOE area against the GeoNames PH gazetteer (offline files in
   data/): exact name match scoped to province, highest population wins.
   Garbled overprinted labels (two names' glyphs interleaved by the PDF) are
   recovered by subsequence matching against same-province places.
3. Assign every OSM station to the nearest geocoded area (<= MAX_KM).
4. Build brand_prices.json: median brand price per region, derived from DOE
   areas + optional live scrape from brand websites (Shell, Petron, Caltex…).
"""
import json
import math
import re
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from parse_doe_pdf import parse as parse_ncr
from parse_doe_regional import parse as parse_regional
from parse_nluzon import parse_pages as parse_nluzon_pages
from ocr_pdf import ocr_pdf
from scrape_brands import build as build_brand_prices

DATA = Path(__file__).parent.parent / "data"
WEB = Path(__file__).parent.parent / "web" / "data"
MAX_KM = 60.0

REGIONAL_PDFS = [
    ("doe_visayas.pdf", "Visayas", None),
    ("doe_mindanao.pdf", "Mindanao", None),
    ("doe_sluzon_iva.pdf", "South Luzon (IV-A)", None),
    ("doe_sluzon_ivb.pdf", "South Luzon (IV-B)", None),
    ("doe_sluzon_v.pdf", "South Luzon (V)", None),
]


def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\bprovince of\b|\bcity of\b|\bcity\b", "", s)
    s = re.sub(r"\bsta\.?\b", "santa", s)
    s = re.sub(r"\bsto\.?\b", "santo", s)
    return re.sub(r"[^a-z]", "", s)


def is_subsequence(needle, haystack):
    it = iter(haystack)
    return all(c in it for c in needle)


def is_interleave(s, a, b):
    """True if s is an interleaving of a and b (overprinted PDF labels)."""
    if len(s) != len(a) + len(b):
        return False
    from functools import lru_cache

    @lru_cache(maxsize=None)
    def go(i, j):
        k = i + j
        if k == len(s):
            return True
        return (i < len(a) and a[i] == s[k] and go(i + 1, j)) or \
               (j < len(b) and b[j] == s[k] and go(i, j + 1))
    return go(0, 0)


def deinterleave(garble, strays, candidates):
    """Recover the real label from an overprinted one.

    garble (normalized) should be an interleaving of one stray label and one
    real candidate name; return the candidate, preferring unused ones.
    """
    hits = []
    for stray in strays:
        if stray == garble or not is_subsequence(stray, garble):
            continue
        for cand_key, cand_val in candidates:
            if cand_key != stray and is_interleave(garble, stray, cand_key):
                hits.append((cand_key, cand_val))
    return hits


def load_geonames():
    """Index PH populated places: norm(name) -> [(lat, lon, pop, provname)].

    Also returns the ADM3 list (every municipality/city with its centroid),
    used to tag each station with its actual home town — separate from the
    DOE price-reference area, which only covers ~300 reporting locations.
    """
    admin2 = {}
    with open(DATA / "admin2Codes.txt", encoding="utf-8") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if parts[0].startswith("PH."):
                admin2[parts[0]] = parts[1]
    index = {}
    by_province = {}
    towns = []  # (name, lat, lon, province)
    with open(DATA / "PH.txt", encoding="utf-8") as f:
        for line in f:
            p = line.rstrip("\n").split("\t")
            if p[6] == "A" and p[7] == "ADM3":
                prov = re.sub(r"^Province of ", "",
                              admin2.get(f"PH.{p[10]}.{p[11]}", ""))
                towns.append((p[1], float(p[4]), float(p[5]), prov))
                continue
            if p[6] not in ("P", "T"):  # populated places + islands (Boracay etc.)
                continue
            lat, lon = float(p[4]), float(p[5])
            pop = int(p[14] or 0)
            prov = admin2.get(f"PH.{p[10]}.{p[11]}", "")
            entry = (lat, lon, pop, prov)
            names = {p[1], p[2]} | set(p[3].split(",")) if p[3] else {p[1], p[2]}
            for nm in names:
                if nm:
                    index.setdefault(norm(nm), []).append(entry)
            by_province.setdefault(norm(prov), []).append((p[2], entry))
    return index, by_province, towns


def geocode(city, province, index, by_province, used, strays, prov_norms):
    nc, np_ = norm(city), norm(province)
    # province label may itself be overprinted ("NegroAsk lOarniental")
    if np_ and np_ not in by_province:
        fixes = deinterleave(np_, prov_norms, [(p, p) for p in prov_norms])
        if len({k for k, _ in fixes}) == 1:
            np_ = fixes[0][0]
    cands = index.get(nc, [])
    if cands:
        scoped = [c for c in cands if np_ and (np_ in norm(c[3]) or norm(c[3]) in np_)]
        pick = max(scoped or cands, key=lambda c: c[2])
        return pick[0], pick[1], city, pick[3]
    if np_:
        prov_places = [(norm(name), (name, entry))
                       for name, entry in by_province.get(np_, [])]
        # overprinted label = interleave of a stray label and the real name
        hits = deinterleave(nc, strays, prov_places)
        if not hits:  # fallback: real name as plain subsequence
            hits = [(k, v) for k, v in prov_places
                    if len(k) >= 4 and is_subsequence(k, nc)]
        fresh = [v for k, v in hits if k not in used]
        pool = fresh or [v for _, v in hits]
        if pool:
            # longer match explains more of the garble; population tie-breaks
            name, e = max(pool, key=lambda v: (len(norm(v[0])), v[1][2]))
            return e[0], e[1], name, e[3]
        # OCR misreads ("LATRIDINDAD"): fuzzy match within the province
        import difflib
        close = difflib.get_close_matches(
            nc, [k for k, _ in prov_places], n=1, cutoff=0.8)
        if close:
            name, e = dict(prov_places)[close[0]]
            return e[0], e[1], name, e[3]
    return None


def haversine_km(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, [a[0], a[1], b[0], b[1]])
    h = math.sin((lat2 - lat1) / 2) ** 2 + \
        math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def main():
    index, by_province, towns = load_geonames()
    areas = {}
    weeks = {}

    # a region whose PDF failed to download is skipped with a warning rather
    # than failing the whole build — the other regions still refresh
    def region_pdf(fname):
        p = DATA / fname
        if not p.exists():
            print(f"SKIP {fname}: not downloaded", file=sys.stderr)
            return None
        return p

    # --- NCR ---
    if (p := region_pdf("doe_ncr.pdf")):
        try:
            ncr = parse_ncr(p)
            weeks["Metro Manila"] = ncr["week"]
            for city, products in ncr["cities"].items():
                areas[f"{city}|Metro Manila"] = {
                    "city": city, "province": "Metro Manila", "region": "NCR",
                    "week": ncr["week"], "products": products}
        except Exception as e:
            print(f"SKIP NCR: parse failed ({e})", file=sys.stderr)

    # --- regional ---
    for fname, label, week_fallback in REGIONAL_PDFS:
        if not (p := region_pdf(fname)):
            continue
        try:
            r = parse_regional(p)
        except Exception as e:
            print(f"SKIP {label}: parse failed ({e})", file=sys.stderr)
            continue
        week = r["week"] or week_fallback
        weeks[label] = week
        for key, a in r["areas"].items():
            a["week"] = week
            a["region"] = label
            areas[key] = a

    # --- North Luzon (scanned PDF -> OCR) ---
    try:
        if (p := region_pdf("doe_nluzon.pdf")):
            r = parse_nluzon_pages(ocr_pdf(p))
            weeks["North Luzon"] = r["week"]
            for key, a in r["areas"].items():
                a["week"] = r["week"]
                a["region"] = "North Luzon"
                areas[key] = a
    except Exception as e:
        print(f"North Luzon OCR skipped: {e}", file=sys.stderr)

    # Some regional PDFs print the week as just "Tuesday - Monday" with no date
    # (Visayas, currently), so the parser returns no week. Every DOE region
    # covers the same week, so borrow a sibling region's parsed week instead of
    # a hard-coded date that silently goes stale a week later.
    canon_week = weeks.get("Metro Manila") or next((w for w in weeks.values() if w), None)
    for k in list(weeks):
        if not weeks[k]:
            weeks[k] = canon_week
    for a in areas.values():
        if not a.get("week"):
            a["week"] = canon_week

    if not areas:
        print("No DOE PDFs parsed — aborting without overwriting data",
              file=sys.stderr)
        sys.exit(1)

    # --- geocode ---
    town_lookup = {(norm(name), norm(prov)): (lat, lon)
                   for name, lat, lon, prov in towns}
    strays = {norm(a["city"]) for a in areas.values()} | \
             {norm(a["province"]) for a in areas.values() if a["province"]}
    prov_norms = set(by_province.keys())
    used = set()
    # known-good centroids for areas the gazetteer resolves to a namesake
    # elsewhere (e.g. "Quezon City" drifting to a "Quezon" in Mindanao).
    # Keyed by the original "City|Province" area key; wins over the gazetteer.
    AREA_COORD_OVERRIDE = {
        "Quezon City|Metro Manila": (14.6760, 121.0437),
        # gazetteer lists these under a parenthesised old name, or the DOE row
        # truncates the name, so geocode() misses them. Coords = GeoNames ADM3
        # centroids (data/PH.txt).
        "Sominot|Zamboanga del Sur": (8.0383, 123.3767),        # = Don Mariano Marcos
        "Maragusan|Davao de Oro": (7.33819, 126.16464),         # = San Mariano
        "President|Cotabato": (7.37336, 125.02991),             # = President Roxas
        "Remedios T. Romualdez|Agusan del Norte": (9.06464, 125.65427),
    }
    CITY_RENAME = {"President|Cotabato": "President Roxas"}  # DOE truncates it
    # OCR mangles some province labels; normalise so chips group under the right
    # province and geocoding can scope correctly.
    PROVINCE_FIX = {
        "Davao del": "Davao del Norte",
        "Lanao del": "Lanao del Norte",
        "Norte": "Camarines Norte",
        "SAakmlaanr": "Samar",
        "NegroAsk lOarniental": "Negros Oriental",
    }
    # ambiguous/mis-OCR'd source rows (no such municipality in that province) the
    # gazetteer resolves to the wrong island; drop rather than show a misplaced
    # chip — revisit with the source PDF to restore correct coordinates.
    AREA_DROP = {"San Jose|Aklan", "Anda|Iloilo"}
    geocoded, dropped = {}, []
    for key, a in areas.items():
        if key in AREA_DROP:
            dropped.append(f'{a["city"]} ({a["province"]}) — ambiguous source')
            continue
        a["province"] = PROVINCE_FIX.get(a["province"], a["province"])
        hit = geocode(a["city"], a["province"], index, by_province, used,
                      strays, prov_norms)
        ov = AREA_COORD_OVERRIDE.get(key)
        if not hit:
            if ov:  # gazetteer missed it (alias/truncated) — use known coords
                a["city"] = CITY_RENAME.get(key, a["city"])
                if a["province"].isupper():
                    a["province"] = a["province"].title()
                a["lat"], a["lon"] = round(ov[0], 5), round(ov[1], 5)
                geocoded[key] = a
            else:
                dropped.append(f'{a["city"]} ({a["province"]})')
            continue
        lat, lon, resolved, gprov = hit
        used.add(norm(resolved))
        a["city"] = resolved.title() if resolved.isupper() else resolved
        # North Luzon province labels are OCR'd and printed once per group
        # (sometimes lost across page breaks), so a block can inherit the wrong
        # neighbour. When the gazetteer resolves the city to a definite province,
        # trust it over the scanned label (fixes e.g. Balanga -> Bataan).
        if a.get("region") == "North Luzon" and gprov:
            a["province"] = re.sub(r"^Province of ", "", gprov)
        if a["province"].isupper():
            a["province"] = a["province"].title()
        # the gazetteer has many same-named barangays; when an official ADM3
        # (municipality/city) entry matches name+province, its centroid is
        # authoritative — fixes chips drifting to a namesake elsewhere
        t = town_lookup.get((norm(a["city"]), norm(a["province"])))
        if t:
            lat, lon = t
        if ov:  # explicit override beats gazetteer + town centroid
            lat, lon = ov
        a["lat"], a["lon"] = round(lat, 5), round(lon, 5)
        geocoded[key] = a
    print(f"areas: {len(areas)}  geocoded: {len(geocoded)}  dropped: {len(dropped)}")
    if dropped:
        print("  dropped:", "; ".join(dropped[:15]))

    # --- stations ---
    stations = json.loads((DATA / "stations_raw.json").read_text())
    centroids = [(a["lat"], a["lon"], key) for key, a in geocoded.items()]
    # DOE-area lookup by normalized town identity, for the display-side link
    doe_by_town = {(norm(a["city"]), norm(a["province"])): key
                   for key, a in geocoded.items()}
    assigned = town_matched = 0
    for s in stations:
        # price-reference area: nearest DOE reporting location (unchanged)
        best, dist = None, 1e9
        for lat, lon, key in centroids:
            d = haversine_km((s["lat"], s["lon"]), (lat, lon))
            if d < dist:
                best, dist = key, d
        s["area"] = best if dist <= MAX_KM else None
        assigned += s["area"] is not None
        # region: from area if assigned, otherwise nearest area regardless of cap
        s["region"] = geocoded[s["area"]]["region"] if s["area"] \
            else (geocoded[best]["region"] if best else None)
        # home town: nearest municipality/city centroid (any of the 1,646)
        tbest, tdist = None, 1e9
        for name, lat, lon, prov in towns:
            d = haversine_km((s["lat"], s["lon"]), (lat, lon))
            if d < tdist:
                tbest, tdist = (name, prov), d
        if tbest:
            s["town"] = f"{tbest[0]}, {tbest[1]}" if tbest[1] else tbest[0]
            s["tarea"] = doe_by_town.get((norm(tbest[0]), norm(tbest[1])))
            town_matched += s["tarea"] is not None
        else:
            s["town"] = None
            s["tarea"] = None
    print(f"stations: {len(stations)}  assigned: {assigned}  "
          f"in-DOE-town: {town_matched}")

    # SEO page slug, baked here so build and client share one source
    used_slugs = set()
    for key, a in geocoded.items():
        slug = re.sub(r"[^a-z0-9]+", "-",
                      unicodedata.normalize("NFKD", f"{a['city']}-{a['province']}")
                      .encode("ascii", "ignore").decode().lower()).strip("-")
        while slug in used_slugs:
            slug += "-2"
        used_slugs.add(slug)
        a["slug"] = slug

    # --- brand prices (DOE-derived only) ---
    # Web scrapers for the brand sites are disabled: their pages moved/404'd or
    # the domains lapsed (Unioil/Jetti DNS dead), and they contributed nothing
    # while the DOE-derived table already covers brand×fuel. Re-enable per-site
    # by running scrape_brands.py directly if a source becomes reliable again.
    try:
        brand_prices = build_brand_prices(geocoded, run_scrapers=False)
        total_bp = sum(
            len(fuels)
            for brands in brand_prices.values()
            for fuels in brands.values()
        )
        print(f"brand prices: {len(brand_prices)} regions, {total_bp} brand×fuel entries")
    except Exception as e:
        print(f"brand prices skipped: {e}", file=sys.stderr)
        brand_prices = {}

    pub = Path(__file__).parent.parent / "public" / "data"
    pub.mkdir(parents=True, exist_ok=True)

    # previous-week snapshot (powers the week-over-week delta badges):
    # keep the outgoing prices.json when the week label set actually changes,
    # so same-week re-runs don't clobber the real previous week
    cur_file = pub / "prices.json"
    if cur_file.exists():
        try:
            old = json.loads(cur_file.read_text())
            if old.get("areas") and old.get("weeks") != weeks:
                (pub / "prices-prev.json").write_text(
                    json.dumps(old, ensure_ascii=False))
                print("kept previous week for delta badges")
        except Exception as e:
            print(f"prices-prev skipped: {e}", file=sys.stderr)

    # 12-week rolling history (powers the SEO-page trend charts)
    HIST_FUELS = ["DIESEL", "RON 91", "RON 95", "RON 97"]
    hist_file = pub / "history.json"
    try:
        hist = json.loads(hist_file.read_text())
    except Exception:
        hist = {"weeks": [], "areas": {}}
    label = weeks.get("Metro Manila") or next(iter(weeks.values()), "")
    replace_last = bool(hist["weeks"]) and hist["weeks"][-1] == label
    if not replace_last:
        hist["weeks"].append(label)
    n_weeks = len(hist["weeks"])
    for key, a in geocoded.items():
        slot = hist["areas"].setdefault(key, {})
        for fk in HIST_FUELS:
            arr = slot.setdefault(fk, [])
            while len(arr) < n_weeks - 1:  # pad areas that appeared late
                arr.append(None)
            e = (a["products"].get(fk) or {}).get("overall")
            val = [round(e[0], 2), round(e[1], 2)] if e else None
            if replace_last and len(arr) == n_weeks:
                arr[-1] = val
            else:
                arr.append(val)
    # areas absent this week still need column alignment
    for key, slot in hist["areas"].items():
        for fk in HIST_FUELS:
            arr = slot.setdefault(fk, [])
            while len(arr) < n_weeks:
                arr.append(None)
    if n_weeks > 12:  # rolling window
        drop = n_weeks - 12
        hist["weeks"] = hist["weeks"][drop:]
        for slot in hist["areas"].values():
            for fk in HIST_FUELS:
                slot[fk] = slot[fk][drop:]
    hist_file.write_text(json.dumps(hist, ensure_ascii=False))
    print(f"history: {len(hist['weeks'])} week(s) tracked")

    WEB.mkdir(parents=True, exist_ok=True)
    payload_prices = json.dumps({"weeks": weeks, "areas": geocoded}, ensure_ascii=False)
    payload_stations = json.dumps(stations, ensure_ascii=False)
    payload_brand = json.dumps(brand_prices, ensure_ascii=False)
    targets = [WEB, Path(__file__).parent.parent / "public" / "data"]
    for t in targets:
        t.mkdir(parents=True, exist_ok=True)
        (t / "prices.json").write_text(payload_prices)
        (t / "stations.json").write_text(payload_stations)
        if brand_prices:
            (t / "brand_prices.json").write_text(payload_brand)
    print("wrote prices.json + stations.json + brand_prices.json to",
          ", ".join(str(t) for t in targets))


if __name__ == "__main__":
    main()
