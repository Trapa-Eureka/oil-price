#!/usr/bin/env python3
"""Brand-level fuel price aggregation for PH Fuel Watch.

Two sources, merged in priority order (lower = higher priority):
  1. Web scrapers  — official weekly retail prices from brand websites
  2. DOE-derived   — median of brand-specific prices already in parsed DOE areas

Both output shape:
  { region: { brand: { fuel: price } } }

Usage from build_all.py:
  from scrape_brands import build as build_brand_prices
  brand_prices = build_brand_prices(geocoded)
  # → write to data/brand_prices.json

CLI dry-run:
  python pipeline/scrape_brands.py --no-scrape   # DOE-derived only (always works)
  python pipeline/scrape_brands.py               # DOE-derived + web scrapers
"""

import json
import logging
import re
import sys
from collections import defaultdict
from pathlib import Path

logger = logging.getLogger(__name__)

FUELS = {"DIESEL", "RON 91", "RON 95", "RON 97", "DIESEL PLUS", "KEROSENE"}

# Luzon sub-regions: if a scraper only returns one "Luzon" bucket,
# propagate it to all Luzon sub-regions in the DOE data.
LUZON_REGIONS = [
    "North Luzon",
    "South Luzon (IV-A)",
    "South Luzon (IV-B)",
    "South Luzon (V)",
]

# DOE brand names that are not real brands (skip in aggregation)
_SKIP_BRANDS = {"OVERALL RANGE", "COMMON PRICE", "__all", "INDEPENDENT"}

# Brand name normalization (DOE PDF spelling → OSM/standard)
_BRAND_NORM = {
    "TOTALENERGIES": "TOTAL",
    "TOTAL ENERGIES": "TOTAL",
    "CLEAN FUEL": "CLEANFUEL",
}


# ── DOE-derived aggregation ───────────────────────────────────────────────────

