import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "../../_lib/rateLimit";

const client = new Anthropic();

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!checkRateLimit(`ocr:${ip}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ price: null, error: "rate limited" }, { status: 429 });
  }
  try {
    const { image } = await req.json();
    if (!image) return NextResponse.json({ price: null }, { status: 400 });
    // ~600 KB binary ≈ 800 KB base64; client compresses before sending
    if (typeof image !== "string" || image.length > 900_000) {
      return NextResponse.json({ price: null, error: "image too large" }, { status: 413 });
    }

    // Strip data URL prefix (data:image/jpeg;base64,...)
    const base64 = image.replace(/^data:image\/[^;]+;base64,/, "");

    const msg = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 32,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/jpeg", data: base64 },
            },
            {
              type: "text",
              text: "This is a photo of a fuel station price board in the Philippines. Return ONLY the numeric price per liter (e.g. 75.85). If multiple prices are visible, return the most prominent one. If no clear price, return null.",
            },
          ],
        },
      ],
    });

    const raw = msg.content[0].type === "text" ? msg.content[0].text.trim() : "";
    const price = parseFloat(raw.replace(/[^0-9.]/g, ""));
    const valid = !isNaN(price) && price >= 30 && price <= 300;

    return NextResponse.json({ price: valid ? price : null });
  } catch (e) {
    console.error("OCR error:", e);
    return NextResponse.json({ price: null }, { status: 500 });
  }
}
