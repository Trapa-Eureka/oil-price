import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "PH Fuel Watch — diesel & gasoline prices across the Philippines";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OgImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#ffffff",
          gap: 28,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          {/* lucide "fuel" icon */}
          <svg
            width="110"
            height="110"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#2563eb"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="3" x2="15" y1="22" y2="22" />
            <line x1="4" x2="14" y1="9" y2="9" />
            <path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18" />
            <path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5" />
          </svg>
          <div
            style={{
              fontSize: 96,
              fontWeight: 800,
              color: "#111827",
              letterSpacing: -2,
            }}
          >
            PH Fuel Watch
          </div>
        </div>
        <div style={{ fontSize: 34, color: "#6b7280" }}>
          Diesel &amp; gasoline prices across the Philippines
        </div>
        <div
          style={{
            display: "flex",
            gap: 14,
            marginTop: 10,
            fontSize: 26,
            fontWeight: 700,
          }}
        >
          <div
            style={{
              background: "#2563eb",
              color: "#ffffff",
              borderRadius: 14,
              padding: "10px 22px",
            }}
          >
            10,000+ stations
          </div>
          <div
            style={{
              background: "#f3f4f6",
              color: "#111827",
              borderRadius: 14,
              padding: "10px 22px",
            }}
          >
            DOE weekly data
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
