import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { Assignment } from "@/lib/types";

/**
 * Admin assignment of quizzes to candidate emails.
 *
 * GET    /api/assignments            — all assignments (with quiz info + completed flag)
 * GET    /api/assignments?email=...  — assignments for one email
 * POST   /api/assignments {email, quiz_ids: [...]} — assign quizzes (duplicates ignored)
 * DELETE /api/assignments {id} | {email, quiz_id} | {email}
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const email = new URL(req.url).searchParams.get("email")?.trim().toLowerCase();

  let query = supabase
    .from("assignments")
    .select("*, quizzes(quiz_name, total_questions, timer_mode)")
    .order("created_at", { ascending: true });
  if (email) query = query.eq("email", email);

  const { data, error } = await query;
  if (error) return Response.json({ error: error.message }, { status: 500 });

  // Completed = the candidate has a submitted attempt for this email + quiz.
  const rows = (data ?? []) as Array<{
    id: string;
    email: string;
    quiz_id: string;
    created_at: string;
    quizzes: { quiz_name: string; total_questions: number; timer_mode: string } | null;
  }>;

  const { data: attempts, error: aErr } = await supabase
    .from("attempts")
    .select("email, quiz_id")
    .not("submitted_at", "is", null);
  if (aErr) return Response.json({ error: aErr.message }, { status: 500 });

  const done = new Set((attempts ?? []).map((a) => `${a.email}|${a.quiz_id}`));

  const assignments: Assignment[] = rows.map((r) => ({
    id: r.id,
    email: r.email,
    quiz_id: r.quiz_id,
    quiz_name: r.quizzes?.quiz_name ?? "(deleted quiz)",
    total_questions: r.quizzes?.total_questions ?? 0,
    timer_mode: (r.quizzes?.timer_mode ?? "total") as Assignment["timer_mode"],
    completed: done.has(`${r.email}|${r.quiz_id}`),
    created_at: r.created_at,
  }));

  return Response.json({ assignments });
}

/** POST — assign one or more quizzes to a candidate email. */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { email?: string; quiz_ids?: string[] };
  const email = String(body.email ?? "").trim().toLowerCase();
  const quiz_ids = Array.isArray(body.quiz_ids) ? body.quiz_ids.filter(Boolean) : [];

  if (!email) return Response.json({ error: "Candidate email is required" }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return Response.json({ error: "A valid email is required" }, { status: 400 });
  if (quiz_ids.length === 0)
    return Response.json({ error: "Select at least one quiz to assign" }, { status: 400 });

  const inserts = quiz_ids.map((quiz_id) => ({ email, quiz_id }));

  // Duplicates (email, quiz_id) are ignored — re-assigning is a no-op.
  const { data, error } = await supabase
    .from("assignments")
    .upsert(inserts, { ignoreDuplicates: true, onConflict: "email,quiz_id" })
    .select();
  if (error) return Response.json({ error: error.message }, { status: 500 });

  return Response.json({ assigned: data?.length ?? 0 }, { status: 201 });
}

/** DELETE — {id} | {email, quiz_id} | {email}. */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; email?: string; quiz_id?: string };
  const email = body.email?.trim().toLowerCase();

  if (body.id) {
    const { error } = await supabase.from("assignments").delete().eq("id", body.id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: true });
  }
  if (email && body.quiz_id) {
    const { error } = await supabase
      .from("assignments")
      .delete()
      .eq("email", email)
      .eq("quiz_id", body.quiz_id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: true });
  }
  if (email) {
    const { error } = await supabase.from("assignments").delete().eq("email", email);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: true });
  }
  return Response.json({ error: "id, email, or email + quiz_id is required" }, { status: 400 });
}
