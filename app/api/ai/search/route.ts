import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "../../_lib/rateLimit";

const client = new Anthropic();

const SYSTEM = `You parse natural language fuel search queries for the Philippines.
Extract intent and return ONLY valid JSON:
{
  "location": "place name to geocode, or null",
  "fuel": "DIESEL|RON 91|RON 95|RON 97|null",
  "brand": "PETRON|SHELL|CALTEX|PHOENIX|TOTAL|FLYING V|UNIOIL|SEAOIL|PTT|JETTI|MY GAS|null",
  "summary": "one short confirmation sentence shown to user"
}

Examples:
"cheapest diesel near NAIA" → {"location":"NAIA","fuel":"DIESEL","brand":null,"summary":"Showing cheapest Diesel near NAIA"}
"Shell in Makati" → {"location":"Makati","fuel":null,"brand":"SHELL","summary":"Showing Shell stations in Makati"}
"Petron RON 95 Cebu" → {"location":"Cebu","fuel":"RON 95","brand":"PETRON","summary":"Showing Petron RON 95 in Cebu"}
"Pasay" → {"location":"Pasay","fuel":null,"brand":null,"summary":"Showing stations in Pasay"}`;

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!checkRateLimit(`search:${ip}`, 30, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }
  try {
    const { query } = await req.json();
    if (!query || query.length < 2) {
      return NextResponse.json({ error: "query too short" }, { status: 400 });
    }

    const msg = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 128,
      system: SYSTEM,
      messages: [{ role: "user", content: String(query).slice(0, 200) }],
    });

    const raw = msg.content[0].type === "text" ? msg.content[0].text.trim() : "";
    const m = raw.match(/\{.*\}/s);
    if (!m) return NextResponse.json({ error: "parse failed" }, { status: 500 });

    const result = JSON.parse(m[0]);
    return NextResponse.json(result);
  } catch (e) {
    console.error("search AI error:", e);
    return NextResponse.json({ error: "ai unavailable" }, { status: 500 });
  }
}
