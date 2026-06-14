#!/bin/sh
# Weekly DOE data refresh, run locally (GitHub runners are blocked by the
# DOE site's Cloudflare). Fetches PDFs, rebuilds web data, commits and pushes
# the result — the push triggers the Vercel production deploy.
#
# Scheduled via launchd: scripts/com.fuelwatch.weekly.plist
set -e
cd "$(dirname "$0")/.."

echo "=== weekly update $(date '+%Y-%m-%d %H:%M') ==="

# the external drive must be mounted
[ -d data ] || { echo "repo data/ missing (drive not mounted?)"; exit 1; }

./update_data.sh

git add public/data/prices.json public/data/stations.json \
        public/data/prices-prev.json public/data/history.json \
        public/data/insights.json 2>/dev/null || true
if git diff --cached --quiet; then
  echo "No data changes this week."
  exit 0
fi
git commit -m "data: DOE weekly price update ($(date '+%Y-%m-%d'))"
git push origin main
echo "pushed — Vercel redeploys automatically"

# fire price-alert pushes once the new data is live (deploy takes ~2 min)
SITE_URL="${SITE_URL:-https://oil-price-sigma.vercel.app}"
CRON_SECRET=$(grep '^CRON_SECRET=' .env.local 2>/dev/null | cut -d= -f2)
if [ -n "$CRON_SECRET" ]; then
  echo "waiting for deploy, then dispatching push alerts…"
  sleep 180
  curl -s -X POST "$SITE_URL/api/push/dispatch" -H "x-cron-key: $CRON_SECRET" || true
  echo ""
fi
