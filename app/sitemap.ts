import type { MetadataRoute } from "next";
import { FUELS, REGIONS, loadAreas, rankSlug } from "@/lib/seo";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { areas } = await loadAreas();
  const base = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "http://localhost:3000";
  const entries: MetadataRoute.Sitemap = [
    { url: base, changeFrequency: "weekly", priority: 1 },
    ...FUELS.map((f) => ({
      url: `${base}/cheapest/${rankSlug(f)}`,
      changeFrequency: "weekly" as const,
      priority: 0.9,
    })),
  ];
  // regional ranking pages
  for (const f of FUELS) {
    for (const r of REGIONS) {
      const hasData = areas.some(
        (a) => (r.keys as readonly string[]).includes(a.region) && a.products[f.key]?.overall,
      );
      if (hasData) {
        entries.push({
          url: `${base}/cheapest/${rankSlug(f)}/${r.slug}`,
          changeFrequency: "weekly" as const,
          priority: 0.8,
        });
      }
    }
  }

  // area × fuel pages + history pages
  const historyAdded = new Set<string>();
  for (const f of FUELS) {
    for (const a of areas) {
      if (a.products[f.key]?.overall) {
        entries.push({
          url: `${base}/${f.slug}/${a.slug}`,
          changeFrequency: "weekly",
          priority: f.key === "DIESEL" ? 0.8 : 0.6,
        });
      }
    }
  }
  for (const a of areas) {
    if (!historyAdded.has(a.slug)) {
      entries.push({
        url: `${base}/history/${a.slug}`,
        changeFrequency: "weekly" as const,
        priority: 0.5,
      });
      historyAdded.add(a.slug);
    }
  }
  return entries;
}
