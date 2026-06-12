#!/usr/bin/env python3
"""Fetch all fuel stations in the Philippines from OSM Overpass.

Output (raw, no area assignment): data/stations_raw.json
  [{"id", "name", "brand", "lat", "lon"}, ...]
Area assignment happens in build_all.py against geocoded DOE areas.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

OVERPASS = "https://overpass-api.de/api/interpreter"
QUERY = """
[out:json][timeout:300];
area["name:en"="Philippines"]["admin_level"="2"]->.ph;
nwr["amenity"="fuel"](area.ph);
out center tags;
"""

BRAND_PATTERNS = [
    ("PETRON", r"petron"),
    ("SHELL", r"shell"),
    ("CALTEX", r"caltex"),
    ("PHOENIX", r"phoenix"),
    ("TOTAL", r"total"),
    ("FLYING V", r"flying\s*v"),
    ("UNIOIL", r"unioil"),
    ("SEAOIL", r"sea\s*oil"),
    ("PTT", r"\bptt\b"),
    ("JETTI", r"jetti"),
    ("MY GAS", r"my\s*gas"),
]


def classify_brand(tags):
    blob = " ".join(tags.get(k, "") for k in ("brand", "name", "operator")).lower()
    for key, pat in BRAND_PATTERNS:
        if re.search(pat, blob):
            return key
    return "INDEPENDENT"


def main():
    out_path = Path(sys.argv[1] if len(sys.argv) > 1 else "data/stations_raw.json")
    raw = subprocess.run(
        ["curl", "-sS", "--max-time", "320",
         "-A", "ph-fuel-price-prototype/0.1",
         "--data-urlencode", "data=" + QUERY, OVERPASS],
        capture_output=True, text=True, check=True).stdout
    data = json.loads(raw)

    stations = []
    for el in data["elements"]:
        tags = el.get("tags", {})
        lat = el.get("lat") or el.get("center", {}).get("lat")
        lon = el.get("lon") or el.get("center", {}).get("lon")
        if lat is None:
            continue
        brand = classify_brand(tags)
        name = tags.get("name") or tags.get("brand") or brand.title()
        entry = {
            "id": f'{el["type"]}/{el["id"]}',
            "name": name,
            "brand": brand,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
        }
        # amenity flags for map filters (only stored when true)
        if tags.get("opening_hours", "").strip() == "24/7":
            entry["h24"] = 1
        if tags.get("car_wash") == "yes":
            entry["wash"] = 1
        if tags.get("shop") in ("convenience", "kiosk", "yes"):
            entry["shop"] = 1
        stations.append(entry)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(stations, ensure_ascii=False))
    print(f"stations: {len(stations)}")


if __name__ == "__main__":
    main()
