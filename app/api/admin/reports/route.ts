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
    .select("id, station, fuel, price, photo_url, status, created_at", { count: "exact" })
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

export async function PATCH(req: NextRequest) {
  if (!verifySession(req))
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const client = db();
  if (!client)
    return NextResponse.json({ error: "db not configured" }, { status: 503 });

  const body = await req.json().catch(() => null);
  const id = body?.id ? parseInt(String(body.id), 10) : NaN;
  const action = body?.action;

  if (!Number.isInteger(id) || id <= 0 || !["approve", "reject"].includes(action))
    return NextResponse.json({ error: "invalid" }, { status: 400 });

  if (action === "reject") {
    const { error } = await client.from("reports").delete().eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  } else {
    const { error } = await client.from("reports").update({ status: "approved" }).eq("id", id);
    if (error) {
      // column does not exist → guide the user to run the migration
      if (error.code === "42703" || error.message?.includes("status")) {
        return NextResponse.json({
          error: "migration_required",
          sql: "ALTER TABLE reports ADD COLUMN IF NOT EXISTS status TEXT DEFAULT NULL;",
        }, { status: 422 });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true });
}
