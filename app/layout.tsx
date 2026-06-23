import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
// Speed Insights requires the Vercel Pro plan — re-add @vercel/speed-insights
// (<SpeedInsights /> here) if the project upgrades

const TITLE = "PH Fuel Watch — Diesel & Gasoline Prices Across the Philippines";
const DESCRIPTION =
  "Nationwide fuel price map for the Philippines: diesel and gasoline prices at 10,000+ stations in Metro Manila, Luzon, Visayas, and Mindanao — from DOE weekly monitoring and driver reports. Prices are indicative and may differ at the pump.";

// absolute URLs for og:image etc. — Vercel provides the production hostname;
// fall back to localhost in dev
const SITE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Fuel Watch" },
  icons: { apple: "/icons/icon-192.png" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/",
    siteName: "PH Fuel Watch",
    type: "website",
    locale: "en_PH",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      {/* suppressHydrationWarning: browser extensions (ColorZilla etc.) inject
          attributes like cz-shortcut-listen into <body> before React hydrates,
          which would otherwise log a hydration-mismatch error */}
      <body suppressHydrationWarning>
        {children}
        <Analytics debug={false} />
      </body>
    </html>
  );
}
