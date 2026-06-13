import { withSentryConfig } from "@sentry/nextjs";

/** @type {import('next').NextConfig} */
const nextConfig = {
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
