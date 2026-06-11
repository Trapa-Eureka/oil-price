import { NextRequest, NextResponse } from "next/server";
import { FUELS, plausible, rateLimited, saveReport } from "../_lib/reports";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0] ?? "local";
  if (rateLimited(ip)) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }
  let station: string, fuel: string, price: number;
  try {
    const data = await req.json();
    station = String(data.station).slice(0, 64);
    fuel = data.fuel;
    price = Math.round(parseFloat(data.price) * 100) / 100;
    if (!FUELS.has(fuel) || !(price >= 30 && price <= 250) || !station) {
      throw new Error("invalid");
    }
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  if (!(await plausible(station, fuel, price))) {
    return NextResponse.json(
      { error: "price far outside the DOE range for this area" },
      { status: 422 },
    );
  }
  await saveReport({ station, fuel, price, ts: Date.now() / 1000 });
  return NextResponse.json({ ok: true });
}
