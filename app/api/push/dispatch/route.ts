import { NextRequest, NextResponse } from "next/server";
import { summarize } from "../../_lib/reports";
import { dispatch } from "../../_lib/push";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* called by the weekly data-refresh cron right after new prices deploy */
export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET ||
      req.headers.get("x-cron-key") !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const result = await dispatch(await summarize());
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "dispatch failed" }, { status: 500 });
  }
}
