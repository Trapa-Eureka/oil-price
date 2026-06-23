#!/usr/bin/env python3
"""Generate one-sentence AI price trend insights for each area×fuel.

Reads public/data/history.json (rolling 12-week price data) and writes
public/data/insights.json — a flat map of "area-key:fuel-key" → insight text.

Only generates for area×fuel pairs with ≥2 weeks of price data.
Skips entries that haven't changed since last run (using a hash).

Usage:
  python pipeline/gen_insights.py            # full run
  python pipeline/gen_insights.py --dry-run  # print without writing
"""

import hashlib
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).parent.parent
HISTORY = ROOT / "public" / "data" / "history.json"
OUT = ROOT / "public" / "data" / "insights.json"
PRICES = ROOT / "public" / "data" / "prices.json"

FUEL_LABELS = {
    "DIESEL": "Diesel",
    "RON 91": "Gasoline RON 91",
    "RON 95": "Gasoline RON 95",
    "RON 97": "Gasoline RON 97",
    "DIESEL PLUS": "Diesel Plus",
    "KEROSENE": "Kerosene",
}


def _load_env_local():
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


def _national_avg(prices_data: dict, fuel_key: str) -> "float | None":
    vals = []
    for area in prices_data.get("areas", {}).values():
        slot = area.get("products", {}).get(fuel_key)
        if slot and slot.get("overall"):
            lo, hi = slot["overall"]
            vals.append((lo + hi) / 2)
    return sum(vals) / len(vals) if vals else None


def _build_prompt(area_name: str, fuel_label: str, weeks: list, entries: list,
                  nat_avg: "float | None") -> str:
    lines = []
    for i, entry in enumerate(entries):
        if entry is None:
            continue
        lo, hi = entry
        mid = (lo + hi) / 2
        week_label = weeks[i] if i < len(weeks) else f"Week {i+1}"
        lines.append(f"  {week_label}: ₱{lo:.2f}–₱{hi:.2f} (mid ₱{mid:.2f})")

    nat_line = f"National average this week: ₱{nat_avg:.2f}" if nat_avg else ""
    return (
        f"Price history for {fuel_label} in {area_name}, Philippines:\n"
        + "\n".join(lines)
        + (f"\n{nat_line}" if nat_line else "")
        + "\n\nWrite ONE concise, neutral English sentence (max 15 words) stating only the "
        "factual price trend: direction (rising/falling/stable), total change in ₱, and weeks. "
        "Do NOT editorialize, assign blame, or comment on government, policy, or affordability; "
        "treat the figures as indicative DOE-monitoring data, not guaranteed pump prices. "
        "Example: 'Diesel fell ₱1.20 over 4 weeks, now ₱0.60 below the national average.'"
    )


def _gen_insight(client, key: str, area_name: str, fuel_label: str,
                 weeks: list, entries: list, nat_avg: "float | None") -> "tuple[str, str]":
    prompt = _build_prompt(area_name, fuel_label, weeks, entries, nat_avg)
    msg = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=64,
        messages=[{"role": "user", "content": prompt}],
    )
    text = msg.content[0].text.strip().strip('"').strip("'")
    return key, text


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--workers", type=int, default=8, help="Parallel API calls")
    args = ap.parse_args()

    _load_env_local()

    try:
        import anthropic
        client = anthropic.Anthropic()
    except ImportError:
        print("anthropic package not installed — run: pip install anthropic", file=sys.stderr)
        sys.exit(1)

    if not HISTORY.exists():
        print("history.json not found — run fetch pipeline first")
        sys.exit(1)

    hist = json.loads(HISTORY.read_text())
    prices_data = json.loads(PRICES.read_text()) if PRICES.exists() else {}
    weeks = hist.get("weeks", [])

    existing = json.loads(OUT.read_text()) if OUT.exists() else {}
    results = dict(existing)

    tasks = []
    for area_key, area_data in hist.get("areas", {}).items():
        area_name = area_key  # preserve original casing (matches s.area in the UI)
        for fuel_key, entries in area_data.items():
            valid = [e for e in entries if e is not None]
            if len(valid) < 2:
                continue
            # key must match UI: `${s.area}:${fuel.toLowerCase()}`
            key = f"{area_key}:{fuel_key.lower()}"
            # Skip if data unchanged
            data_hash = hashlib.md5(json.dumps(entries).encode()).hexdigest()[:8]
            if existing.get(f"{key}:hash") == data_hash:
                continue
            fuel_label = FUEL_LABELS.get(fuel_key, fuel_key)
            nat_avg = _national_avg(prices_data, fuel_key)
            tasks.append((key, area_name, fuel_label, weeks, entries, nat_avg, data_hash))

    if not tasks:
        print(f"All {len(existing)} insights up to date — nothing to regenerate")
        return

    print(f"Generating {len(tasks)} insight(s) with {args.workers} workers…")

    def run(t):
        key, area_name, fuel_label, weeks_, entries, nat_avg, data_hash = t
        k, text = _gen_insight(client, key, area_name, fuel_label, weeks_, entries, nat_avg)
        return k, text, data_hash

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(run, t): t[0] for t in tasks}
        done = 0
        for fut in as_completed(futures):
            try:
                k, text, data_hash = fut.result()
                results[k] = text
                results[f"{k}:hash"] = data_hash
                done += 1
                print(f"  [{done}/{len(tasks)}] {k}: {text}")
            except Exception as e:
                print(f"  error for {futures[fut]}: {e}", file=sys.stderr)

    if args.dry_run:
        print("\n--- dry run, not writing ---")
        return

    # Write only the insight entries (strip :hash keys for the public file)
    public = {k: v for k, v in results.items() if ":hash" not in k}
    out_with_hashes = results  # keep hashes in the same file for next-run cache

    OUT.write_text(json.dumps(out_with_hashes, ensure_ascii=False, indent=2) + "\n")
    print(f"\nwrote {len(public)} insights → {OUT}")


if __name__ == "__main__":
    main()
