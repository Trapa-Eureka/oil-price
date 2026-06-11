import { NextResponse } from "next/server";
import { summarize } from "../_lib/reports";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await summarize());
}
