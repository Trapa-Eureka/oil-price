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

async function loadFresh(): Promise<(Report & { photo?: string | null })[]> {
  const client = db();
  if (!client) return [];
  const since = new Date(Date.now() - FRESH_SECS * 1000).toISOString();
  let { data, error } = await client
    .from("reports")
    .select("station, fuel, price, created_at, photo_url")
    .gt("created_at", since)
    .limit(10000);
  if (error) {
    // photo_url not migrated yet — degrade gracefully to the base columns
    // (rows lack photo_url, so widen the type explicitly)
    const fallback = await client
      .from("reports")
      .select("station, fuel, price, created_at")
      .gt("created_at", since)
      .limit(10000);
    data = fallback.data as any;
    error = fallback.error;
  }
  if (error) throw new Error(`reports select failed: ${error.message}`);
  return (data || []).map((r) => ({
    station: r.station,
    fuel: r.fuel,
    price: Number(r.price),
    ts: new Date(r.created_at).getTime() / 1000,
    photo: r.photo_url || null,
  }));
}

export async function saveReport(
  entry: { station: string; fuel: string; price: number; photo_url?: string },
  ipHash: string,
): Promise<void> {
  const client = db();
  if (!client) throw new Error("storage not configured");
  const { error } = await client
    .from("reports")
    .insert({ ...entry, ip_hash: ipHash });
  if (error) throw new Error(`report insert failed: ${error.message}`);
}

/* photo attachment -> Supabase Storage (bucket: report-photos, public read) */
export async function uploadPhoto(dataUrl: string, station: string): Promise<string | null> {
  const client = db();
  if (!client) return null;
  const m = dataUrl.match(/^data:image\/jpeg;base64,(.+)$/);
  if (!m) return null;
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length > 600_000) return null; // client compresses; hard cap anyway
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null; // must be real JPEG
  const key = `${station.replace(/[^a-z0-9]/gi, "_")}/${Date.now()}.jpg`;
  const { error } = await client.storage
    .from("report-photos")
    .upload(key, bytes, { contentType: "image/jpeg" });
  if (error) throw new Error(`photo upload failed: ${error.message}`);
  return client.storage.from("report-photos").getPublicUrl(key).data.publicUrl;
}

/* one-tap "price is right" confirmations */
export async function saveConfirm(station: string, fuel: string, ipHash: string) {
  const client = db();
  if (!client) throw new Error("storage not configured");
  const { error } = await client
    .from("confirms")
    .insert({ station, fuel, ip_hash: ipHash });
  if (error) throw new Error(`confirm insert failed: ${error.message}`);
}

async function loadConfirmCounts(): Promise<Map<string, number>> {
  const client = db();
  const out = new Map<string, number>();
  if (!client) return out;
  const since = new Date(Date.now() - FRESH_SECS * 1000).toISOString();
  const { data, error } = await client
    .from("confirms")
    .select("station, fuel")
    .gt("created_at", since)
    .limit(20000);
  if (error || !data) return out;
  for (const r of data) {
    const k = `${r.station}\u0000${r.fuel}`;
    out.set(k, (out.get(k) || 0) + 1);
  }
  return out;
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
let stationBrand: Map<string, string> | null = null;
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
    stationBrand = new Map(
      stations.map((s: any) => [s.id, s.brand || "INDEPENDENT"]),
    );
  } catch {
    stationArea = new Map();
    stationBrand = new Map();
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

export async function plausibleAI(
  station: string,
  fuel: string,
  price: number,
): Promise<{ ok: boolean; reason?: string }> {
  try {
    await loadDoe();
    const area = stationArea!.get(station);
    const brand = stationBrand!.get(station) || "INDEPENDENT";
    const overall = area ? areaProducts![area]?.[fuel]?.overall : null;

    const doeLine = overall
      ? `DOE band for this area: ₱${overall[0].toFixed(2)} – ₱${overall[1].toFixed(2)}`
      : "No DOE band available for this area";
    const midpoint = overall ? ((overall[0] + overall[1]) / 2).toFixed(2) : null;

    const Anthropic = (await import("@anthropic-ai/sdk")).default;
    const client = new Anthropic();

    const msg = await Promise.race([
      client.messages.create({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 64,
        messages: [{
          role: "user",
          content:
            `Report: ${brand} station · ${area || "unknown area"} · ${fuel}\n` +
            `Reported price: ₱${price.toFixed(2)}\n` +
            `${doeLine}\n` +
            (midpoint ? `Area midpoint: ₱${midpoint}\n` : "") +
            `\nIs this report plausible? Consider typos and obvious outliers. ` +
            `Return JSON only: {"valid":true,"reason":""} or {"valid":false,"reason":"brief reason"}`,
        }],
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
    ]);

    const raw = (msg as any).content[0].text.trim();
    const m = raw.match(/\{.*\}/s);
    if (!m) return { ok: true };
    const result = JSON.parse(m[0]);
    return { ok: result.valid !== false, reason: result.reason || undefined };
  } catch {
    return { ok: true }; // fail open — never block a report due to AI unavailability
  }
}

/* ---- aggregation ---- */
export async function summarize() {
  const confirms = await loadConfirmCounts();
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
    const photo = [...kept].reverse().find((r: any) => r.photo) as any;
    (out[st] ||= {})[fuel] = {
      price: latest.price, ts: latest.ts, count: rs.length,
      photo: photo?.photo || null,
      up: confirms.get(key) || 0,
    };
  }
  return out;
}
