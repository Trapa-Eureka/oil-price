#!/usr/bin/env python3
"""Static server for web/ plus a tiny crowdsourced price-report API.

  GET  /api/reports          -> {"<stationId>": {"<FUEL>": {"price", "ts", "count"}}}
                                (latest report per station+fuel, last 7 days)
  POST /api/report           <- {"station": id, "fuel": "DIESEL", "price": 76.10}

Reports append to data/reports.json. No auth — prototype only; per-IP
rate limit of 30 reports/hour.
"""
import json
import statistics
import time
from collections import defaultdict
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).parent
WEB = ROOT / "web"
REPORTS = ROOT / "data" / "reports.json"
FUELS = {"DIESEL", "RON 91", "RON 95", "RON 97"}
FRESH_SECS = 7 * 24 * 3600
RATE_LIMIT = 30  # per IP per hour
BAND_SLACK = 0.20    # accept reports within DOE band ±20%
MEDIAN_SLACK = 0.15  # drop reports >15% off the station median

_ip_hits = defaultdict(list)

# station id -> area key, area key -> products (for plausibility checks)
_station_area = {}
_area_products = {}


def load_doe():
    try:
        prices = json.loads((WEB / "data" / "prices.json").read_text())
        stations = json.loads((WEB / "data" / "stations.json").read_text())
        _area_products.update(
            {k: a["products"] for k, a in prices["areas"].items()})
        _station_area.update(
            {s["id"]: s["area"] for s in stations if s.get("area")})
    except Exception as e:
        print(f"DOE data unavailable, band check disabled: {e}")


def plausible(station, fuel, price):
    """Reject reports far outside the station's DOE band, when known."""
    products = _area_products.get(_station_area.get(station)) or {}
    overall = (products.get(fuel) or {}).get("overall")
    if not overall:
        return True
    lo, hi = overall
    return lo * (1 - BAND_SLACK) <= price <= hi * (1 + BAND_SLACK)


def load_reports():
    if REPORTS.exists():
        return json.loads(REPORTS.read_text())
    return []


def save_report(entry):
    reports = load_reports()
    reports.append(entry)
    REPORTS.parent.mkdir(exist_ok=True)
    REPORTS.write_text(json.dumps(reports, ensure_ascii=False, indent=0))


def summarize():
    now = time.time()
    grouped = defaultdict(list)
    for r in load_reports():
        if now - r["ts"] <= FRESH_SECS:
            grouped[(r["station"], r["fuel"])].append(r)
    out = {}
    for (st, fuel), rs in grouped.items():
        # with 3+ reports, drop outliers >15% from the median before
        # picking the latest — a lone troll report can't move the price
        if len(rs) >= 3:
            med = statistics.median(r["price"] for r in rs)
            kept = [r for r in rs
                    if abs(r["price"] - med) <= med * MEDIAN_SLACK] or rs
        else:
            kept = rs
        latest = max(kept, key=lambda r: r["ts"])
        out.setdefault(st, {})[fuel] = {
            "price": latest["price"], "ts": latest["ts"], "count": len(rs)}
    return out


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kw):
        super().__init__(*args, directory=str(WEB), **kw)

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/api/reports":
            return self._json(200, summarize())
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/report":
            return self._json(404, {"error": "not found"})
        ip = self.client_address[0]
        now = time.time()
        _ip_hits[ip] = [t for t in _ip_hits[ip] if now - t < 3600]
        if len(_ip_hits[ip]) >= RATE_LIMIT:
            return self._json(429, {"error": "rate limited"})
        try:
            length = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(length))
            station = str(data["station"])[:64]
            fuel = data["fuel"]
            price = round(float(data["price"]), 2)
            assert fuel in FUELS and 30 <= price <= 250 and station
        except Exception:
            return self._json(400, {"error": "bad request"})
        if not plausible(station, fuel, price):
            return self._json(422, {"error": "price far outside the DOE range for this area"})
        _ip_hits[ip].append(now)
        save_report({"station": station, "fuel": fuel, "price": price,
                     "ts": now})
        return self._json(200, {"ok": True})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    import sys
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8741
    load_doe()
    print(f"serving web/ + report API on http://localhost:{port}")
    ThreadingHTTPServer(("", port), Handler).serve_forever()
