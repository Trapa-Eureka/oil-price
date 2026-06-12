import { NextRequest, NextResponse } from "next/server";
import { db, FUELS, hashIp, rateLimited } from "../../_lib/reports";
import { removeSub, saveSub } from "../../_lib/push";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!db()) {
    return NextResponse.json({ error: "storage not configured" }, { status: 503 });
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (await rateLimited(hashIp(ip))) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }
  try {
    const d = await req.json();
    const sub = d.subscription;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error();
    const target = parseFloat(d.target);
    if (!FUELS.has(d.fuel) || !(target >= 30 && target <= 250) || !d.station) throw new Error();
    await saveSub({
      endpoint: String(sub.endpoint).slice(0, 500),
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      station: String(d.station).slice(0, 64),
      fuel: d.fuel,
      target,
      name: typeof d.name === "string" ? d.name.slice(0, 80) : undefined,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const d = await req.json();
    await removeSub(String(d.endpoint), String(d.station), String(d.fuel));
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
}
