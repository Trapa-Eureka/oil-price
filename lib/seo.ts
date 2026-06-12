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
  { slug: "diesel-price", key: "DIESEL", label: "Diesel", short: "Diesel" },
  { slug: "ron91-price", key: "RON 91", label: "Gasoline RON 91", short: "RON 91" },
  { slug: "ron95-price", key: "RON 95", label: "Gasoline RON 95", short: "RON 95" },
  { slug: "ron97-price", key: "RON 97", label: "Gasoline RON 97", short: "RON 97" },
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
    let slug = slugify(`${a.city}-${a.province}`);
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
