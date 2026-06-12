import { NextRequest, NextResponse } from "next/server";
import { db, FUELS, hashIp, rateLimited, saveConfirm } from "../_lib/reports";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!db()) {
    return NextResponse.json({ error: "storage not configured" }, { status: 503 });
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const ipHash = hashIp(ip);
  if (await rateLimited(ipHash)) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }
  let station: string, fuel: string;
  try {
    const data = await req.json();
    station = String(data.station).slice(0, 64);
    fuel = data.fuel;
    if (!FUELS.has(fuel) || !station) throw new Error("invalid");
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  try {
    await saveConfirm(station, fuel, ipHash);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "storage error" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
