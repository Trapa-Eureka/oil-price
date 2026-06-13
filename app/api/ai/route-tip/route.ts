import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "../../_lib/rateLimit";

const client = new Anthropic();

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!checkRateLimit(`tip:${ip}`, 30, 60 * 60 * 1000)) {
    return NextResponse.json({ tip: null, error: "rate limited" }, { status: 429 });
  }
  try {
    const { fuel, totalKm, stations } = await req.json();
    if (!stations?.length) return NextResponse.json({ tip: null });

    const stationList = (stations as any[])
      .map((s: any) => `  ${s.km.toFixed(1)}km — ${s.name} (${s.brand}) ₱${s.price.toFixed(2)}`)
      .join("\n");

    const msg = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 80,
      messages: [{
        role: "user",
        content:
          `Route: ${totalKm.toFixed(1)}km total. Fuel: ${fuel}.\n` +
          `Stations along route (km from start · name · price):\n${stationList}\n\n` +
          `Give ONE short advice sentence (max 15 words) on the best station to fill up at. ` +
          `Consider price AND position on route. Also return the station name. ` +
          `JSON only: {"tip":"...", "station":"exact station name"}`,
      }],
    });

    const raw = msg.content[0].type === "text" ? msg.content[0].text.trim() : "";
    const m = raw.match(/\{.*\}/s);
    if (!m) return NextResponse.json({ tip: null });
    return NextResponse.json(JSON.parse(m[0]));
  } catch (e) {
    console.error("route-tip error:", e);
    return NextResponse.json({ tip: null });
  }
}
