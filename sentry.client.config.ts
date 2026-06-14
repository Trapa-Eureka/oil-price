import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV,
  tracesSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
  replaysSessionSampleRate: 0.0,
  // ignore noise that's not actionable: MapLibre tile/font 404s, geolocation
  // denials, and browser-level permission policy warnings from Sentry Replay itself
  ignoreErrors: [
    /kCLErrorLocationUnknown/,
    /GeolocationPositionError/,
    /User denied Geolocation/,
  ],
  denyUrls: [
    /tiles\.openfreemap\.org/,
  ],
  integrations: [
    Sentry.replayIntegration({
      maskAllText: false,
      blockAllMedia: false,
    }),
  ],
});
