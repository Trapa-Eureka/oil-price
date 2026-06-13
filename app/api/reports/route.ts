import { NextResponse } from "next/server";
import { summarize } from "../_lib/reports";

export const dynamic = "force-dynamic";

export async function GET() {
  const data = await summarize();
  return NextResponse.json(data, {
    headers: {
      "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}
