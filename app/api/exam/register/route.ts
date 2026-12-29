import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";

/**
 * POST /api/exam/register — public candidate self-registration.
 * Body: { name, email, phone? }
 *
 * Upsert by email: re-registering with the same email updates the record —
 * the latest submitted values win (a blank phone keeps the existing one).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as { name?: string; email?: string; phone?: string };
  const name = String(body.name ?? "").trim();
  const email = String(body.email ?? "").trim().toLowerCase();
  const phone = String(body.phone ?? "").trim();

  if (!name) return Response.json({ error: "Please enter your name" }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return Response.json({ error: "Please enter a valid email" }, { status: 400 });

  const { data: existing, error: findErr } = await supabase
    .from("candidates")
    .select("id, phone")
    .eq("email", email)
    .maybeSingle();
  if (findErr) return Response.json({ error: findErr.message }, { status: 500 });

  if (existing) {
    const { data, error } = await supabase
      .from("candidates")
      .update({ name, ...(phone ? { phone } : {}), updated_at: new Date().toISOString() })
      .eq("id", existing.id)
      .select()
      .single();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    // Auto-assign default quizzes (unless previously unassigned for this email).
    try {
      await supabase.rpc("sync_default_assignments", { p_email: email });
    } catch {
      // Non-fatal — registration still succeeds if the sync RPC isn't deployed.
    }
    return Response.json({ candidate: data, updated: true });
  }

  const { data, error } = await supabase
    .from("candidates")
    .insert({ name, email, phone: phone || null })
    .select()
    .single();
  if (error)
    return Response.json(
      { error: error.code === "23505" ? "This email is already registered" : error.message },
      { status: 400 }
    );
  // Auto-assign default quizzes to the new candidate.
  try {
    await supabase.rpc("sync_default_assignments", { p_email: email });
  } catch {
    // Non-fatal — registration still succeeds if the sync RPC isn't deployed.
  }
  return Response.json({ candidate: data, created: true }, { status: 201 });
}
