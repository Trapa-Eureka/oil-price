/* Shared dynamic OG image for the SEO pages: price-bearing link previews.
   All content arrives via query params (set in each page's generateMetadata),
   so this edge function needs no data access and caches per-URL on the CDN. */
import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";

export const runtime = "edge";

const clean = (v: string | null, max = 60) =>
  (v || "").replace(/[^\p{L}\p{N} .,'’&()₱-]/gu, "").slice(0, max);

export function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const fuel = clean(q.get("fuel"), 30) || "Fuel";
  const place = clean(q.get("place")) || "Philippines";
  const lo = clean(q.get("lo"), 12);
  const hi = clean(q.get("hi"), 12);
  const week = clean(q.get("week"), 40);

  // numbers only: satori's dynamic glyph fetch can fail for ₱, so the
  // currency is spelled out in the caption instead
  const price = lo && hi && lo !== hi ? `${lo} – ${hi}` : lo || "";
  // satori requires single text children — pre-join all interpolations
  const headline = `${fuel} in ${place}`;
  const caption = `DOE weekly monitoring${week ? ` · ${week}` : ""} · live station map inside`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          background: "#ffffff",
          padding: "0 90px",
          gap: 18,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <svg
            width="44" height="44" viewBox="0 0 24 24" fill="none"
            stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
          >
            <line x1="3" x2="15" y1="22" y2="22" />
            <line x1="4" x2="14" y1="9" y2="9" />
            <path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18" />
            <path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5" />
          </svg>
          <div style={{ fontSize: 30, fontWeight: 700, color: "#2563eb" }}>
            PH Fuel Watch
          </div>
        </div>

        <div style={{ fontSize: 58, fontWeight: 800, color: "#111827", letterSpacing: -1 }}>
          {headline}
        </div>

        {price && (
          <div style={{ display: "flex", alignItems: "baseline", gap: 18 }}>
            <div style={{ fontSize: 96, fontWeight: 800, color: "#2563eb", letterSpacing: -2 }}>
              {price}
            </div>
            <div style={{ fontSize: 34, color: "#6b7280", fontWeight: 500 }}>
              pesos per liter
            </div>
          </div>
        )}

        <div style={{ fontSize: 28, color: "#6b7280" }}>
          {caption}
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
