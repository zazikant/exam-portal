import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { ExamCard } from "@/lib/types";

/**
 * GET /api/exam/available?email=...
 *
 * The candidate's "my exams" screen: quiz cards for
 * - their pending + completed assignments (in assignment order), and
 * - the admin-designated default quiz (available to anyone),
 * with a live question count and completed status (marks of the latest attempt).
 */
export async function GET(req: NextRequest) {
  const email = new URL(req.url).searchParams.get("email")?.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return Response.json({ error: "A valid email is required" }, { status: 400 });

  // Pending + completed assignments for this email (quizzes cascade-delete with the assignment).
  const { data: assignments, error: aErr } = await supabase
    .from("assignments")
    .select("quiz_id, quizzes(quiz_name, total_questions, passing_percent, timer_mode)")
    .eq("email", email)
    .order("created_at", { ascending: true });
  if (aErr) return Response.json({ error: aErr.message }, { status: 500 });

  // The default quiz (any candidate can take it).
  const { data: defQuiz, error: dErr } = await supabase
    .from("quizzes")
    .select("id, quiz_name, total_questions, passing_percent, timer_mode")
    .eq("is_default", true)
    .maybeSingle();
  if (dErr) return Response.json({ error: dErr.message }, { status: 500 });

  // Completed attempts for this email (latest per quiz wins).
  const { data: attempts, error: atErr } = await supabase
    .from("attempts")
    .select("quiz_id, marks_obtained, total_marks, passed")
    .eq("email", email)
    .not("submitted_at", "is", null)
    .order("submitted_at", { ascending: false });
  if (atErr) return Response.json({ error: atErr.message }, { status: 500 });
  const completed = new Map(
    (attempts ?? []).map((a) => [a.quiz_id as string, a])
  );

  // Live question counts for the candidate's quizzes (many-to-many links).
  const quizIds = new Set<string>();
  for (const a of assignments ?? []) if (a.quiz_id) quizIds.add(a.quiz_id);
  if (defQuiz?.id) quizIds.add(defQuiz.id);
  const { data: questionRows, error: qErr } = quizIds.size
    ? await supabase.from("question_quizzes").select("quiz_id").in("quiz_id", Array.from(quizIds))
    : { data: [] as { quiz_id: string }[] | null, error: null };
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });
  const counts = new Map<string, number>();
  for (const r of questionRows ?? []) counts.set(r.quiz_id, (counts.get(r.quiz_id) ?? 0) + 1);

  // Build cards: assignments first (assignment order), then the default quiz.
  const cardMap = new Map<string, ExamCard>();
  const addCard = (
    quiz_id: string,
    quiz: {
      quiz_name: string | null;
      total_questions: number | null;
      passing_percent: number | null;
      timer_mode: string | null;
    },
    source: "assigned" | "default"
  ) => {
    if (cardMap.has(quiz_id)) return;
    const done = completed.get(quiz_id);
    cardMap.set(quiz_id, {
      quiz_id,
      quiz_name: quiz.quiz_name ?? "(deleted quiz)",
      total_questions: quiz.total_questions ?? 0,
      passing_percent: quiz.passing_percent ?? 40,
      timer_mode: (quiz.timer_mode === "per_question" ? "per_question" : "total") as ExamCard["timer_mode"],
      question_count: counts.get(quiz_id) ?? 0,
      source,
      status: done ? "completed" : "pending",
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
    quizzes: {
      quiz_name: string | null;
      total_questions: number | null;
      passing_percent: number | null;
      timer_mode: string | null;
    } | null;
  }>;
  for (const a of rows) {
    if (a.quizzes) addCard(a.quiz_id, a.quizzes, "assigned");
  }
  if (defQuiz)
    addCard(
      defQuiz.id,
      defQuiz as unknown as {
        quiz_name: string | null;
        total_questions: number | null;
        passing_percent: number | null;
        timer_mode: string | null;
      },
      "default"
    );

  // Pending cards first (assignments in order, then the default), completed last.
  const cards = Array.from(cardMap.values()).sort((a, b) => {
    if (a.status !== b.status) return a.status === "pending" ? -1 : 1;
    if (a.source !== b.source) return a.source === "assigned" ? -1 : 1;
    return 0;
  });

  return Response.json({ cards });
}
