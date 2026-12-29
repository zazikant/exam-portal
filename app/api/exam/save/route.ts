import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { cleanAttemptAnswers } from "@/lib/examShared";

/**
 * POST /api/exam/save — snapshot in-progress exam state WITHOUT terminating.
 *
 * Body: { attempt_id, answers, current_question, remaining_seconds }
 *
 * Sent by the candidate page on beforeunload (via sendBeacon), so a refresh
 * or accidental tab close restores the answers and position on the next
 * start — while the clock keeps running (in_progress time is never paused).
 *
 * Idempotent and deliberately forgiving: saving a submitted or terminated
 * attempt is a no-op (the beacon can land after a terminate/submit raced it).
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

  // Only in-progress attempts accept progress saves.
  if (attempt.status !== "in_progress") return Response.json({ saved: false });

  const questionIds = (attempt.question_ids ?? []) as string[];
  const clean = cleanAttemptAnswers(questionIds, body?.answers);
  const current_question = Number(body?.current_question);
  const remaining_seconds = Number(body?.remaining_seconds);

  const { error: updateError } = await supabase
    .from("attempts")
    .update({
      answers: clean,
      current_question:
        Number.isInteger(current_question) && current_question >= 1 ? current_question : null,
      remaining_seconds:
        Number.isFinite(remaining_seconds) && remaining_seconds >= 0
          ? Math.min(86400, Math.round(remaining_seconds))
          : null,
      progress_saved_at: new Date().toISOString(),
    })
    .eq("id", attempt_id)
    .eq("status", "in_progress"); // don't clobber a concurrent terminate/submit

  if (updateError) return Response.json({ error: updateError.message }, { status: 500 });
  return Response.json({ saved: true });
}
