import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";

/**
 * POST /api/exam/start
 * Body: { email, quiz_id? }
 *
 * The candidate is identified by their REGISTERED email — name and phone are
 * pulled from the candidates table (kept current by /register and the admin).
 *
 * The candidate picks a quiz from their "my exams" cards (their pending
 * assignments), and the chosen quiz_id is validated server-side: it must be a
 * pending assignment for this email. Without a quiz_id the server auto-resolves
 * the first pending assignment. Candidates with no assignment get a clear error.
 *
 * Picks `total_questions` RANDOM questions from the quiz's bank (fresh shuffle
 * on every attempt), creates an attempt row, and returns the questions WITHOUT
 * correct answers. The passing threshold (in marks) is computed from the quiz's
 * passing_percent. In "total" mode the exam timer is the sum of the questions'
 * durations; in "per_question" mode each question carries its own limit.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    email?: string;
    quiz_id?: string;
  };

  const email = String(body.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return Response.json({ error: "A valid Email is required" }, { status: 400 });

  // Must be a registered candidate — name/phone come from the record.
  const { data: candidateRec, error: candErr } = await supabase
    .from("candidates")
    .select("name, phone")
    .eq("email", email)
    .maybeSingle();
  if (candErr) return Response.json({ error: candErr.message }, { status: 500 });
  if (!candidateRec)
    return Response.json(
      { error: "No account found for this email. Please register first." },
      { status: 404 }
    );
  const candidate_name = candidateRec.name;
  const phone = candidateRec.phone ?? "";

  // Resolve + validate the quiz:
  // 1. explicit quiz_id (sent by the candidate's quiz cards, or admin/testing) —
  //    allowed only if it is a pending assignment for this email or the default quiz;
  // 2. no quiz_id — auto-resolve: first pending assignment, else the default quiz.
  const candidate_quiz_id = String(body.quiz_id ?? "").trim();
  let quiz_id: string = candidate_quiz_id;
  let pending_after = 0;

  // Pending + completed assignments for this email (quizzes cascade-delete with the assignment).
  const { data: assignments, error: aErr } = await supabase
    .from("assignments")
    .select("quiz_id, created_at, allow_retake")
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
  // Available = not yet attempted, OR admin-enabled retake.
  const available = (assignments ?? []).filter(
    (a) => !done.has(a.quiz_id) || Boolean(a.allow_retake)
  );
  const pending = available;
  const fromAssignment = (id: string) => pending.some((p) => p.quiz_id === id);

  if (!quiz_id) {
    if (pending.length > 0) {
      // Assigned exams come first, in assignment order.
      quiz_id = pending[0].quiz_id;
    } else {
      return Response.json(
        {
          error:
            "No quiz has been assigned to this email yet. Please contact the administrator.",
        },
        { status: 400 }
      );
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

  // The requested quiz must be an assigned (pending) quiz for this email.
  if (candidate_quiz_id && !fromAssignment(quiz_id)) {
    return Response.json(
      { error: "This quiz is not available for your email. Please pick one from your exam list." },
      { status: 403 }
    );
  }

  // ---------------------------------------------------------------------
  // Existing attempt for this (email, quiz)? Never create a duplicate —
  // either RESUME it (refresh / admin-resumed after termination) or block
  // it (terminated, waiting for the admin to resume).
  // ---------------------------------------------------------------------
  const { data: existing, error: exErr } = await supabase
    .from("attempts")
    .select("*")
    .eq("email", email)
    .eq("quiz_id", quiz_id)
    .in("status", ["in_progress", "terminated"])
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (exErr) return Response.json({ error: exErr.message }, { status: 500 });

  if (existing && existing.status === "terminated") {
    return Response.json(
      {
        error:
          "This exam was terminated because you left the exam tab. Please contact the administrator to resume it.",
      },
      { status: 403 }
    );
  }

  // Global difficulty timings: seconds per question by difficulty.
  const { data: settings, error: sError } = await supabase
    .from("app_settings")
    .select("easy_seconds, medium_seconds, hard_seconds")
    .eq("id", 1)
    .maybeSingle();
  if (sError) return Response.json({ error: sError.message }, { status: 500 });
  const secondsFor = (difficulty: string): number => {
    if (!settings) return 60;
    if (difficulty === "Easy") return settings.easy_seconds;
    if (difficulty === "Hard") return settings.hard_seconds;
    return settings.medium_seconds;
  };

  if (existing) {
    // ---------------- RESUME an in-progress attempt ----------------
    // Rebuild the question list from the stored question_ids (same set +
    // order as when the exam started — no re-shuffle), restore the snapshot
    // answers, and compute the remaining time:
    //   - admin-resumed after termination: remaining continues from the
    //     termination snapshot (the clock was paused while terminated);
    //   - plain refresh / tab close: the clock kept running — remaining is
    //     based on the last progress save (or the attempt start).
    const storedIds = (existing.question_ids ?? []) as string[];
    const { data: storedQuestions, error: qErr } = await supabase
      .from("questions")
      .select("*")
      .in("id", storedIds.length > 0 ? storedIds : ["00000000-0000-0000-0000-000000000000"]);
    if (qErr) return Response.json({ error: qErr.message }, { status: 500 });
    const byId = new Map((storedQuestions ?? []).map((q) => [q.id as string, q]));
    const served = storedIds
      .map((id) => byId.get(id))
      .filter((q): q is NonNullable<typeof q> => Boolean(q)); // deleted-since questions drop out
    if (served.length === 0)
      return Response.json(
        { error: "The questions for this exam are no longer available. Please contact the administrator." },
        { status: 400 }
      );

    const now = Date.now();
    const sinceMs = existing.resumed_at
      ? now - new Date(existing.resumed_at).getTime()
      : existing.progress_saved_at && existing.remaining_seconds != null
        ? now - new Date(existing.progress_saved_at).getTime()
        : null;
    const baseRemaining =
      sinceMs != null && existing.remaining_seconds != null
        ? existing.remaining_seconds
        : served.reduce((sum, q) => sum + secondsFor(q.difficulty), 0); // no snapshot → full duration - elapsed
    const elapsedSec = sinceMs != null
      ? sinceMs / 1000
      : (now - new Date(existing.started_at).getTime()) / 1000;
    const remaining = Math.max(0, Math.round(baseRemaining - elapsedSec));

    const storedCurrent = Number(existing.current_question);
    const currentQuestion =
      Number.isInteger(storedCurrent) && storedCurrent >= 1 && storedCurrent <= served.length
        ? storedCurrent
        : 1;

    return Response.json({
      attempt_id: existing.id,
      quiz_name: quiz.quiz_name,
      total_questions: served.length,
      passing_marks: existing.passing_marks,
      passing_percent: quiz.passing_percent ?? 40,
      timer_mode: (quiz.timer_mode ?? "total") as "total" | "per_question",
      total_marks: existing.total_marks,
      duration_seconds: remaining, // total mode: client arms the timer from this
      pending_after,
      questions: served.map((q) => ({
        id: q.id,
        question_text: q.question_text,
        options: [q.option_1, q.option_2, q.option_3, q.option_4, q.option_5, q.option_6, q.option_7, q.option_8]
          .map((o) => (o ?? "").trim())
          .filter((o) => o !== ""),
        marks: q.total_marks ?? 1,
        duration_seconds: secondsFor(q.difficulty),
      })),
      resumed: true,
      stored_answers: (existing.answers ?? {}) as Record<string, number>,
      current_question: currentQuestion,
      ...(quiz.timer_mode === "per_question"
        ? { current_question_remaining: remaining }
        : {}),
    });
  }

  // Questions for this quiz via the many-to-many link table.
  const { data: links, error: lError } = await supabase
    .from("question_quizzes")
    .select("question_id")
    .eq("quiz_id", quiz_id);
  if (lError) return Response.json({ error: lError.message }, { status: 500 });

  const questionIds = (links ?? []).map((l) => l.question_id);
  let bank: Array<{
    id: string;
    question_text: string;
    option_1: string; option_2: string; option_3: string | null; option_4: string | null;
    option_5: string | null; option_6: string | null; option_7: string | null; option_8: string | null;
    total_marks: number | null;
    difficulty: string;
    created_at?: string;
  }> = [];
  if (questionIds.length > 0) {
    const { data: allQuestions, error: qError } = await supabase
      .from("questions")
      .select("*")
      .in("id", questionIds);
    if (qError) return Response.json({ error: qError.message }, { status: 500 });
    bank = (allQuestions ?? []) as typeof bank;
  }

  if (bank.length === 0)
    return Response.json(
      { error: "This quiz has no questions yet. Please contact the administrator." },
      { status: 400 }
    );

  // Selection: random subset per attempt (per email) or the first N in bank order.
  const selectCount = Math.min(quiz.total_questions, bank.length);
  let served: typeof bank;
  if (quiz.select_random !== false) {
    // Fisher–Yates shuffle — every attempt gets a fresh random set + order.
    const shuffled = [...bank];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    served = shuffled.slice(0, selectCount);
  } else {
    // Deterministic: the first N questions by creation order, same for everyone.
    served = [...bank]
      .sort(
        (a, b) =>
          (a.created_at ?? "").localeCompare(b.created_at ?? "") ||
          (a.id ?? "").localeCompare(b.id ?? "")
      )
      .slice(0, selectCount);
  }

  const total_marks = served.reduce((sum, q) => sum + (q.total_marks ?? 1), 0);
  const duration_seconds = served.reduce((sum, q) => sum + secondsFor(q.difficulty), 0);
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
      status: "in_progress",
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
      duration_seconds: secondsFor(q.difficulty),
    })),
  });
}
