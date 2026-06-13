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

  const { searchParams } = new URL(req.url);
  const page = Math.max(0, parseInt(searchParams.get("page") ?? "0"));
  const limit = 50;

  const { data, error, count } = await client
    .from("reports")
    .select("id, station, fuel, price, photo_url, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * limit, page * limit + limit - 1);

  if (error)
    return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ reports: data, total: count ?? 0, page, limit });
}

export async function DELETE(req: NextRequest) {
  if (!verifySession(req))
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const client = db();
  if (!client)
    return NextResponse.json({ error: "db not configured" }, { status: 503 });

  const idRaw = new URL(req.url).searchParams.get("id");
  const id = idRaw ? parseInt(idRaw, 10) : NaN;
  if (!idRaw || !Number.isInteger(id) || id <= 0)
    return NextResponse.json({ error: "id required" }, { status: 400 });

  const { error } = await client.from("reports").delete().eq("id", id);
  if (error)
    return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
