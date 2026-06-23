import { NextRequest, NextResponse } from "next/server";
import { db, FUELS, hashIp, plausible, plausibleAI, rateLimited, saveReport, uploadPhoto } from "../_lib/reports";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!db()) {
    return NextResponse.json(
      { error: "reports storage not configured" }, { status: 503 });
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const ipHash = hashIp(ip);
  if (await rateLimited(ipHash)) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }
  let station: string, fuel: string, price: number, photo: string | undefined;
  try {
    const data = await req.json();
    station = String(data.station).slice(0, 64);
    fuel = data.fuel;
    price = Math.round(parseFloat(data.price) * 100) / 100;
    photo = typeof data.photo === "string" ? data.photo : undefined;
    if (!FUELS.has(fuel) || !(price >= 30 && price <= 250) || !station) {
      throw new Error("invalid");
    }
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  if (!(await plausible(station, fuel, price))) {
    return NextResponse.json(
      { error: "price is well outside the usual range for this area — please double-check and re-submit" },
      { status: 422 },
    );
  }
  const aiCheck = await plausibleAI(station, fuel, price);
  if (!aiCheck.ok) {
    // never surface the model's free-text reason verbatim — a fixed, neutral
    // message keeps generated prose off a user-facing, politically sensitive topic
    return NextResponse.json(
      { error: "price looks unusual for this station — please verify" },
      { status: 422 },
    );
  }
  try {
    let photo_url: string | undefined;
    if (photo) {
      photo_url = (await uploadPhoto(photo, station)) || undefined;
    }
    await saveReport({ station, fuel, price, photo_url }, ipHash);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "storage error" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
