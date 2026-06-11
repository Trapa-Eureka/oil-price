import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

export const metadata: Metadata = {
  title: "PH Fuel Watch — Metro Manila pump prices",
  description:
    "Live map of diesel and gasoline prices across the Philippines, from DOE weekly monitoring and crowdsourced reports.",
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
        <SpeedInsights />
      </body>
    </html>
  );
}
