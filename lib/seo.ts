/* Build-time data access for the programmatic SEO pages.
   Reads the same JSON the map uses; pages are fully static (SSG) and
   refresh whenever the weekly data commit triggers a redeploy. */
import { promises as fs } from "fs";
import path from "path";

export interface FuelDef {
  slug: string;
  key: string;
  label: string;
  short: string;
}

export const FUELS: FuelDef[] = [
  { slug: "diesel-price",       key: "DIESEL",      label: "Diesel",          short: "Diesel" },
  { slug: "diesel-plus-price",  key: "DIESEL PLUS", label: "Diesel Plus",     short: "Diesel+" },
  { slug: "gasoline-ron91-price", key: "RON 91",    label: "Gasoline RON 91", short: "RON 91" },
  { slug: "gasoline-ron95-price", key: "RON 95",    label: "Gasoline RON 95", short: "RON 95" },
  { slug: "gasoline-ron97-price", key: "RON 97",    label: "Gasoline RON 97", short: "RON 97" },
  { slug: "kerosene-price",     key: "KEROSENE",    label: "Kerosene",        short: "Kerosene" },
];

export interface RegionDef {
  slug: string;
  label: string;
  keys: readonly string[];
}

export const REGIONS: RegionDef[] = [
  { slug: "ncr",         label: "Metro Manila (NCR)", keys: ["NCR"] },
  { slug: "north-luzon", label: "North Luzon",        keys: ["North Luzon"] },
  { slug: "south-luzon", label: "South Luzon",        keys: ["South Luzon (IV-A)", "South Luzon (IV-B)", "South Luzon (V)"] },
  { slug: "visayas",     label: "Visayas",            keys: ["Visayas"] },
  { slug: "mindanao",    label: "Mindanao",           keys: ["Mindanao"] },
];

export interface SeoArea {
  key: string;
  slug: string;
  city: string;
  province: string;
  region: string;
  week: string;
  lat: number;
  lon: number;
  products: Record<string, { brands: Record<string, [number, number]>; overall: [number, number] | null; common: number | null }>;
  stationCount: number;
}

export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

let cache: { areas: SeoArea[]; bySlug: Map<string, SeoArea> } | null = null;

export async function loadAreas() {
  if (cache) return cache;
  const root = process.cwd();
  const prices = JSON.parse(
    await fs.readFile(path.join(root, "public/data/prices.json"), "utf-8"));
  const stations = JSON.parse(
    await fs.readFile(path.join(root, "public/data/stations.json"), "utf-8"));
  const counts: Record<string, number> = {};
  for (const s of stations) {
    // count stations physically located in the area's town (tarea), not the
    // wider price-reference group — keeps the "N stations" claim honest
    if (s.tarea) counts[s.tarea] = (counts[s.tarea] || 0) + 1;
  }
  const areas: SeoArea[] = [];
  const bySlug = new Map<string, SeoArea>();
  for (const [key, a] of Object.entries<any>(prices.areas)) {
    // slug is baked into prices.json by build_all.py (single source shared
    // with the map client); fall back to computing it for older data files
    let slug = a.slug || slugify(`${a.city}-${a.province}`);
    while (bySlug.has(slug)) slug += "-2"; // collision guard
    const area: SeoArea = {
      key, slug,
      city: a.city, province: a.province, region: a.region,
      week: a.week, lat: a.lat, lon: a.lon,
      products: a.products,
      stationCount: counts[key] || 0,
    };
    areas.push(area);
    bySlug.set(slug, area);
  }
  cache = { areas, bySlug };
  return cache;
}

export const fuelBySlug = (slug: string) => FUELS.find((f) => f.slug === slug);

export const fmtP = (v: number) => `₱${v.toFixed(2)}`;

/* ---- nationwide cheapest rankings (/cheapest/[fuel]) ---- */
export const rankSlug = (f: FuelDef) =>
  f.slug.replace("gasoline-", "").replace("-price", ""); // diesel, ron91...

export const fuelByRankSlug = (slug: string) =>
  FUELS.find((f) => rankSlug(f) === slug);

export async function getRanking(fuelKey: string, n = 10) {
  const { areas } = await loadAreas();
  const ranked = areas
    .filter((a) => a.products[fuelKey]?.overall)
    .map((a) => ({ area: a, lo: a.products[fuelKey].overall![0] }))
    .sort((x, y) => x.lo - y.lo);
  return { cheapest: ranked.slice(0, n), priciest: ranked.slice(-5).reverse(), total: ranked.length };
}

export async function getRankingByRegion(fuelKey: string, regionSlug: string, n = 10) {
  const region = REGIONS.find((r) => r.slug === regionSlug);
  if (!region) return null;
  const { areas } = await loadAreas();
  const ranked = areas
    .filter((a) => (region.keys as readonly string[]).includes(a.region) && a.products[fuelKey]?.overall)
    .map((a) => ({ area: a, lo: a.products[fuelKey].overall![0] }))
    .sort((x, y) => x.lo - y.lo);
  return { cheapest: ranked.slice(0, n), priciest: ranked.slice(-5).reverse(), total: ranked.length, region };
}

/* ---- 12-week price history (public/data/history.json) ---- */
let histCache: { weeks: string[]; areas: Record<string, Record<string, ([number, number] | null)[]>> } | null | undefined;

export async function loadHistory() {
  if (histCache !== undefined) return histCache;
  try {
    histCache = JSON.parse(await fs.readFile(
      path.join(process.cwd(), "public/data/history.json"), "utf-8"));
  } catch {
    histCache = null;
  }
  return histCache;
}

export async function areaAllFuelsHistory(areaKey: string) {
  const h = await loadHistory();
  if (!h || !h.weeks?.length) return null;
  const result: Record<string, { week: string; lo: number; hi: number }[]> = {};
  for (const f of FUELS) {
    const series = h.areas?.[areaKey]?.[f.key];
    if (!series) continue;
    const points = h.weeks
      .map((week, i) => {
        const v = series[i];
        return v ? { week, lo: v[0], hi: v[1] } : null;
      })
      .filter((p): p is { week: string; lo: number; hi: number } => p !== null);
    if (points.length >= 1) result[f.key] = points;
  }
  return Object.keys(result).length ? result : null;
}

export async function areaHistory(areaKey: string, fuelKey: string) {
  const h = await loadHistory();
  const series = h?.areas?.[areaKey]?.[fuelKey];
  if (!h || !series) return null;
  const points = h.weeks
    .map((week, i) => ({ week, lo: series[i] ? series[i]![0] : null }))
    .filter((p) => p.lo != null) as { week: string; lo: number }[];
  return points.length >= 2 ? points : null;
}
