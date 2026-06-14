import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "../_auth";
import { db } from "../../_lib/reports";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!verifySession(req))
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const client = db();
  if (!client)
    return NextResponse.json({ error: "db not configured" }, { status: 503 });

  // Try with created_at filter first; fall back to unfiltered if column missing
  let rows: any[] = [];
  const since30 = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const since14 = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
  const since7  = new Date(Date.now() - 7  * 24 * 3600 * 1000).toISOString();
  let hasTimestamp = false;

  const withDate = await client
    .from("visits")
    .select("browser, os, device, city, ip_hash, created_at")
    .gt("created_at", since30)
    .limit(50000);

  if (!withDate.error) {
    rows = withDate.data || [];
    hasTimestamp = true;
  } else if (withDate.error.code === "42P01") {
    return NextResponse.json({ error: "visits table not found" }, { status: 503 });
  } else {
    // created_at column missing — fetch without date filter
    const noDate = await client
      .from("visits")
      .select("browser, os, device, city, ip_hash")
      .limit(50000);
    if (noDate.error)
      return NextResponse.json({ error: noDate.error.message }, { status: 500 });
    rows = noDate.data || [];
  }

  const byDevice: Record<string, number> = {};
  const byBrowser: Record<string, number> = {};
  const byCity: Record<string, number> = {};

  for (const r of rows) {
    const dev = r.device || "unknown";
    byDevice[dev] = (byDevice[dev] || 0) + 1;
    const br = r.browser || "unknown";
    byBrowser[br] = (byBrowser[br] || 0) + 1;
    if (r.city) byCity[r.city] = (byCity[r.city] || 0) + 1;
  }

  const topCities = Object.entries(byCity)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 10)
    .map(([city, count]) => ({ city, count }));

  // daily trend — only available when created_at exists
  let daily: { date: string; count: number }[] = [];
  if (hasTimestamp) {
    const bucket: Record<string, number> = {};
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 3600 * 1000);
      bucket[d.toISOString().slice(0, 10)] = 0;
    }
    for (const r of rows) {
      if (r.created_at >= since14) {
        const day = (r.created_at as string).slice(0, 10);
        if (day in bucket) bucket[day]++;
      }
    }
    daily = Object.entries(bucket).map(([date, count]) => ({ date, count }));
  }

  const week7Rows = hasTimestamp ? rows.filter((r) => r.created_at >= since7) : [];

  return NextResponse.json({
    totalViews: rows.length,
    uniqueVisitors: new Set(rows.map((r) => r.ip_hash)).size,
    week7Views: week7Rows.length,
    week7Unique: new Set(week7Rows.map((r) => r.ip_hash)).size,
    hasTimestamp,
    byDevice,
    byBrowser,
    topCities,
    daily,
  });
}
