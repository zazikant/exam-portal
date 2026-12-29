import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { ExamSubmitResponse } from "@/lib/types";

/**
 * POST /api/exam/submit
 * Body: { attempt_id, answers: { [question_id]: optionNumber(1-8) } }
 *
 * Scoring happens entirely server-side (correct answers never reach the
 * browser). If the attempt was already submitted, the stored answers are
 * re-graded and returned — this makes the client's auto-submit-on-timeout
 * idempotent.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    attempt_id?: string;
    answers?: Record<string, number>;
  };

  const attempt_id = String(body.attempt_id ?? "").trim();
  if (!attempt_id) return Response.json({ error: "attempt_id is required" }, { status: 400 });
  const answers = body.answers ?? {};

  const { data: attempt, error: attemptError } = await supabase
    .from("attempts")
    .select("*")
    .eq("id", attempt_id)
    .maybeSingle();
  if (attemptError) return Response.json({ error: attemptError.message }, { status: 500 });
  if (!attempt) return Response.json({ error: "Attempt not found" }, { status: 404 });

  // A terminated exam must be resumed by the administrator before it can be
  // submitted (the snapshot answers are kept for the resume).
  if (attempt.status === "terminated")
    return Response.json(
      { error: "This exam was terminated. Please contact the administrator to resume it." },
      { status: 403 }
    );

  const questionIds = (attempt.question_ids ?? []) as string[];
  if (questionIds.length === 0)
    return Response.json({ error: "Attempt has no questions recorded" }, { status: 400 });

  const { data: questions, error: qError } = await supabase
    .from("questions")
    .select("id, correct_option, total_marks")
    .in("id", questionIds);
  if (qError) return Response.json({ error: qError.message }, { status: 500 });

  // Idempotent: already graded → re-grade the stored answers and return.
  const alreadySubmitted = Boolean(attempt.submitted_at);
  const effectiveAnswers = alreadySubmitted
    ? ((attempt.answers ?? {}) as Record<string, number>)
    : answers;

  const byId = new Map((questions ?? []).map((q) => [q.id, q]));
  let marks_obtained = 0;
  let correct_count = 0;
  const cleanAnswers: Record<string, number> = {};

  for (const qid of questionIds) {
    const q = byId.get(qid);
    if (!q) continue;
    const selected = Number(effectiveAnswers[qid]);
    if (!Number.isInteger(selected) || selected < 1 || selected > 8) continue; // unanswered
    cleanAnswers[qid] = selected;
    if (selected === q.correct_option) {
      marks_obtained += q.total_marks ?? 1;
      correct_count++;
    }
  }

  if (alreadySubmitted) {
    return Response.json(
      buildResult(attempt, cleanAnswers, correct_count, questionIds.length)
    );
  }

  const passed = marks_obtained >= attempt.passing_marks;

  const { data: updated, error: updateError } = await supabase
    .from("attempts")
    .update({
      answers: cleanAnswers,
      marks_obtained,
      passed,
      submitted_at: new Date().toISOString(),
      status: "submitted",
    })
    .eq("id", attempt_id)
    .select()
    .single();
  if (updateError) return Response.json({ error: updateError.message }, { status: 500 });

  // The enabled retake is now used up — the assignment shows completed again
  // (with this latest attempt in the candidate records).
  if (attempt.quiz_id) {
    await supabase
      .from("assignments")
      .update({ allow_retake: false })
      .eq("email", attempt.email)
      .eq("quiz_id", attempt.quiz_id);
  }

  return Response.json(buildResult(updated, cleanAnswers, correct_count, questionIds.length));
}

function buildResult(
  attempt: {
    quiz_name: string;
    candidate_name: string;
    marks_obtained: number;
    total_marks: number;
    passing_marks: number;
    passed: boolean;
    submitted_at: string | null;
  },
  _answers: Record<string, number>,
  correct_count: number,
  total_questions: number
): ExamSubmitResponse {
  return {
    quiz_name: attempt.quiz_name,
    candidate_name: attempt.candidate_name,
    marks_obtained: attempt.marks_obtained,
    total_marks: attempt.total_marks,
    passing_marks: attempt.passing_marks,
    passed: attempt.passed,
    correct_count,
    total_questions,
    submitted_at: attempt.submitted_at ?? new Date().toISOString(),
  };
}
