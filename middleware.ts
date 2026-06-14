/* Visitor stats -> Supabase `visits` table.

   Runs on page navigations only (matcher excludes assets/API). The insert is
   fire-and-forget via waitUntil, so it never delays a response. IPs are
   stored as a salted-ish SHA-256 hash (abuse forensics) — raw IPs are
   personal data under the PH Data Privacy Act, and region columns already
   cover the analytics need. */
import { NextRequest, NextResponse } from "next/server";
import type { NextFetchEvent } from "next/server";

function parseUa(ua: string) {
  const browser =
    /Edg\//.test(ua) ? "Edge"
    : /OPR\//.test(ua) ? "Opera"
    : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : "Other";
  const os =
    /Android/.test(ua) ? "Android"
    : /iPhone|iPad|iPod/.test(ua) ? "iOS"
    : /Windows/.test(ua) ? "Windows"
    : /Mac OS X/.test(ua) ? "macOS"
    : /Linux/.test(ua) ? "Linux"
    : "Other";
  const device = /Mobi|Android|iPhone/.test(ua) ? "mobile" : "desktop";
  return { browser, os, device };
}

async function sha24(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0"))
    .join("").slice(0, 24);
}

export function middleware(req: NextRequest, event: NextFetchEvent) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (url && key) {
    const ua = req.headers.get("user-agent") || "";
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const h = req.headers;
    event.waitUntil(
      (async () => {
        const row = {
          path: req.nextUrl.pathname.slice(0, 200),
          referrer: (h.get("referer") || "").slice(0, 300),
          country: h.get("x-vercel-ip-country") || null,
          region: h.get("x-vercel-ip-country-region") || null,
          city: h.get("x-vercel-ip-city")
            ? decodeURIComponent(h.get("x-vercel-ip-city")!) : null,
          ua: ua.slice(0, 300),
          ...parseUa(ua),
          ip_hash: await sha24(ip),
          created_at: new Date().toISOString(),
        };
        await fetch(`${url}/rest/v1/visits`, {
          method: "POST",
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify(row),
        }).catch(() => {});
      })(),
    );
  }
  return NextResponse.next();
}

export const config = {
  // page navigations only: skip api, next internals, and any file with an
  // extension (data json, icons, sw.js, images...)
  matcher: ["/((?!api|_next|.*\\..*).*)"],
};
