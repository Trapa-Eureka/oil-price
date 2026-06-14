import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FUELS, REGIONS, fmtP, fuelByRankSlug, getRanking, loadAreas, rankSlug } from "@/lib/seo";

export const dynamicParams = false;

type Params = Promise<{ fuel: string }>;

export async function generateStaticParams() {
  return FUELS.map((f) => ({ fuel: rankSlug(f) }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { fuel } = await params;
  const f = fuelByRankSlug(fuel);
  if (!f) return {};
  const { cheapest } = await getRanking(f.key);
  const { areas } = await loadAreas();
  const week = areas[0]?.week || "";
  const top = cheapest[0];
  const title = `Cheapest ${f.label} in the Philippines This Week — Top 10 Cities (${week})`;
  const description =
    `Where is ${f.label.toLowerCase()} cheapest this week? ` +
    (top ? `${top.area.city}, ${top.area.province} leads at ${fmtP(top.lo)}/L. ` : "") +
    `Top 10 cheapest cities ranked from DOE weekly monitoring, with live station maps.`;
  const og = "/api/og?" + new URLSearchParams({
    fuel: f.label,
    place: "Cheapest in the Philippines",
    lo: top ? top.lo.toFixed(2) : "",
    week,
  }).toString();
  const images = [{ url: og, width: 1200, height: 630, alt: title }];
  return {
    title,
    description,
    alternates: { canonical: `/cheapest/${rankSlug(f)}` },
    openGraph: { title, description, type: "article", images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function CheapestPage({ params }: { params: Params }) {
  const { fuel } = await params;
  const f = fuelByRankSlug(fuel);
  if (!f) notFound();
  const { cheapest, priciest, total } = await getRanking(f.key);
  if (!cheapest.length) notFound();
  const week = cheapest[0].area.week;

  return (
    <main className="seo">
      <p className="seo-brand"><Link href="/">PH Fuel Watch</Link></p>
      <h1>Cheapest {f.label} in the Philippines This Week</h1>
      <p className="seo-week">DOE weekly monitoring · {week} · {total} areas compared</p>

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
        <h2>Most expensive this week</h2>
        <ul className="seo-links">
          {priciest.map(({ area, lo }) => (
            <li key={area.slug}>
              <Link href={`/${f.slug}/${area.slug}`}>{area.city}, {area.province}</Link> — from {fmtP(lo)}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>By region</h2>
        <ul className="seo-links">
          {REGIONS.map((r) => (
            <li key={r.slug}>
              <Link href={`/cheapest/${rankSlug(f)}/${r.slug}`}>
                Cheapest {f.label} in {r.label}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Other fuels</h2>
        <ul className="seo-links">
          {FUELS.filter((x) => x.key !== f.key).map((x) => (
            <li key={x.slug}>
              <Link href={`/cheapest/${rankSlug(x)}`}>Cheapest {x.label} this week</Link>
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
