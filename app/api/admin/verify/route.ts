import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "../_auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!verifySession(req))
    return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: true });
}
