#!/usr/bin/env python3
"""Fetch all fuel stations in the Philippines from OSM Overpass.

Output (raw, no area assignment): data/stations_raw.json
  [{"id", "name", "brand", "lat", "lon"}, ...]
Area assignment happens in build_all.py against geocoded DOE areas.

Google Places integration (optional flags):
  --google-discover   Find stations present in Google but missing from OSM.
                      Uses DOE area centroids (294 points) as search seeds.
                      ~300–900 API requests (~$10–$29, within free credit).
  --google-validate   Check each OSM station against Google Places and mark
                      permanently-closed stations (adds "closed":1 field).
                      1 request per station → expensive for full set; use
                      --validate-sample N to limit to N stations for testing.
  --validate-sample N Limit --google-validate to N stations (default: all).

Examples:
  python pipeline/fetch_stations.py                          # OSM only
  python pipeline/fetch_stations.py --google-discover        # OSM + discovery
  python pipeline/fetch_stations.py --google-validate --validate-sample 200
"""
import json
import math
import os
import re
import subprocess
import sys
import time
from pathlib import Path

OVERPASS = "https://overpass-api.de/api/interpreter"
QUERY = """
[out:json][timeout:300];
area["name:en"="Philippines"]["admin_level"="2"]->.ph;
nwr["amenity"="fuel"](area.ph);
out center tags;
"""

# Google Places API (New)
PLACES_NEARBY_URL = "https://places.googleapis.com/v1/places:searchNearby"
PLACES_FIELD_MASK = (
    "places.id,places.displayName,places.location,"
    "places.businessStatus,places.formattedAddress,"
    "places.regularOpeningHours"
)

BRAND_PATTERNS = [
    ("PETRON",    r"petron"),
    ("SHELL",     r"shell"),
    ("CALTEX",    r"caltex"),
    ("PHOENIX",   r"phoenix"),
    ("TOTAL",     r"total"),
    ("FLYING V",  r"flying\s*v"),
    ("UNIOIL",    r"unioil"),
    ("SEAOIL",    r"sea\s*oil"),
    ("PTT",       r"\bptt\b"),
    ("JETTI",     r"jetti"),
    ("MY GAS",    r"my\s*gas"),
    ("CLEANFUEL", r"clean\s*fuel"),
]


def classify_brand(tags):
    blob = " ".join(tags.get(k, "") for k in ("brand", "name", "operator")).lower()
    for key, pat in BRAND_PATTERNS:
        if re.search(pat, blob):
            return key
    return "INDEPENDENT"


# ── Google Places helpers ──────────────────────────────────────────────────────

def _load_api_key():
    key = os.environ.get("GOOGLE_PLACES_API_KEY")
    if key:
        return key
    for fname in (".env.local", ".env"):
        p = Path(__file__).parent.parent / fname
        if p.exists():
            for line in p.read_text().splitlines():
                if line.startswith("GOOGLE_PLACES_API_KEY="):
                    return line.split("=", 1)[1].strip().strip("\"'")
    return None


def _haversine_m(lat1, lon1, lat2, lon2):
    R = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    a = (math.sin(math.radians(lat2 - lat1) / 2) ** 2
         + math.cos(phi1) * math.cos(phi2)
         * math.sin(math.radians(lon2 - lon1) / 2) ** 2)
    return R * 2 * math.asin(math.sqrt(a))


def _places_nearby(lat, lon, radius_m, api_key, page_token=None):
    """One Google Places Nearby Search request. Returns (places, next_page_token)."""
    import requests as _req
    body = {
        "includedTypes": ["gas_station"],
        "maxResultCount": 20,
        "locationRestriction": {
            "circle": {
                "center": {"latitude": lat, "longitude": lon},
                "radius": float(radius_m),
            }
        },
    }
    if page_token:
        body["pageToken"] = page_token
    resp = _req.post(
        PLACES_NEARBY_URL,
        json=body,
        headers={
            "X-Goog-Api-Key": api_key,
            "X-Goog-FieldMask": PLACES_FIELD_MASK,
        },
        timeout=20,
    )
    resp.raise_for_status()
    data = resp.json()
    return data.get("places", []), data.get("nextPageToken")


