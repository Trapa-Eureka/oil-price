import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
// Speed Insights requires the Vercel Pro plan — re-add @vercel/speed-insights
// (<SpeedInsights /> here) if the project upgrades

export const metadata: Metadata = {
  title: "PH Fuel Watch — Diesel & Gasoline Prices Across the Philippines",
  description:
    "Nationwide fuel price map for the Philippines: diesel and gasoline prices at 10,000+ stations in Metro Manila, Luzon, Visayas, and Mindanao — from DOE weekly monitoring and driver reports.",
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
        <Analytics />
      </body>
    </html>
  );
}
