import { NextRequest } from "next/server";
import { createHash } from "crypto";

export const COOKIE = "admin_session";
export const MAX_AGE = 60 * 60 * 8;

export function tokenFor(password: string) {
  return createHash("sha256")
    .update(password + process.env.ADMIN_PASSWORD)
    .digest("hex");
}

export function verifySession(req: NextRequest): boolean {
  const token = req.cookies.get(COOKIE)?.value;
  const expected = process.env.ADMIN_PASSWORD;
  if (!token || !expected) return false;
  return token === tokenFor(expected);
}
