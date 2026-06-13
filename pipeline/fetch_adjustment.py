#!/usr/bin/env python3
"""Fetch DOE price adjustment advisory and write public/data/adjustment.json.

DOE releases adjustment notices (usually Sunday evening) before the Monday
effective date. This script tries Claude AI first, then a heuristic fallback.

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
  python pipeline/fetch_adjustment.py                    # auto-fetch (AI + fallback)
  python pipeline/fetch_adjustment.py --manual           # interactive prompt
  python pipeline/fetch_adjustment.py --clear            # remove advisory
"""

import json
import os
import re
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).parent.parent
OUT = ROOT / "public" / "data" / "adjustment.json"


def _load_env_local():
    """Load .env.local into os.environ (skips already-set keys)."""
    env_file = ROOT / ".env.local"
    if not env_file.exists():
        return
    for line in env_file.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k not in os.environ:
            os.environ[k] = v


def next_monday() -> str:
    today = date.today()
    days_ahead = (7 - today.weekday()) % 7 or 7
    return (today + timedelta(days=days_ahead)).isoformat()


def _strip_html(html: str) -> str:
    text = re.sub(r"<style[^>]*>.*?</style>", " ", html, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<script[^>]*>.*?</script>", " ", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def fetch_doe_ai() -> "dict | None":
    """Use Claude to extract price adjustment from DOE pages."""
    try:
        import requests
        import anthropic

        headers = {"User-Agent": "FuelWatchPH/1.0 (+https://phfuelwatch.com)"}
        urls = [
            "https://www.doe.gov.ph/price-oil-monitoring",
            "https://www.doe.gov.ph/news-and-updates",
        ]

        chunks = []
        for url in urls:
            try:
                r = requests.get(url, headers=headers, timeout=15)
                if not r.ok:
                    continue
                text = _strip_html(r.text)
                if any(kw in text.lower() for kw in ["adjustment", "effective", "diesel", "gasoline"]):
                    chunks.append(f"[{url}]\n{text[:4000]}")
                    print(f"  fetched {url} ({len(text)} chars)")
            except Exception as e:
                print(f"  could not fetch {url}: {e}", file=sys.stderr)

        if not chunks:
            print("  no relevant content found on DOE pages")
            return None

        client = anthropic.Anthropic()
        response = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=512,
            system=(
                "You extract DOE Philippines upcoming fuel price adjustment data. "
                "Return ONLY valid JSON: "
                '{"expires":"YYYY-MM-DD","items":[{"fuel":"Diesel","delta":-0.80}],"source":"DOE Advisory No. 2026-XX"} '
                "expires = next Monday effective date (ISO). "
                "delta = negative for decrease, positive for increase. "
                "Return {} if no upcoming adjustment found."
            ),
            messages=[{"role": "user", "content": "\n\n".join(chunks)}],
        )

        raw = response.content[0].text.strip()
        m = re.search(r"\{.*\}", raw, re.DOTALL)
        if not m:
            return None
        data = json.loads(m.group())
        if data.get("items"):
            print(f"  AI extracted {len(data['items'])} item(s)")
            return data
        print("  AI found no upcoming adjustment data")
    except ImportError:
        print("  anthropic package not installed — run: pip install anthropic", file=sys.stderr)
    except json.JSONDecodeError as e:
        print(f"  AI response parse error: {e}", file=sys.stderr)
    except Exception as e:
        print(f"  AI fetch failed: {e}", file=sys.stderr)
    return None


def _parse_delta(text: str) -> "float | None":
    m = re.search(
        r"(increase|decrease|rollback|roll back|down|up)\s+(?:by\s+)?(?:php\s*|₱\s*)?(\d+\.\d+)",
        text, re.IGNORECASE,
    )
    if not m:
        return None
    delta = float(m.group(2))
    direction = m.group(1).lower()
    return -delta if direction in ("decrease", "rollback", "roll back", "down") else delta


def fetch_doe_heuristic() -> "dict | None":
    """Heuristic fallback: regex-based extraction."""
    try:
        import requests
        headers = {"User-Agent": "FuelWatchPH/1.0 (+https://phfuelwatch.com)"}
        urls = [
            "https://www.doe.gov.ph/price-oil-monitoring",
            "https://www.doe.gov.ph/news-and-updates",
        ]
        for url in urls:
            r = requests.get(url, headers=headers, timeout=15)
            if not r.ok:
                continue
            html = r.text.lower()
            if "effective" in html and ("diesel" in html or "gasoline" in html):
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
                    return {"expires": next_monday(), "items": items, "source": "DOE Advisory (auto-parsed)"}
    except Exception as e:
        print(f"  heuristic fetch failed: {e}", file=sys.stderr)
    return None


def fetch_doe() -> "dict | None":
    """Try AI-powered parsing first, fall back to heuristic."""
    print("  Trying AI-powered extraction…")
    data = fetch_doe_ai()
    if data:
        return data
    print("  Falling back to heuristic parser…")
    return fetch_doe_heuristic()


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
            print("  skipped (invalid)")
    source = input("Source label (e.g. 'DOE Advisory No. 2026-12'): ").strip() or "DOE Advisory"
    expires = input(f"Effective date [{next_monday()}]: ").strip() or next_monday()
    return {"expires": expires, "items": items, "source": source}


def main():
    _load_env_local()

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
        print("Fetching DOE adjustment advisory…")
        data = fetch_doe()
        if not data:
            print("  no results — leaving existing file unchanged")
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
