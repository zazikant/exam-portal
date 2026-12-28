import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";

/**
 * POST /api/exam/start
 * Body: { candidate_name, email, phone, quiz_id? }
 *
 * The candidate picks a quiz from their "my exams" cards (pending assignments
 * + the default quiz), and the chosen quiz_id is validated server-side:
 * it must be a pending assignment for this email or the admin-designated
 * default quiz. Without a quiz_id the server auto-resolves in that same order.
 *
 * Picks `total_questions` RANDOM questions from the quiz's bank (fresh shuffle
 * on every attempt), creates an attempt row, and returns the questions WITHOUT
 * correct answers. The passing threshold (in marks) is computed from the quiz's
 * passing_percent. In "total" mode the exam timer is the sum of the questions'
 * durations; in "per_question" mode each question carries its own limit.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    candidate_name?: string;
    email?: string;
    phone?: string;
    quiz_id?: string;
  };

  const candidate_name = String(body.candidate_name ?? "").trim();
  const email = String(body.email ?? "").trim().toLowerCase();
  const phone = String(body.phone ?? "").trim();

  if (!candidate_name) return Response.json({ error: "Candidate Name is required" }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return Response.json({ error: "A valid Email is required" }, { status: 400 });

  // Resolve + validate the quiz:
  // 1. explicit quiz_id (sent by the candidate's quiz cards, or admin/testing) —
  //    allowed only if it is a pending assignment for this email or the default quiz;
  // 2. no quiz_id — auto-resolve: first pending assignment, else the default quiz.
  const candidate_quiz_id = String(body.quiz_id ?? "").trim();
  let quiz_id: string = candidate_quiz_id;
  let pending_after = 0;

  const { data: assignments, error: aErr } = await supabase
    .from("assignments")
    .select("quiz_id, created_at")
    .eq("email", email)
    .order("created_at", { ascending: true });
  if (aErr) return Response.json({ error: aErr.message }, { status: 500 });

  const { data: submitted, error: sErr } = await supabase
    .from("attempts")
    .select("quiz_id")
    .eq("email", email)
    .not("submitted_at", "is", null);
  if (sErr) return Response.json({ error: sErr.message }, { status: 500 });

  const done = new Set((submitted ?? []).map((a) => a.quiz_id));
  const pending = (assignments ?? []).filter((a) => !done.has(a.quiz_id));
  const fromAssignment = (id: string) => pending.some((p) => p.quiz_id === id);

  if (!quiz_id) {
    if (pending.length > 0) {
      // Assigned exams come first, in assignment order.
      quiz_id = pending[0].quiz_id;
    } else {
      // No pending assignment → the admin-designated default quiz.
      const { data: def, error: dErr } = await supabase
        .from("quizzes")
        .select("id")
        .eq("is_default", true)
        .maybeSingle();
      if (dErr) return Response.json({ error: dErr.message }, { status: 500 });
      if (!def)
        return Response.json(
          {
            error:
              "No quiz has been assigned to this email and no default quiz is configured. Please contact the administrator.",
          },
          { status: 400 }
        );
      quiz_id = def.id;
    }
  }

  pending_after = fromAssignment(quiz_id) ? pending.length - 1 : pending.length;

  const { data: quiz, error: quizError } = await supabase
    .from("quizzes")
    .select("*")
    .eq("id", quiz_id)
    .maybeSingle();
  if (quizError) return Response.json({ error: quizError.message }, { status: 500 });
  if (!quiz) return Response.json({ error: "Quiz not found" }, { status: 404 });

  // The requested quiz must be available to this candidate.
  if (candidate_quiz_id && !quiz.is_default && !fromAssignment(quiz_id)) {
    return Response.json(
      { error: "This quiz is not available for your email. Please pick one from your exam list." },
      { status: 403 }
    );
  }

  const { data: allQuestions, error: qError } = await supabase
    .from("questions")
    .select("*")
    .eq("quiz_id", quiz_id);
  if (qError) return Response.json({ error: qError.message }, { status: 500 });

  const bank = allQuestions ?? [];
  if (bank.length === 0)
    return Response.json(
      { error: "This quiz has no questions yet. Please contact the administrator." },
      { status: 400 }
    );

  // Fisher-Yates shuffle — every attempt gets a fresh random set + order.
  const shuffled = [...bank];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const served = shuffled.slice(0, Math.min(quiz.total_questions, shuffled.length));

  const total_marks = served.reduce((sum, q) => sum + (q.total_marks ?? 1), 0);
  const duration_seconds = served.reduce((sum, q) => sum + (q.duration_minutes ?? 1), 0) * 60;
  // Passing threshold in marks, computed from the quiz's passing percentage.
  const passing_marks =
    total_marks > 0 ? Math.ceil((total_marks * (quiz.passing_percent ?? 40)) / 100) : 0;

  const { data: attempt, error: insertError } = await supabase
    .from("attempts")
    .insert({
      candidate_name,
      email,
      phone: phone || null,
      quiz_id: quiz.id,
      quiz_name: quiz.quiz_name,
      question_ids: served.map((q) => q.id),
      answers: {},
      total_marks,
      passing_marks,
    })
    .select("id")
    .single();
  if (insertError) return Response.json({ error: insertError.message }, { status: 500 });

  return Response.json({
    attempt_id: attempt.id,
    quiz_name: quiz.quiz_name,
    total_questions: served.length,
    passing_marks,
    passing_percent: quiz.passing_percent ?? 40,
    timer_mode: quiz.timer_mode ?? "total",
    total_marks,
    duration_seconds,
    pending_after,
    questions: served.map((q) => ({
      id: q.id,
      question_text: q.question_text,
      options: [q.option_1, q.option_2, q.option_3, q.option_4, q.option_5, q.option_6, q.option_7, q.option_8]
        .map((o) => (o ?? "").trim())
        .filter((o) => o !== ""),
      marks: q.total_marks ?? 1,
      duration_seconds: (q.duration_minutes ?? 1) * 60,
    })),
  });
}
