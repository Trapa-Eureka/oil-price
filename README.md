# PH Fuel Watch — nationwide pump price map (prototype)

> **Status:** Development started 2026-06-11; live from late June to August
> 2026. Paused to cut hosting costs. Last price update: 2026-08-21.

Fuel price map for the Philippines, built from DOE weekly PDFs.

Map-based fuel price viewer for the Philippines, modeled on Korean fuel-price
apps (Opinet-style UX). Zoomed out: per-city/municipality price chips. Zoomed
in: per-station pins with brand badges and DOE price bands, plus a bottom
detail sheet. Area search (Nominatim) and "Search this area" re-query included.

## Data sources

- **Prices**: DOE (Department of Energy) weekly "Price Monitoring of Liquid
  Fuels" PDFs — NCR, Visayas, Mindanao, South Luzon (IV-A/IV-B/V), and North
  Luzon (scanned PDF, ingested via tesseract OCR). City or municipality x
  brand x product min/max bands. There is no official per-station real-time
  feed in the Philippines; exact pump prices come from crowdsourced reports
  (see below).
- **Reports**: user-submitted pump prices via the in-app Report button,
  stored in data/reports.json; fresh reports (<7 days) override the DOE band
  on pins and in the detail sheet.
- **Stations**: OpenStreetMap Overpass (`amenity=fuel`, whole country),
  ~10,800 stations with brand classification. All station IDs in
  `public/data/stations.json` are OSM IDs; Google Places data is not
  redistributed in this repository.
- **Geocoding**: offline GeoNames PH gazetteer (data/PH.txt + admin2Codes.txt)
  for DOE area centroids; stations are assigned to the nearest area (<=60km).

## Layout

```
app/                            Next.js app (the current UI)
  page.tsx                      client component hosting the map app
  map-logic.js                  imperative app logic (ported verbatim)
  globals.css                   styles (ported verbatim)
  api/report(s)/route.ts        crowdsourced report API
  api/_lib/reports.ts           validation + outlier filtering + storage
public/data/                    prices.json, stations.json (served to client)
data/doe_*.pdf                  DOE weekly PDFs (7 regions)
data/PH.txt, admin2Codes.txt    GeoNames gazetteer
data/stations_raw.json          raw Overpass fetch
data/reports.json               crowdsourced price reports (file adapter)
pipeline/fetch_pdfs.py          scrape DOE listings -> latest PDF per region
pipeline/parse_doe_pdf.py       NCR table parser
pipeline/parse_doe_regional.py  province/municipality table parser
pipeline/ocr_pdf.py             scanned PDF -> word boxes (tesseract TSV)
pipeline/fetch_stations.py      Overpass -> data/stations_raw.json
pipeline/build_all.py           parse + geocode + assign -> web/data + public/data
server.py                       legacy static server + API (superseded by app/)
update_data.sh                  weekly refresh runner
web/index.html                  legacy single-file UI (kept for reference)
```

## Run

```sh
./update_data.sh              # latest DOE PDFs -> rebuild web data
./update_data.sh --stations   # also re-fetch OSM stations (slower; monthly)

npm run dev                   # Next.js dev server (UI + report API)
# open http://localhost:3000
```

Before deploying to Vercel: swap the file-based report storage in
app/api/_lib/reports.ts for a managed DB (serverless filesystems are
read-only) and move the in-memory rate limit to a KV store.

Weekly auto-refresh runs LOCALLY via launchd (doe.gov.ph's Cloudflare blocks
GitHub-hosted runners, so the Actions workflow is manual-only):

```sh
# install the Wednesday 09:00 schedule (one-time)
cp scripts/com.fuelwatch.weekly.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.fuelwatch.weekly.plist

# logs
tail -f /tmp/fuelwatch-weekly.log
```

The job fetches PDFs, rebuilds public/data, commits, and pushes — the push
triggers the Vercel production deploy.

Requires `pdfplumber` (`pip install pdfplumber`), `curl`, and for North Luzon
OCR: `tesseract` + `pdftoppm` (poppler).

## Price resolution order (per station)

1. Area (city/municipality) x brand band from the DOE report
2. Area-wide overall range
3. Province-wide brand band
4. Nationwide brand band

The bottom sheet labels which level was used and the report week.

## PDF parsing notes

The DOE PDFs are messy; the parsers handle:
- two-line stacked headers (OVERALL/RANGE), column drift (dash-glyph anchors)
- province labels printed once per group (nearest-label assignment)
- template stray text overprinting real labels — garbled names are recovered
  by deinterleaving against GeoNames candidates (e.g. "RBooxarasc Cayity" ->
  Roxas City)
- overall ranges recomputed from brand bands rather than read positionally

## Known limitations

- OCR'd North Luzon labels can mis-assign a city to a neighboring province
  (vertical label drift); prices still come from the right table row.
- The report API has no auth — prototype only (per-IP rate limit).
- 6 of 300 DOE areas fail geocoding and are excluded.

## Next milestones

- List view, favorites, price alerts
- Report moderation / outlier filtering
- Deploy (static data + small API; any PaaS)

## License

Code: [MIT](LICENSE).

Data: station locations are © OpenStreetMap contributors, available under the
[ODbL](https://www.openstreetmap.org/copyright). Fuel prices come from public
DOE (Department of Energy, Philippines) reports.
