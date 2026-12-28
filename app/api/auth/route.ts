import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE,
  SESSION_COOKIE_OPTIONS,
  createSessionToken,
  isAdminRequest,
  unauthorized,
  verifyAdminCredentials,
} from "@/lib/adminAuth";

/** POST /api/auth — admin login {email, password}. Sets the session cookie. */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as { email?: string; password?: string };
  const email = String(body.email ?? "");
  const password = String(body.password ?? "");

  if (!verifyAdminCredentials(email, password))
    return Response.json({ error: "Invalid email or password" }, { status: 401 });

  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, createSessionToken(), SESSION_COOKIE_OPTIONS);
  return res;
}

/** DELETE /api/auth — admin logout. Clears the session cookie. */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, "", { ...SESSION_COOKIE_OPTIONS, maxAge: 0 });
  return res;
}

/** GET /api/auth — session check. */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  return Response.json({ ok: true, email: process.env.ADMIN_EMAIL ?? "admin" });
}
