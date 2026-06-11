/* Crowdsourced price reports: storage + validation + aggregation.
   Ported from server.py. Storage is a JSON file for local dev parity;
   swap `loadReports`/`saveReport` for a managed DB (e.g. Supabase) before
   deploying — serverless filesystems are read-only and per-instance. */
import { promises as fs } from "fs";
import path from "path";

const ROOT = process.cwd();
const REPORTS_PATH = path.join(ROOT, "data", "reports.json");
const PRICES_PATH = path.join(ROOT, "public", "data", "prices.json");
const STATIONS_PATH = path.join(ROOT, "public", "data", "stations.json");

export const FUELS = new Set(["DIESEL", "RON 91", "RON 95", "RON 97"]);
const FRESH_SECS = 7 * 24 * 3600;
const BAND_SLACK = 0.2; // accept reports within DOE band ±20%
const MEDIAN_SLACK = 0.15; // drop reports >15% off the station median
const RATE_LIMIT = 30; // per IP per hour

export interface Report {
  station: string;
  fuel: string;
  price: number;
  ts: number;
}

export async function loadReports(): Promise<Report[]> {
  try {
    return JSON.parse(await fs.readFile(REPORTS_PATH, "utf-8"));
  } catch {
    return [];
  }
}

export async function saveReport(entry: Report): Promise<void> {
  const reports = await loadReports();
  reports.push(entry);
  await fs.mkdir(path.dirname(REPORTS_PATH), { recursive: true });
  await fs.writeFile(REPORTS_PATH, JSON.stringify(reports, null, 0));
}

/* ---- DOE plausibility band ---- */
let stationArea: Map<string, string> | null = null;
let areaProducts: Record<string, any> | null = null;

async function loadDoe() {
  if (stationArea) return;
  try {
    const prices = JSON.parse(await fs.readFile(PRICES_PATH, "utf-8"));
    const stations = JSON.parse(await fs.readFile(STATIONS_PATH, "utf-8"));
    areaProducts = {};
    for (const [k, a] of Object.entries<any>(prices.areas)) {
      areaProducts[k] = a.products;
    }
    stationArea = new Map(
      stations.filter((s: any) => s.area).map((s: any) => [s.id, s.area]),
    );
  } catch {
    stationArea = new Map();
    areaProducts = {};
  }
}

export async function plausible(
  station: string,
  fuel: string,
  price: number,
): Promise<boolean> {
  await loadDoe();
  const area = stationArea!.get(station);
  const overall = area ? areaProducts![area]?.[fuel]?.overall : null;
  if (!overall) return true;
  const [lo, hi] = overall;
  return price >= lo * (1 - BAND_SLACK) && price <= hi * (1 + BAND_SLACK);
}

/* ---- aggregation ---- */
export async function summarize() {
  const now = Date.now() / 1000;
  const grouped = new Map<string, Report[]>();
  for (const r of await loadReports()) {
    if (now - r.ts > FRESH_SECS) continue;
    const key = `${r.station}\u0000${r.fuel}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(r);
  }
  const out: Record<string, Record<string, any>> = {};
  for (const [key, rs] of grouped) {
    const [st, fuel] = key.split("\u0000");
    // with 3+ reports, drop outliers >15% from the median before picking
    // the latest — a lone troll report can't move the price
    let kept = rs;
    if (rs.length >= 3) {
      const sorted = [...rs].map((r) => r.price).sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      kept = rs.filter((r) => Math.abs(r.price - med) <= med * MEDIAN_SLACK);
      if (!kept.length) kept = rs;
    }
    const latest = kept.reduce((a, b) => (b.ts > a.ts ? b : a));
    (out[st] ||= {})[fuel] = { price: latest.price, ts: latest.ts, count: rs.length };
  }
  return out;
}

/* ---- naive per-IP rate limit ----
   In-memory: fine for a single local process, NOT meaningful on serverless
   (each instance has its own memory) — replace with KV before deploying. */
const ipHits = new Map<string, number[]>();

export function rateLimited(ip: string): boolean {
  const now = Date.now() / 1000;
  const hits = (ipHits.get(ip) || []).filter((t) => now - t < 3600);
  if (hits.length >= RATE_LIMIT) {
    ipHits.set(ip, hits);
    return true;
  }
  hits.push(now);
  ipHits.set(ip, hits);
  return false;
}