def _google_station(place, existing_coords):
    """Convert a Google Place dict to our station dict, or None if duplicate/closed."""
    loc = place.get("location", {})
    plat = loc.get("latitude", 0)
    plon = loc.get("longitude", 0)
    if not plat:
        return None
    if place.get("businessStatus") == "CLOSED_PERMANENTLY":
        return None
    # skip if within 100 m of any existing station
    if any(_haversine_m(plat, plon, elat, elon) < 100
           for elat, elon in existing_coords):
        return None
    name = (place.get("displayName") or {}).get("text", "")
    brand = classify_brand({"name": name, "brand": ""})
    entry = {
        "id": f"place/{place['id']}",
        "name": name or brand.title(),
        "brand": brand,
        "lat": round(plat, 6),
        "lon": round(plon, 6),
        "place_id": place["id"],
        "address": place.get("formattedAddress", ""),
    }
    # 24/7 from opening hours
    oh = place.get("regularOpeningHours", {})
    if oh.get("openNow") and len(oh.get("periods", [])) == 1:
        entry["h24"] = 1
    elif oh.get("weekdayDescriptions"):
        # e.g. ["Monday: 6:00 AM – 10:00 PM", ...]
        entry["hours"] = "; ".join(oh["weekdayDescriptions"])
    return entry


def discover_from_google(stations, api_key, prices_path):
    """Search DOE area centroids for stations not in OSM.

    Uses 294 geocoded DOE areas as seeds with 10 km radius.
    Estimated cost: 294–882 Nearby Search requests ≈ $9–$28.
    """
    seeds = []
    try:
        areas = json.loads(Path(prices_path).read_text())["areas"]
        for a in areas.values():
            if a.get("lat") and a.get("lon"):
                seeds.append((a["lat"], a["lon"],
                               f"{a['city']}, {a['province']}"))
    except Exception as e:
        print(f"  seed load failed ({e}), using fallback grid", file=sys.stderr)
        # rough 1° grid covering Philippines bounding box
        for lat in [x * 0.5 for x in range(10, 42)]:   # 5 – 21°N
            for lon in [x * 0.5 for x in range(234, 254)]:  # 117 – 127°E
                seeds.append((lat, lon, f"{lat},{lon}"))

    existing_coords = [(s["lat"], s["lon"]) for s in stations]
    new_places = {}  # place_id -> station dict
    req_count = 0
    est_cost = 0.0

    print(f"Google discovery: {len(seeds)} seeds, radius=10 km")
    print(f"  estimated requests: {len(seeds)}–{len(seeds)*3}  "
          f"cost: ${len(seeds)*0.032:.2f}–${len(seeds)*3*0.032:.2f}")

    for i, (lat, lon, label) in enumerate(seeds):
        try:
            places, token = _places_nearby(lat, lon, 10_000, api_key)
            req_count += 1
            est_cost += 0.032

            while True:
                for p in places:
                    s = _google_station(p, existing_coords)
                    if s and p["id"] not in new_places:
                        new_places[p["id"]] = s
                        existing_coords.append((s["lat"], s["lon"]))

                if not token:
                    break
                time.sleep(0.3)
                places, token = _places_nearby(lat, lon, 10_000, api_key,
                                               page_token=token)
                req_count += 1
                est_cost += 0.032

        except Exception as e:
            print(f"  [{i+1}/{len(seeds)}] {label}: {e}", file=sys.stderr)

        if (i + 1) % 50 == 0 or i + 1 == len(seeds):
            print(f"  [{i+1}/{len(seeds)}] {len(new_places)} new stations "
                  f"| {req_count} requests | ${est_cost:.2f}")
        time.sleep(0.12)  # ~8 req/s, well under the 600/min quota

    result = list(new_places.values())
    print(f"discovery done: {len(result)} new stations, "
          f"{req_count} requests, est. ${est_cost:.2f}")
    return result


