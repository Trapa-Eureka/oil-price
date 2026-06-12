/* Crowdsourced price reports: Supabase storage + validation + aggregation.

   Table (see README/SQL): reports(id, station, fuel, price, ip_hash, created_at)
   RLS is enabled with no policies — only this server (service key) can touch it. */
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";

const ROOT = process.cwd();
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

/* ---- supabase client (server-only; service key bypasses RLS) ---- */
let supa: SupabaseClient | null | undefined;

export function db(): SupabaseClient | null {
  if (supa !== undefined) return supa;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  supa = url && key
    ? createClient(url, key, { auth: { persistSession: false } })
    : null;
  if (!supa) console.warn("SUPABASE_URL/SUPABASE_SERVICE_KEY not set — reports disabled");
  return supa;
}

export const hashIp = (ip: string) =>
  createHash("sha256").update(ip).digest("hex").slice(0, 24);

async function loadFresh(): Promise<Report[]> {
  const client = db();
  if (!client) return [];
  const since = new Date(Date.now() - FRESH_SECS * 1000).toISOString();
  const { data, error } = await client
    .from("reports")
    .select("station, fuel, price, created_at")
    .gt("created_at", since)
    .limit(10000);
  if (error) throw new Error(`reports select failed: ${error.message}`);
  return (data || []).map((r) => ({
    station: r.station,
    fuel: r.fuel,
    price: Number(r.price),
    ts: new Date(r.created_at).getTime() / 1000,
  }));
}

export async function saveReport(
  entry: { station: string; fuel: string; price: number },
  ipHash: string,
): Promise<void> {
  const client = db();
  if (!client) throw new Error("storage not configured");
  const { error } = await client
    .from("reports")
    .insert({ ...entry, ip_hash: ipHash });
  if (error) throw new Error(`report insert failed: ${error.message}`);
}

export async function rateLimited(ipHash: string): Promise<boolean> {
  const client = db();
  if (!client) return false;
  const since = new Date(Date.now() - 3600 * 1000).toISOString();
  const { count, error } = await client
    .from("reports")
    .select("id", { count: "exact", head: true })
    .eq("ip_hash", ipHash)
    .gt("created_at", since);
  if (error) return false; // fail open: a broken limiter shouldn't block reports
  return (count ?? 0) >= RATE_LIMIT;
}

/* ---- DOE plausibility band (from the bundled weekly JSON) ---- */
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
  const grouped = new Map<string, Report[]>();
  for (const r of await loadFresh()) {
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
