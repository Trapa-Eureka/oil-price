import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FUELS, fuelBySlug, loadAreas, fmtP } from "@/lib/seo";

export const dynamicParams = false;

type Params = Promise<{ fuel: string; area: string }>;

export async function generateStaticParams() {
  const { areas } = await loadAreas();
  const params: { fuel: string; area: string }[] = [];
  for (const f of FUELS) {
    for (const a of areas) {
      if (a.products[f.key]?.overall) {
        params.push({ fuel: f.slug, area: a.slug });
      }
    }
  }
  return params;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { fuel, area } = await params;
  const f = fuelBySlug(fuel);
  const { bySlug } = await loadAreas();
  const a = bySlug.get(area);
  if (!f || !a) return {};
  const e = a.products[f.key];
  const [lo, hi] = e.overall!;
  const title = `${f.label} Price in ${a.city}, ${a.province} (${a.week})`;
  const description =
    `${f.label} in ${a.city}, ${a.province} costs ${fmtP(lo)}–${fmtP(hi)} per liter this week` +
    `${e.common ? ` (common price ${fmtP(e.common)})` : ""}, based on DOE monitoring. ` +
    `Compare ${a.stationCount} stations on the live map.`;
  // price-bearing share image (rendered by /api/og from these params)
  const og = "/api/og?" + new URLSearchParams({
    fuel: f.label,
    place: `${a.city}, ${a.province}`,
    lo: lo.toFixed(2),
    hi: hi.toFixed(2),
    week: a.week,
  }).toString();
  const images = [{ url: og, width: 1200, height: 630, alt: title }];
  return {
    title,
    description,
    alternates: { canonical: `/${f.slug}/${a.slug}` },
    openGraph: { title, description, type: "article", images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function AreaFuelPage({ params }: { params: Params }) {
  const { fuel, area } = await params;
  const f = fuelBySlug(fuel);
  const { areas, bySlug } = await loadAreas();
  const a = bySlug.get(area);
  if (!f || !a || !a.products[f.key]?.overall) notFound();

  const e = a.products[f.key];
  const [lo, hi] = e.overall!;
  const brands = Object.entries(e.brands).sort((x, y) => x[1][0] - y[1][0]);
  const mapHref = `/?area=${encodeURIComponent(a.key)}&fuel=${encodeURIComponent(f.key)}`;
  const otherFuels = FUELS.filter((x) => x.key !== f.key && a.products[x.key]?.overall);
  const neighbors = areas
    .filter((x) => x.province === a.province && x.key !== a.key && x.products[f.key]?.overall)
    .slice(0, 10);

  return (
    <main className="seo">
      <p className="seo-brand"><Link href="/">PH Fuel Watch</Link></p>
      <h1>{f.label} Price in {a.city}, {a.province}</h1>
      <p className="seo-week">DOE weekly monitoring · {a.week} · {a.region}</p>

      <div className="seo-price">
        <div className="seo-range">{fmtP(lo)} – {fmtP(hi)}<span> per liter</span></div>
        {e.common != null && <div className="seo-common">Common price: {fmtP(e.common)}</div>}
      </div>

      <a className="seo-cta" href={mapHref}>
        View {a.stationCount > 0 ? `${a.stationCount} stations` : "stations"} on the live map →
      </a>

      {brands.length > 0 && (
        <section>
          <h2>{f.short} price by brand in {a.city}</h2>
          <table className="seo-table">
            <thead><tr><th>Brand</th><th>Price range (₱/L)</th></tr></thead>
            <tbody>
              {brands.map(([brand, [blo, bhi]]) => (
                <tr key={brand}>
                  <td>{brand === "INDEPENDENT" ? "Independent stations" : brand}</td>
                  <td>{blo === bhi ? fmtP(blo) : `${fmtP(blo)} – ${fmtP(bhi)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {otherFuels.length > 0 && (
        <section>
          <h2>Other fuels in {a.city}</h2>
          <ul className="seo-links">
            {otherFuels.map((x) => (
              <li key={x.slug}>
                <Link href={`/${x.slug}/${a.slug}`}>{x.label} price in {a.city}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {neighbors.length > 0 && (
        <section>
          <h2>{f.short} prices near {a.city}</h2>
          <ul className="seo-links">
            {neighbors.map((x) => (
              <li key={x.slug}>
                <Link href={`/${f.slug}/${x.slug}`}>{f.short} price in {x.city}, {x.province}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="seo-foot">
        Prices come from the Philippine Department of Energy&apos;s weekly price
        monitoring ({a.week}) and may differ at the pump. Spot a different
        price? <a href={mapHref}>Report it on the map</a>.
      </footer>
    </main>
  );
}