def derive_from_doe(geocoded: dict) -> dict:
    """Aggregate brand prices from already-parsed DOE area data.

    Each DOE area's 'products' dict has per-brand [min, max] price pairs.
    Collects all (region, brand, fuel) observations and returns the median,
    giving a representative brand price per region from existing data.
    """
    # region → brand → fuel → [prices]
    agg: dict = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))

    for area in geocoded.values():
        region = area.get("region", "")
        if not region:
            continue
        for fuel, data in (area.get("products") or {}).items():
            if fuel not in FUELS:
                continue
            for brand, rng in (data.get("brands") or {}).items():
                if brand in _SKIP_BRANDS:
                    continue
                brand = _BRAND_NORM.get(brand, brand)
                if not isinstance(rng, (list, tuple)) or len(rng) < 2:
                    continue
                agg[region][brand][fuel].append((rng[0] + rng[1]) / 2)

    result: dict = {}
    for region, brands in agg.items():
        result[region] = {}
        for brand, fuels in brands.items():
            result[region][brand] = {}
            for fuel, prices in fuels.items():
                s = sorted(prices)
                result[region][brand][fuel] = round(s[len(s) // 2], 2)

    return result


# ── Web scrapers ──────────────────────────────────────────────────────────────
#
# Each scraper returns { DOE_region: { fuel: price } } for one brand.
# Regions must match the keys used in derive_from_doe (e.g. "NCR", "Visayas").
#
# NOTE: HTML selectors were written against sites as of June 2026.
# If a scraper returns empty, the site likely changed layout — inspect
# the page and update the table/selector logic below.

def _get(url: str, timeout: int = 20) -> "str | None":
    try:
        import requests
        r = requests.get(url, timeout=timeout, headers={
            "User-Agent": "Mozilla/5.0 (FuelWatchPH/1.0; +https://phfuelwatch.com)"
        })
        r.raise_for_status()
        return r.text
    except Exception as e:
        logger.warning("GET %s failed: %s", url, e)
        return None


def _price(text: str) -> "float | None":
    m = re.search(r"\b(\d{2,3})\.(\d{2})\b", text.replace(",", ""))
    return float(m.group()) if m else None


def _map_region(text: str) -> "list[str]":
    """Map a brand page region label to one or more DOE region keys."""
    t = text.lower()
    if any(k in t for k in ("metro", "ncr", "manila")):
        return ["NCR"]
    if any(k in t for k in ("visayas", "cebu", "iloilo")):
        return ["Visayas"]
    if any(k in t for k in ("mindanao", "davao", "cdo", "zamboanga")):
        return ["Mindanao"]
    if "luzon" in t:
        return LUZON_REGIONS
    return []


def _parse_price_table(html: str, brand: str) -> dict:
    """Generic table parser used by all brand scrapers.

    Looks for <table> elements containing at least two of the four known fuel
    keys in their headers, then maps rows to regions.
    """
    try:
        from bs4 import BeautifulSoup
    except ImportError:
        logger.warning("beautifulsoup4 not installed — run: pip install beautifulsoup4")
        return {}

    soup = BeautifulSoup(html, "html.parser")
    result: dict = {}

    for table in soup.find_all("table"):
        raw_headers = [th.get_text(" ", strip=True).upper()
                       for th in table.find_all("th")]
        if not raw_headers:
            # some tables use <td> in the first row as headers
            first_row = table.find("tr")
            raw_headers = [td.get_text(" ", strip=True).upper()
                           for td in (first_row.find_all("td") if first_row else [])]

        col_fuel: dict = {}
        for i, h in enumerate(raw_headers):
            if "DIESEL" in h and "PLUS" not in h and "EURO" not in h:
                col_fuel[i] = "DIESEL"
            elif any(x in h for x in ("RON 97", "97", "BLAZE", "V-POWER RACING", "TURBO")):
                col_fuel[i] = "RON 97"
            elif any(x in h for x in ("RON 95", "95", "V-POWER", "NITRO", "FUELSAVE 95")):
                col_fuel[i] = "RON 95"
            elif any(x in h for x in ("RON 91", "91", "FUELSAVE UNLEADED", "REGULAR")):
                col_fuel[i] = "RON 91"

        if len(col_fuel) < 2:
            continue  # not a price table

        for row in table.find_all("tr")[1:]:
            cells = row.find_all(["td", "th"])
            if not cells:
                continue
            region_text = cells[0].get_text(" ", strip=True)
            doe_regions = _map_region(region_text)
            if not doe_regions:
                continue
            for doe_r in doe_regions:
                result.setdefault(doe_r, {})
                for col_i, fuel in col_fuel.items():
                    if col_i < len(cells):
                        p = _price(cells[col_i].get_text())
                        if p and 30 <= p <= 200:
                            result[doe_r][fuel] = p

        if result:
            logger.info("%s: found price table (%d regions)", brand, len(result))
            return result

    logger.info("%s: no price table found in page", brand)
    return {}


def scrape_shell() -> dict:
    # Verify URL at: https://www.pilipinas-shell.com.ph (Motor Fuel Prices page)
    html = _get("https://www.pilipinas-shell.com.ph/en_ph/home/motor-fuel-prices.html")
    return _parse_price_table(html, "SHELL") if html else {}


def scrape_petron() -> dict:
    # Verify URL at: https://www.petron.com (Fuel Price section)
    html = _get("https://www.petron.com/fuel-price/")
    return _parse_price_table(html, "PETRON") if html else {}


def scrape_caltex() -> dict:
    # Verify URL at: https://www.caltex.com/ph (Pump Price page)
    html = _get("https://www.caltex.com/ph/retail/fuels/pump-price.html")
    return _parse_price_table(html, "CALTEX") if html else {}


def scrape_seaoil() -> dict:
    # Verify URL at: https://seaoil.com.ph (Fuel Prices page)
    html = _get("https://seaoil.com.ph/fuel-prices")
    return _parse_price_table(html, "SEAOIL") if html else {}


def scrape_phoenix() -> dict:
    # Verify URL at: https://phoenixfuels.ph (Fuel Prices page)
    html = _get("https://phoenixfuels.ph/fuel-prices/")
    return _parse_price_table(html, "PHOENIX") if html else {}


def scrape_flying_v() -> dict:
    # Verify URL at: https://flyingv.com.ph (Fuel Prices page)
    html = _get("https://flyingv.com.ph/fuel-prices/")
    return _parse_price_table(html, "FLYING V") if html else {}


def scrape_unioil() -> dict:
    # Verify URL at: https://www.unioil.com.ph (Fuel Prices page)
    html = _get("https://www.unioil.com.ph/fuel-prices/")
    return _parse_price_table(html, "UNIOIL") if html else {}


def scrape_jetti() -> dict:
    # Verify URL at: https://jettipetroleum.com (Fuel Prices page)
    html = _get("https://jettipetroleum.com/fuel-prices/")
    return _parse_price_table(html, "JETTI") if html else {}


def scrape_cleanfuel() -> dict:
    # Verify URL at: https://www.cleanfuel.com.ph (Fuel Prices page)
    html = _get("https://www.cleanfuel.com.ph/fuel-prices/")
    return _parse_price_table(html, "CLEANFUEL") if html else {}


_SCRAPERS = {
    "SHELL": scrape_shell,
    "PETRON": scrape_petron,
    "CALTEX": scrape_caltex,
    "SEAOIL": scrape_seaoil,
    "PHOENIX": scrape_phoenix,
    "FLYING V": scrape_flying_v,
    "UNIOIL": scrape_unioil,
    "JETTI": scrape_jetti,
    "CLEANFUEL": scrape_cleanfuel,
}


def scrape_all() -> dict:
    """Run all brand scrapers.  Returns { brand: { region: { fuel: price } } }.
    Silently skips unreachable sites."""
    out: dict = {}
    for brand, fn in _SCRAPERS.items():
        try:
            data = fn()
            if data:
                out[brand] = data
                total = sum(len(v) for v in data.values())
                logger.info("scraped %s: %d region×fuel entries", brand, total)
            else:
                logger.info("scraped %s: 0 entries (site unreachable or layout changed)", brand)
        except Exception as e:
            logger.warning("%s scraper error: %s", brand, e)
    return out


# ── Merge ─────────────────────────────────────────────────────────────────────

def _invert(scraped: dict) -> dict:
    """Convert { brand: { region: { fuel: price } } }
    to     { region: { brand: { fuel: price } } }"""
    out: dict = {}
    for brand, regions in scraped.items():
        for region, fuels in regions.items():
            out.setdefault(region, {}).setdefault(brand, {}).update(fuels)
    return out


def merge(doe_derived: dict, scraped: dict) -> dict:
    """Overlay scraped prices on top of DOE-derived prices.
    Scraped prices (official brand website) take priority.

    doe_derived: { region: { brand: { fuel: price } } }
    scraped:     { brand:  { region: { fuel: price } } }  ← from scrape_all()
    returns:     { region: { brand: { fuel: price } } }
    """
    import copy
    result = copy.deepcopy(doe_derived)
    for region, brands in _invert(scraped).items():
        for brand, fuels in brands.items():
            result.setdefault(region, {}).setdefault(brand, {}).update(fuels)
    return result


# ── Public API ────────────────────────────────────────────────────────────────

def build(geocoded: dict, run_scrapers: bool = True) -> dict:
    """Build complete brand price table.

    Args:
        geocoded:     the `geocoded` dict from build_all.py after geocoding
        run_scrapers: if False, only use DOE-derived prices (faster, offline)

    Returns: { region: { brand: { fuel: price } } }
    """
    doe_derived = derive_from_doe(geocoded)
    if run_scrapers:
        scraped = scrape_all()
        if scraped:
            return merge(doe_derived, scraped)
    return doe_derived


# ── CLI ───────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import argparse

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    ap = argparse.ArgumentParser(description="Scrape / derive brand fuel prices")
    ap.add_argument("--no-scrape", action="store_true",
                    help="Skip web scrapers, use DOE-derived data only")
    ap.add_argument("--prices-json", default=None,
                    help="Path to prices.json (default: public/data/prices.json)")
    ap.add_argument("--out", default=None,
                    help="Output path (default: public/data/brand_prices.json)")
    args = ap.parse_args()

    root = Path(__file__).parent.parent
    prices_path = Path(args.prices_json) if args.prices_json else \
        root / "public" / "data" / "prices.json"
    out_path = Path(args.out) if args.out else \
        root / "public" / "data" / "brand_prices.json"

    if not prices_path.exists():
        print(f"ERROR: {prices_path} not found — run build_all.py first", file=sys.stderr)
        sys.exit(1)

    geocoded = json.loads(prices_path.read_text())["areas"]
    result = build(geocoded, run_scrapers=not args.no_scrape)

    out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    total = sum(
        len(fuels)
        for brands in result.values()
        for fuels in brands.values()
    )
    print(f"wrote {out_path}  ({len(result)} regions, {total} brand×fuel entries)")

    # summary table
    for region in sorted(result):
        brands_in_region = sorted(result[region])
        print(f"  {region}: {', '.join(brands_in_region)}")
