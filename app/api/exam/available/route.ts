import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { ExamCard } from "@/lib/types";

/**
 * GET /api/exam/available?email=...
 *
 * The candidate's "my exams" screen: quiz cards for their pending +
 * completed assignments (in assignment order), with a live question count
 * and completed status (marks of the latest attempt). Candidates also get
 * every Default Quiz auto-assigned here (unless the admin explicitly
 * unassigned it for their email — see DEFAULT_QUIZZES.sql).
 */
export async function GET(req: NextRequest) {
  const email = new URL(req.url).searchParams.get("email")?.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return Response.json({ error: "A valid email is required" }, { status: 400 });

  // Auto-assign default quizzes for registered candidates (idempotent —
  // already-assigned and explicitly-unassigned ones are skipped in-DB).
  const { data: registered } = await supabase
    .from("candidates")
    .select("id")
    .eq("email", email)
    .maybeSingle();
  if (registered) {
    try {
      await supabase.rpc("sync_default_assignments", { p_email: email });
    } catch {
      // Non-fatal — the exam list still loads if the sync RPC isn't deployed.
    }
  }

  // Pending + completed assignments for this email (quizzes cascade-delete with the assignment).
  const { data: assignments, error: aErr } = await supabase
    .from("assignments")
    .select("quiz_id, allow_retake, quizzes(quiz_name, total_questions, passing_percent, timer_mode)")
    .eq("email", email)
    .order("created_at", { ascending: true });
  if (aErr) return Response.json({ error: aErr.message }, { status: 500 });

  // Completed attempts for this email (latest per quiz wins), plus any
  // TERMINATED attempts (anti-cheat) — those cards show as blocked until an
  // admin resumes them.
  const { data: attempts, error: atErr } = await supabase
    .from("attempts")
    .select("quiz_id, marks_obtained, total_marks, passed, submitted_at, status")
    .eq("email", email)
    .order("started_at", { ascending: false });
  if (atErr) return Response.json({ error: atErr.message }, { status: 500 });
  const completed = new Map<string, (typeof attempts)[number]>();
  const terminatedQuizzes = new Set<string>();
  for (const a of attempts ?? []) {
    if (a.submitted_at) {
      if (!completed.has(a.quiz_id as string)) completed.set(a.quiz_id as string, a);
    } else if (a.status === "terminated") {
      terminatedQuizzes.add(a.quiz_id as string);
    }
  }

  // Live question counts for the candidate's quizzes (many-to-many links).
  const quizIds = new Set<string>();
  for (const a of assignments ?? []) if (a.quiz_id) quizIds.add(a.quiz_id);
  const { data: questionRows, error: qErr } = quizIds.size
    ? await supabase.from("question_quizzes").select("quiz_id").in("quiz_id", Array.from(quizIds))
    : { data: [] as { quiz_id: string }[] | null, error: null };
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });
  const counts = new Map<string, number>();
  for (const r of questionRows ?? []) counts.set(r.quiz_id, (counts.get(r.quiz_id) ?? 0) + 1);

  // Build cards in assignment order. A completed assignment marked eligible
  // for retake by the admin shows as pending again (earlier attempts remain
  // in the candidate records).
  const cardMap = new Map<string, ExamCard>();
  const addCard = (
    quiz_id: string,
    quiz: {
      quiz_name: string | null;
      total_questions: number | null;
      passing_percent: number | null;
      timer_mode: string | null;
    },
    source: "assigned" | "default",
    allow_retake = false
  ) => {
    if (cardMap.has(quiz_id)) return;
    const done = completed.get(quiz_id);
    const isCompleted = Boolean(done) && !allow_retake;
    const isTerminated = !isCompleted && terminatedQuizzes.has(quiz_id);
    cardMap.set(quiz_id, {
      quiz_id,
      quiz_name: quiz.quiz_name ?? "(deleted quiz)",
      total_questions: quiz.total_questions ?? 0,
      passing_percent: quiz.passing_percent ?? 40,
      timer_mode: (quiz.timer_mode === "per_question" ? "per_question" : "total") as ExamCard["timer_mode"],
      question_count: counts.get(quiz_id) ?? 0,
      source,
      status: isCompleted ? "completed" : isTerminated ? "terminated" : "pending",
      ...(done
        ? {
            marks_obtained: done.marks_obtained,
            total_marks: done.total_marks,
            passed: done.passed,
          }
        : {}),
    });
  };

  const rows = (assignments ?? []) as unknown as Array<{
    quiz_id: string;
    allow_retake: boolean;
    quizzes: {
      quiz_name: string | null;
      total_questions: number | null;
      passing_percent: number | null;
      timer_mode: string | null;
    } | null;
  }>;
  for (const a of rows) {
    if (a.quizzes) addCard(a.quiz_id, a.quizzes, "assigned", Boolean(a.allow_retake));
  }

  // Pending cards first (assignment order), completed last.
  const cards = Array.from(cardMap.values()).sort((a, b) => {
    if (a.status !== b.status) return a.status === "pending" ? -1 : 1;
    return 0;
  });

  return Response.json({ cards });
}
