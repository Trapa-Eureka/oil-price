import type { MetadataRoute } from "next";
import { FUELS, loadAreas } from "@/lib/seo";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { areas } = await loadAreas();
  const base = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "http://localhost:3000";
  const entries: MetadataRoute.Sitemap = [
    { url: base, changeFrequency: "weekly", priority: 1 },
  ];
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
  return entries;
}
