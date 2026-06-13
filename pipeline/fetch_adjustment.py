#!/usr/bin/env python3
"""Fetch DOE price adjustment advisory and write public/data/adjustment.json.

DOE releases adjustment notices (usually Sunday evening) before the Monday
effective date. This script tries to parse the DOE news feed; if it fails,
the file is left unchanged so the previous advisory stays visible until it
expires.

Output format:
  {
    "expires": "YYYY-MM-DD",       // effective date (Monday)
    "items": [
      {"fuel": "Diesel", "delta": -0.80},
      {"fuel": "Gasoline RON 95", "delta": -0.65},
      {"fuel": "Gasoline RON 91", "delta": -0.50}
    ],
    "source": "DOE Energy Advisory No. 2026-XX"
  }

Usage:
  python pipeline/fetch_adjustment.py                    # auto-fetch
  python pipeline/fetch_adjustment.py --manual           # interactive prompt
  python pipeline/fetch_adjustment.py --clear            # remove advisory
"""

import json
import re
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).parent.parent
OUT = ROOT / "public" / "data" / "adjustment.json"


def next_monday() -> str:
    today = date.today()
    days_ahead = (7 - today.weekday()) % 7 or 7
    return (today + timedelta(days=days_ahead)).isoformat()


def _parse_delta(text: str) -> "float | None":
    m = re.search(r"(increase|decrease|rollback|roll back|down|up)\s+(?:by\s+)?(?:php\s*|₱\s*)?(\d+\.\d+)",
                  text, re.IGNORECASE)
    if not m:
        return None
    delta = float(m.group(2))
    direction = m.group(1).lower()
    return -delta if direction in ("decrease", "rollback", "roll back", "down") else delta


def fetch_doe() -> "dict | None":
    """Try to fetch the latest DOE adjustment advisory from their news feed."""
    try:
        import requests
        headers = {"User-Agent": "FuelWatchPH/1.0 (+https://phfuelwatch.com)"}
        # DOE Energy Regulatory Office press releases RSS / news
        urls = [
            "https://www.doe.gov.ph/price-oil-monitoring",
            "https://www.doe.gov.ph/news-and-updates",
        ]
        for url in urls:
            r = requests.get(url, headers=headers, timeout=15)
            if not r.ok:
                continue
            html = r.text.lower()
            # Look for adjustment keywords near price figures
            if "effective" in html and ("diesel" in html or "gasoline" in html):
                print(f"  found potential advisory at {url}")
                # Simple heuristic — real parser would need Playwright for JS SPAs
                items = []
                for fuel_kw, fuel_label in [
                    ("diesel", "Diesel"),
                    ("ron 95", "Gasoline RON 95"),
                    ("ron 91", "Gasoline RON 91"),
                ]:
                    idx = html.find(fuel_kw)
                    if idx == -1:
                        continue
                    snippet = html[max(0, idx - 100):idx + 200]
                    delta = _parse_delta(snippet)
                    if delta is not None:
                        items.append({"fuel": fuel_label, "delta": delta})
                if items:
                    return {
                        "expires": next_monday(),
                        "items": items,
                        "source": "DOE Advisory (auto-parsed)",
                    }
    except Exception as e:
        print(f"  fetch failed: {e}", file=sys.stderr)
    return None


def manual_input() -> dict:
    print("Enter upcoming price adjustment (leave blank to skip a fuel):")
    items = []
    for fuel_label in ["Diesel", "Gasoline RON 95", "Gasoline RON 91", "Gasoline RON 97"]:
        val = input(f"  {fuel_label} delta (e.g. -0.80 or +0.50, blank=skip): ").strip()
        if not val:
            continue
        try:
            items.append({"fuel": fuel_label, "delta": float(val)})
        except ValueError:
            print(f"  skipped (invalid)")
    source = input("Source label (e.g. 'DOE Advisory No. 2026-12'): ").strip() or "DOE Advisory"
    expires = input(f"Effective date [{next_monday()}]: ").strip() or next_monday()
    return {"expires": expires, "items": items, "source": source}


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--manual", action="store_true", help="Interactive manual input")
    ap.add_argument("--clear", action="store_true", help="Remove current advisory")
    args = ap.parse_args()

    if args.clear:
        OUT.write_text("{}\n")
        print("adjustment.json cleared")
        return

    if args.manual:
        data = manual_input()
    else:
        print("Trying to fetch DOE adjustment advisory…")
        data = fetch_doe()
        if not data:
            print("  auto-fetch returned no results — leaving existing file unchanged")
            print("  Run with --manual to enter the advisory manually")
            return

    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print(f"wrote {OUT}")
    if data.get("items"):
        for item in data["items"]:
            sign = "▲" if item["delta"] > 0 else "▼"
            print(f"  {item['fuel']}: {sign}₱{abs(item['delta']):.2f}")
    print(f"  expires: {data.get('expires')}")


if __name__ == "__main__":
    main()