def validate_with_google(stations, api_key, sample=None):
    """Check OSM stations against Google Places; mark closed ones.

    Sends one 100 m Nearby Search per station.
    Cost: $0.032 per station — use --validate-sample N to limit.
    """
    subset = stations[:sample] if sample else stations
    est_cost = len(subset) * 0.032
    print(f"Google validation: {len(subset)} stations, est. ${est_cost:.2f}")
    if sample and sample < len(stations):
        print(f"  (sample mode — remaining {len(stations)-sample} stations unchanged)")

    matched = closed_count = 0
    for i, s in enumerate(subset):
        try:
            places, _ = _places_nearby(s["lat"], s["lon"], 100, api_key)
            best = next(
                (p for p in places
                 if _haversine_m(s["lat"], s["lon"],
                                 p.get("location", {}).get("latitude", 0),
                                 p.get("location", {}).get("longitude", 0)) < 100),
                None,
            )
            if best:
                matched += 1
                s["place_id"] = best["id"]
                if best.get("businessStatus") == "CLOSED_PERMANENTLY":
                    s["closed"] = 1
                    closed_count += 1
                if best.get("formattedAddress") and not s.get("address"):
                    s["address"] = best["formattedAddress"]
        except Exception as e:
            print(f"  [{i+1}] {s['id']}: {e}", file=sys.stderr)

        if (i + 1) % 200 == 0 or i + 1 == len(subset):
            print(f"  [{i+1}/{len(subset)}] matched={matched} closed={closed_count}")
        time.sleep(0.12)

    print(f"validation done: {matched} matched, {closed_count} marked closed")
    return stations


# ── OSM fetch ─────────────────────────────────────────────────────────────────

def fetch_osm():
    raw = subprocess.run(
        ["curl", "-sS", "--max-time", "320",
         "-A", "ph-fuel-price-prototype/0.1",
         "--data-urlencode", "data=" + QUERY, OVERPASS],
        capture_output=True, text=True, check=True,
    ).stdout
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
        oh = tags.get("opening_hours", "").strip()
        if oh == "24/7":
            entry["h24"] = 1
        elif oh:
            entry["hours"] = oh  # e.g. "Mo-Fr 06:00-22:00; Sa-Su 07:00-21:00"
        if tags.get("car_wash") == "yes":
            entry["wash"] = 1
        if tags.get("shop") in ("convenience", "kiosk", "yes"):
            entry["shop"] = 1
        stations.append(entry)
    return stations


# ── main ──────────────────────────────────────────────────────────────────────

def main():
    import argparse
    ap = argparse.ArgumentParser(description="Fetch PH fuel stations (OSM + optional Google Places)")
    ap.add_argument("out", nargs="?", default="data/stations_raw.json",
                    help="Output path (default: data/stations_raw.json)")
    ap.add_argument("--google-discover", action="store_true",
                    help="Add stations found in Google Places but missing from OSM")
    ap.add_argument("--google-validate", action="store_true",
                    help="Check each OSM station against Google and mark closed ones")
    ap.add_argument("--validate-sample", type=int, default=None, metavar="N",
                    help="Limit --google-validate to N stations")
    ap.add_argument("--prices-json", default="public/data/prices.json",
                    help="Path to prices.json for DOE area seeds (discovery mode)")
    args = ap.parse_args()

    out_path = Path(args.out)

    # ── 1. OSM ────────────────────────────────────────────────────────────────
    print("Fetching OSM stations…")
    stations = fetch_osm()
    print(f"OSM: {len(stations)} stations")

    # ── 2. Google Places (optional) ───────────────────────────────────────────
    if args.google_discover or args.google_validate:
        api_key = _load_api_key()
        if not api_key:
            print("ERROR: GOOGLE_PLACES_API_KEY not set in env or .env.local",
                  file=sys.stderr)
            sys.exit(1)

        if args.google_discover:
            new = discover_from_google(stations, api_key, args.prices_json)
            stations.extend(new)
            print(f"after discovery: {len(stations)} stations total "
                  f"(+{len(new)} from Google)")

        if args.google_validate:
            stations = validate_with_google(
                stations, api_key, sample=args.validate_sample)
            closed = sum(1 for s in stations if s.get("closed"))
            print(f"closed stations flagged: {closed}")

    # ── 3. Write ──────────────────────────────────────────────────────────────
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(stations, ensure_ascii=False))
    print(f"wrote {out_path}: {len(stations)} stations")


if __name__ == "__main__":
    main()
