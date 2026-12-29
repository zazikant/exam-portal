import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";

/**
 * POST /api/exam/login — public candidate login by email.
 * Body: { email }
 * Returns the candidate's record, or 404 with a "register first" message.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as { email?: string };
  const email = String(body.email ?? "").trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return Response.json({ error: "Please enter a valid email" }, { status: 400 });

  const { data: candidate, error } = await supabase
    .from("candidates")
    .select("id, name, email, phone")
    .eq("email", email)
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!candidate)
    return Response.json(
      { error: "No account found for this email. Please register first." },
      { status: 404 }
    );

  // Auto-assign default quizzes on login (unless previously unassigned).
  try {
    await supabase.rpc("sync_default_assignments", { p_email: email });
  } catch {
    // Non-fatal — login still succeeds if the sync RPC isn't deployed.
  }

  return Response.json({ candidate });
}
