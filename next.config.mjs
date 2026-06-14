import { withSentryConfig } from "@sentry/nextjs";

const isDev = process.env.NODE_ENV === "development";

/** @type {import('next').NextConfig} */
const nextConfig = {
  productionBrowserSourceMaps: false,
  // The repo lives on an external volume (/Volumes/T7) where webpack's
  // persistent filesystem cache fails its atomic `rename(*.pack.gz_ → *.pack.gz)`
  // intermittently. A half-written cache leaves stale .next/server chunks, which
  // surface as dev-only 500s ("Cannot find module './NNN.js'" / "Cannot read
  // properties of undefined (reading 'call')") that only clear on a restart.
  // In-memory caching keeps rebuilds fast without ever touching the flaky disk.
  webpack(config, { dev }) {
    if (dev) config.cache = { type: "memory" };
    return config;
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // the map needs geolocation; nothing else asks for device APIs
          { key: "Permissions-Policy",
            value: "geolocation=(self), camera=(), microphone=(), payment=()" },
          // CSP — MapLibre 4.x needs:
          //   'wasm-unsafe-eval'  : WebAssembly shader compilation
          //   blob: (script-src)  : MapLibre spawns web workers via blob: URLs
          //   worker-src blob:    : same reason
          //   'unsafe-inline' (style-src): MapLibre injects styles at runtime
          //   'unsafe-eval' (dev only)  : webpack HMR uses eval(); prod build does not
          { key: "Content-Security-Policy", value: [
            "default-src 'self'",
            `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} 'wasm-unsafe-eval' blob: https://va.vercel-scripts.com`,
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob: https://fjxztoojzmcxplwqgddu.supabase.co https://tiles.openfreemap.org",
            "font-src 'self' https://tiles.openfreemap.org",
            "connect-src 'self' https://tiles.openfreemap.org https://nominatim.openstreetmap.org https://photon.komoot.io https://router.project-osrm.org https://fjxztoojzmcxplwqgddu.supabase.co https://o4511072030818304.ingest.us.sentry.io https://va.vercel-scripts.com",
            "worker-src 'self' blob:",
            "frame-ancestors 'none'",
          ].join("; ") },
        ],
      },
    ];
  },
  async redirects() {
    // fuel slugs were renamed to include the "gasoline" keyword; the old
    // URLs were briefly live (and in the sitemap), so redirect permanently
    return ["91", "95", "97"].map((n) => ({
      source: `/ron${n}-price/:area`,
      destination: `/gasoline-ron${n}-price/:area`,
      permanent: true,
    }));
  },
};

export default withSentryConfig(nextConfig, {
  silent: true,
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  widenClientFileUpload: true,
  hideSourceMaps: true,
  disableLogger: true,
  automaticVercelMonitors: false,
});
