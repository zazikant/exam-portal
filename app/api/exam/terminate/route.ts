import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { cleanAttemptAnswers } from "@/lib/examShared";

/**
 * POST /api/exam/terminate — terminate an exam for anti-cheating.
 *
 * Body: { attempt_id, answers, current_question, remaining_seconds }
 *
 * Called by the candidate page when the exam tab loses visibility (tab
 * switch / new tab / minimize — refresh and close are excluded via a
 * beforeunload guard on the client). Stores the snapshot — answers so far,
 * the current question and the remaining time — then flags the attempt as
 * terminated so it cannot be continued until an admin resumes it.
 *
 * Idempotent: terminating an already-terminated attempt succeeds with
 * { already: true } (visibilitychange can fire more than once).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as {
    attempt_id?: string;
    answers?: Record<string, number>;
    current_question?: number;
    remaining_seconds?: number;
  } | null;

  const attempt_id = String(body?.attempt_id ?? "").trim();
  if (!attempt_id) return Response.json({ error: "attempt_id is required" }, { status: 400 });

  const { data: attempt, error } = await supabase
    .from("attempts")
    .select("id, status, question_ids")
    .eq("id", attempt_id)
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!attempt) return Response.json({ error: "Attempt not found" }, { status: 404 });

  if (attempt.status === "submitted")
    return Response.json({ error: "This exam was already submitted" }, { status: 400 });
  if (attempt.status === "terminated")
    return Response.json({ terminated: true, already: true });

  const questionIds = (attempt.question_ids ?? []) as string[];
  const clean = cleanAttemptAnswers(questionIds, body?.answers);
  const current_question = Number(body?.current_question);
  const remaining_seconds = Number(body?.remaining_seconds);

  const { error: updateError } = await supabase
    .from("attempts")
    .update({
      status: "terminated",
      terminated_at: new Date().toISOString(),
      answers: clean,
      current_question:
        Number.isInteger(current_question) && current_question >= 1 ? current_question : null,
      remaining_seconds:
        Number.isFinite(remaining_seconds) && remaining_seconds >= 0
          ? Math.min(86400, Math.round(remaining_seconds))
          : null,
    })
    .eq("id", attempt_id)
    .in("status", ["in_progress"]); // don't clobber a concurrent submit

  if (updateError) return Response.json({ error: updateError.message }, { status: 500 });
  return Response.json({ terminated: true });
}
