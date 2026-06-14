#!/bin/sh
# Weekly data refresh: latest DOE PDFs -> parse/geocode -> web/data/*.json
# DOE publishes new advisories every Tuesday; schedule e.g.:
#   crontab: 0 9 * * 3 cd /Volumes/T7/work/oil && ./update_data.sh >> data/update.log 2>&1
# Pass --stations to also re-fetch the OSM station list (slow; monthly is fine).
set -e
cd "$(dirname "$0")"

echo "[$(date '+%Y-%m-%d %H:%M')] fetching DOE PDFs"
python3 pipeline/fetch_pdfs.py

if [ "$1" = "--stations" ]; then
  echo "[$(date '+%Y-%m-%d %H:%M')] refreshing OSM stations"
  python3 pipeline/fetch_stations.py data/stations_raw.json
fi

echo "[$(date '+%Y-%m-%d %H:%M')] building web data"
python3 pipeline/build_all.py

echo "[$(date '+%Y-%m-%d %H:%M')] generating AI insights"
python3 pipeline/gen_insights.py || echo "insights generation failed (non-fatal)"

echo "[$(date '+%Y-%m-%d %H:%M')] done"
