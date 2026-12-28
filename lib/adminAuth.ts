import { NextRequest } from "next/server";
import crypto from "node:crypto";

/**
 * Basic admin authentication.
 *
 * Credentials come from ADMIN_EMAIL / ADMIN_PASSWORD env vars, with the
 * built-in defaults below. Override them in Vercel / .env.local to change.
 *
 * Sessions are stateless: an HttpOnly cookie holds "<expiry>.<hmac>" signed
 * with a server-side secret, so they survive serverless restarts.
 */
export const ADMIN_COOKIE = "exam_admin_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SESSION_MAX_AGE = 7 * 24 * 60 * 60;

export const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "shashikant.zarekar@gemengserv.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "Shashi@123";
const SECRET =
  process.env.ADMIN_SESSION_SECRET ?? `${ADMIN_PASSWORD}::exam-portal-hmac-v1`;

export function verifyAdminCredentials(email: string, password: string): boolean {
  return (
    email.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase() && password === ADMIN_PASSWORD
  );
}

function hmac(value: string): string {
  return crypto.createHmac("sha256", SECRET).update(value).digest("hex");
}

export function createSessionToken(): string {
  const exp = String(Date.now() + SESSION_TTL_MS);
  return `${exp}.${hmac(exp)}`;
}

export function verifySessionToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot === -1) return false;
  const exp = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  const expected = hmac(exp);
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_MAX_AGE,
  secure: process.env.NODE_ENV === "production",
};

/** True when the request carries a valid admin session cookie. */
export function isAdminRequest(req: NextRequest): boolean {
  return verifySessionToken(req.cookies.get(ADMIN_COOKIE)?.value);
}

/** Standard 401 response for guarded admin APIs. */
export function unauthorized(): Response {
  return Response.json({ error: "Unauthorized — admin login required" }, { status: 401 });
}
