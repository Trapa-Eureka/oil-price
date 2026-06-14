"use client";

import dynamic from "next/dynamic";

// Browser-only: maplibre-gl, gsap, @supabase/supabase-js and the imperative
// map-logic/fuel-log modules all touch window/document at evaluation time.
// Loading them with ssr:false guarantees they are NEVER evaluated on the
// server — which removes the recurring dev-mode SSR/HMR webpack corruption
// ("Cannot read properties of undefined (reading 'call')") and keeps the
// server bundle for "/" tiny. SEO is unaffected: it comes from the page's
// generateMetadata(), not from this interactive UI.
const MapApp = dynamic(() => import("./MapApp"), { ssr: false });

export default function MapAppClient() {
  return <MapApp />;
}
