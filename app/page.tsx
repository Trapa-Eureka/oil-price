import { Metadata } from "next";
import { promises as fs } from "fs";
import path from "path";
import MapAppClient from "./_components/MapAppClient";

const ROOT = process.cwd();
const FUEL_LABELS: Record<string, string> = {
  DIESEL: "Diesel",
  "RON 91": "Gasoline RON 91",
  "RON 95": "Gasoline RON 95",
  "RON 97": "Gasoline RON 97",
};
const DEFAULT_FUEL = "DIESEL";

async function stationMeta(stationId: string, fuelKey: string) {
  try {
    const [stationsRaw, pricesRaw] = await Promise.all([
      fs.readFile(path.join(ROOT, "public", "data", "stations.json"), "utf-8"),
      fs.readFile(path.join(ROOT, "public", "data", "prices.json"), "utf-8"),
    ]);
    const stations: any[] = JSON.parse(stationsRaw);
    const prices = JSON.parse(pricesRaw);

    const station = stations.find((s) => s.id === stationId);
    if (!station?.area) return null;

    const area = prices.areas?.[station.area];
    if (!area) return null;

    const product = area.products?.[fuelKey];
    const overall = product?.overall;
    if (!overall) return null;

    return {
      stationName: station.name as string,
      city: area.city as string,
      province: area.province as string,
      week: area.week as string,
      fuel: FUEL_LABELS[fuelKey] ?? fuelKey,
      lo: (overall[0] as number).toFixed(2),
      hi: (overall[1] as number).toFixed(2),
    };
  } catch {
    return null;
  }
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ station?: string; fuel?: string }>;
}): Promise<Metadata> {
  const sp = await searchParams;
  const stationId = sp.station ?? "";
  const fuelKey = sp.fuel && FUEL_LABELS[sp.fuel] ? sp.fuel : DEFAULT_FUEL;

  const base: Metadata = {
    title: "PH Fuel Watch — Philippines Fuel Price Map",
    description:
      "Live diesel & gasoline prices across the Philippines. DOE weekly data · 12,000+ stations. Prices are indicative and may differ at the pump.",
  };

  if (!stationId) return base;

  const meta = await stationMeta(stationId, fuelKey);
  if (!meta) return base;

  const title = `${meta.fuel} near ${meta.stationName} — ${meta.city}, ${meta.province}`;
  const description = `${meta.fuel} in ${meta.city} costs ₱${meta.lo}–₱${meta.hi}/L this week (${meta.week}). View on PH Fuel Watch.`;
  const og =
    "/api/og?" +
    new URLSearchParams({
      fuel: meta.fuel,
      place: `${meta.city}, ${meta.province}`,
      lo: meta.lo,
      hi: meta.hi,
      week: meta.week,
    }).toString();

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: [{ url: og, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [og] },
  };
}

export default function Home() {
  return <MapAppClient />;
}
