import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  FUELS, REGIONS,
  fmtP, fuelByRankSlug, getRankingByRegion,
  loadAreas, rankSlug,
} from "@/lib/seo";

export const dynamicParams = false;

type Params = Promise<{ fuel: string; region: string }>;

export async function generateStaticParams() {
  const { areas } = await loadAreas();
  const params: { fuel: string; region: string }[] = [];
  for (const f of FUELS) {
    for (const r of REGIONS) {
      const hasData = areas.some(
        (a) => (r.keys as readonly string[]).includes(a.region) && a.products[f.key]?.overall,
      );
      if (hasData) params.push({ fuel: rankSlug(f), region: r.slug });
    }
  }
  return params;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { fuel, region } = await params;
  const f = fuelByRankSlug(fuel);
  const r = REGIONS.find((x) => x.slug === region);
  if (!f || !r) return {};
  const result = await getRankingByRegion(f.key, region);
  if (!result) return {};
  const { cheapest } = result;
  const top = cheapest[0];
  const { areas } = await loadAreas();
  const week = areas[0]?.week || "";
  const title = `Cheapest ${f.label} in ${r.label} This Week — Top Cities`;
  const description =
    `Where is ${f.label.toLowerCase()} cheapest in ${r.label} this week? ` +
    (top ? `${top.area.city} leads at ${fmtP(top.lo)}/L. ` : "") +
    `Compare ${result.total} cities from DOE weekly monitoring.`;
  const og = "/api/og?" + new URLSearchParams({
    fuel: f.label,
    place: r.label,
    lo: top ? top.lo.toFixed(2) : "",
    week,
  }).toString();
  const images = [{ url: og, width: 1200, height: 630, alt: title }];
  return {
    title,
    description,
    alternates: { canonical: `/cheapest/${rankSlug(f)}/${region}` },
    openGraph: { title, description, type: "article", images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function RegionRankingPage({ params }: { params: Params }) {
  const { fuel, region } = await params;
  const f = fuelByRankSlug(fuel);
  const r = REGIONS.find((x) => x.slug === region);
  if (!f || !r) notFound();

  const result = await getRankingByRegion(f.key, region);
  if (!result || !result.cheapest.length) notFound();

  const { cheapest, priciest, total } = result;
  const week = cheapest[0].area.week;

  return (
    <main className="seo">
      <p className="seo-brand"><Link href="/">PH Fuel Watch</Link></p>
      <h1>Cheapest {f.label} in {r.label} This Week</h1>
      <p className="seo-week">DOE weekly monitoring · {week} · {total} areas in {r.label}</p>

      <table className="seo-table">
        <thead><tr><th>#</th><th>City / Municipality</th><th>From (₱/L)</th></tr></thead>
        <tbody>
          {cheapest.map(({ area, lo }, i) => (
            <tr key={area.slug}>
              <td>{i + 1}</td>
              <td><Link href={`/${f.slug}/${area.slug}`}>{area.city}, {area.province}</Link></td>
              <td>{fmtP(lo)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <a className="seo-cta" href={`/?fuel=${encodeURIComponent(f.key)}`}>
        Find cheap {f.short} stations near you →
      </a>

      <section>
        <h2>Most expensive in {r.label} this week</h2>
        <ul className="seo-links">
          {priciest.map(({ area, lo }) => (
            <li key={area.slug}>
              <Link href={`/${f.slug}/${area.slug}`}>{area.city}, {area.province}</Link> — from {fmtP(lo)}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Other regions</h2>
        <ul className="seo-links">
          {REGIONS.filter((x) => x.slug !== region).map((x) => (
            <li key={x.slug}>
              <Link href={`/cheapest/${rankSlug(f)}/${x.slug}`}>
                Cheapest {f.label} in {x.label}
              </Link>
            </li>
          ))}
          <li>
            <Link href={`/cheapest/${rankSlug(f)}`}>Cheapest {f.label} nationwide</Link>
          </li>
        </ul>
      </section>

      <section>
        <h2>Other fuels in {r.label}</h2>
        <ul className="seo-links">
          {FUELS.filter((x) => x.key !== f.key).map((x) => (
            <li key={x.slug}>
              <Link href={`/cheapest/${rankSlug(x)}/${region}`}>Cheapest {x.label} in {r.label}</Link>
            </li>
          ))}
        </ul>
      </section>

      <footer className="seo-foot">
        Rankings use each area&apos;s lowest price from the DOE weekly monitoring
        ({week}). Pump prices vary by station — check the live map before driving.
      </footer>
    </main>
  );
}
