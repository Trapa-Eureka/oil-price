import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FUELS, areaAllFuelsHistory, fmtP, loadAreas, rankSlug } from "@/lib/seo";

export const dynamicParams = false;

type Params = Promise<{ area: string }>;

export async function generateStaticParams() {
  const { areas } = await loadAreas();
  return areas.map((a) => ({ area: a.slug }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { area } = await params;
  const { bySlug } = await loadAreas();
  const a = bySlug.get(area);
  if (!a) return {};
  const title = `Fuel Price History in ${a.city}, ${a.province} — Weekly Trend`;
  const description =
    `Weekly fuel price trends (Diesel, Gasoline RON91/95/97, Kerosene) in ` +
    `${a.city}, ${a.province} from DOE monitoring. Track how prices changed over time.`;
  return {
    title,
    description,
    alternates: { canonical: `/history/${area}` },
    openGraph: { title, description, type: "article" },
  };
}

function TrendChart({
  points,
  color = "#2563eb",
}: {
  points: { week: string; lo: number; hi: number }[];
  color?: string;
}) {
  const W = 640, H = 160, PX = 44, PY = 20;
  const los = points.map((p) => p.lo);
  const his = points.map((p) => p.hi);
  const min = Math.min(...los), max = Math.max(...his);
  const span = Math.max(max - min, 0.5);
  const x = (i: number) => PX + (i * (W - 2 * PX)) / Math.max(points.length - 1, 1);
  const y = (v: number) => H - PY - ((v - min) / span) * (H - 2 * PY);

  const loPath = points.map((p, i) => `${x(i).toFixed(1)},${y(p.lo).toFixed(1)}`).join(" ");
  const hiPath = points.map((p, i) => `${x(i).toFixed(1)},${y(p.hi).toFixed(1)}`).join(" ");

  const last = points[points.length - 1];
  const first = points[0];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img"
         aria-label={`Price trend: ${los.join(", ")}`}
         style={{ width: "100%", height: "auto", overflow: "visible" }}>
      {/* hi band (lighter) */}
      <polyline points={hiPath} fill="none" stroke={color} strokeWidth="1.5"
                strokeOpacity="0.35" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="4 3" />
      {/* lo line (solid) */}
      <polyline points={loPath} fill="none" stroke={color} strokeWidth="2.5"
                strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p, i) => (
        <circle key={i} cx={x(i)} cy={y(p.lo)} r="3.5" fill={color} />
      ))}
      {/* x-axis labels */}
      <text x={PX} y={H - 2} fontSize="10" fill="#6b7280">{first.week.replace(/\d{4}/, "").trim()}</text>
      <text x={W - PX} y={H - 2} fontSize="10" fill="#6b7280" textAnchor="end">{last.week.replace(/\d{4}/, "").trim()}</text>
      {/* latest price label */}
      <text x={x(points.length - 1) - 8} y={y(last.lo) - 8}
            fontSize="13" fontWeight="700" fill="#111827" textAnchor="end">
        {fmtP(last.lo)}
      </text>
    </svg>
  );
}

const FUEL_COLORS: Record<string, string> = {
  "DIESEL":      "#1d4ed8",
  "DIESEL PLUS": "#7c3aed",
  "RON 91":      "#b45309",
  "RON 95":      "#d97706",
  "RON 97":      "#dc2626",
  "KEROSENE":    "#0369a1",
};

export default async function HistoryPage({ params }: { params: Params }) {
  const { area } = await params;
  const { bySlug } = await loadAreas();
  const a = bySlug.get(area);
  if (!a) notFound();

  const history = await areaAllFuelsHistory(a.key);
  const mapHref = `/?area=${encodeURIComponent(a.key)}`;

  return (
    <main className="seo">
      <p className="seo-brand"><Link href="/">PH Fuel Watch</Link></p>
      <h1>Fuel Price History — {a.city}, {a.province}</h1>
      <p className="seo-week">DOE weekly monitoring · {a.region} · {a.week}</p>

      <a className="seo-cta" href={mapHref}>View live station map for {a.city} →</a>

      {history ? (
        FUELS.map((f) => {
          const pts = history[f.key];
          if (!pts) return null;
          const latest = pts[pts.length - 1];
          const first = pts[0];
          const delta = latest.lo - first.lo;
          return (
            <section key={f.key}>
              <h2>
                <Link href={`/${f.slug}/${area}`}>{f.label}</Link>
                {" "}
                <span style={{ fontSize: 16, fontWeight: 400, color: "#6b7280" }}>
                  {fmtP(latest.lo)}–{fmtP(latest.hi)}/L this week
                </span>
                {pts.length >= 2 && (
                  <span style={{ fontSize: 13, fontWeight: 500, marginLeft: 8,
                    color: delta < -0.05 ? "#16a34a" : delta > 0.05 ? "#dc2626" : "#6b7280" }}>
                    {delta >= 0 ? "▲" : "▼"}₱{Math.abs(delta).toFixed(2)} since {first.week.replace(/\d{4}/, "").trim()}
                  </span>
                )}
              </h2>
              {pts.length >= 2 ? (
                <TrendChart points={pts} color={FUEL_COLORS[f.key] ?? "#2563eb"} />
              ) : (
                <p className="seo-week">
                  {fmtP(pts[0].lo)}–{fmtP(pts[0].hi)}/L ({pts[0].week}) ·
                  Trend appears once two or more weeks of data are collected.
                </p>
              )}
            </section>
          );
        })
      ) : (
        <p className="seo-week">
          Price history for {a.city} is not yet available.
          Weekly data accumulates automatically — check back next week.
        </p>
      )}

      <section>
        <h2>Current prices by fuel</h2>
        <table className="seo-table">
          <thead><tr><th>Fuel</th><th>Price range (₱/L)</th></tr></thead>
          <tbody>
            {FUELS.map((f) => {
              const e = a.products[f.key];
              if (!e?.overall) return null;
              return (
                <tr key={f.key}>
                  <td><Link href={`/${f.slug}/${area}`}>{f.label}</Link></td>
                  <td>{fmtP(e.overall[0])}–{fmtP(e.overall[1])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Nearby areas</h2>
        <ul className="seo-links">
          {(await loadAreas()).areas
            .filter((x) => x.province === a.province && x.key !== a.key)
            .slice(0, 8)
            .map((x) => (
              <li key={x.slug}>
                <Link href={`/history/${x.slug}`}>Price history in {x.city}</Link>
              </li>
            ))}
        </ul>
      </section>

      <footer className="seo-foot">
        Prices from DOE weekly monitoring. Last update: {a.week}.
        {" "}<a href={mapHref}>Report a different price on the map</a>.
      </footer>
    </main>
  );
}
