import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";

/** GET /api/quizzes — all quizzes with their live question counts (many-to-many). */
export async function GET() {
  const { data: quizzes, error } = await supabase
    .from("quizzes")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const { data: links, error: qErr } = await supabase
    .from("question_quizzes")
    .select("quiz_id");
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });

  const counts = new Map<string, number>();
  for (const l of links ?? []) {
    counts.set(l.quiz_id, (counts.get(l.quiz_id) ?? 0) + 1);
  }

  return Response.json({
    quizzes: (quizzes ?? []).map((q) => ({
      ...q,
      question_count: counts.get(q.id) ?? 0,
    })),
  });
}

interface QuizBody {
  id?: string;
  quiz_name?: string;
  total_questions?: number | string;
  passing_percent?: number | string;
  timer_mode?: string;
  select_random?: boolean;
}

function parseQuizBody(body: QuizBody) {
  const quiz_name = String(body.quiz_name ?? "").trim();
  const total_questions = Number(body.total_questions);
  const passing_percent = Number(body.passing_percent);
  const timer_mode = body.timer_mode === "per_question" ? "per_question" : "total";
  const select_random = body.select_random !== false; // default true

  if (!quiz_name) return { error: "Quiz Name is required" } as const;
  if (
    !Number.isInteger(total_questions) ||
    total_questions < 1 ||
    total_questions > 500
  )
    return { error: "Total Questions must be a whole number between 1 and 500" } as const;
  if (!Number.isInteger(passing_percent) || passing_percent < 0 || passing_percent > 100)
    return { error: "Passing Percentage must be a whole number between 0 and 100" } as const;

  return { quiz_name, total_questions, passing_percent, timer_mode, select_random } as const;
}

/** POST /api/quizzes — create a quiz. */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as QuizBody;
  const parsed = parseQuizBody(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase
    .from("quizzes")
    .insert({
      quiz_name: parsed.quiz_name,
      total_questions: parsed.total_questions,
      passing_percent: parsed.passing_percent,
      timer_mode: parsed.timer_mode,
      select_random: parsed.select_random,
    })
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ quiz: { ...data, question_count: 0 } }, { status: 201 });
}

/** PUT /api/quizzes — update a quiz by id. */
export async function PUT(req: NextRequest) {
  const body = (await req.json()) as QuizBody;
  if (!body.id) return Response.json({ error: "id is required" }, { status: 400 });

  const parsed = parseQuizBody(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase
    .from("quizzes")
    .update({
      quiz_name: parsed.quiz_name,
      total_questions: parsed.total_questions,
      passing_percent: parsed.passing_percent,
      timer_mode: parsed.timer_mode,
      select_random: parsed.select_random,
    })
    .eq("id", body.id)
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ quiz: data });
}

/** PATCH /api/quizzes — {id, is_default} sets or clears the default quiz (max one). */
export async function PATCH(req: NextRequest) {
  const body = (await req.json()) as { id?: string; is_default?: boolean };
  if (!body.id) return Response.json({ error: "id is required" }, { status: 400 });
  if (typeof body.is_default !== "boolean")
    return Response.json({ error: "is_default (boolean) is required" }, { status: 400 });

  if (body.is_default) {
    // Clear the current default first (partial unique index allows only one).
    const { error: clearError } = await supabase
      .from("quizzes")
      .update({ is_default: false })
      .eq("is_default", true);
    if (clearError) return Response.json({ error: clearError.message }, { status: 500 });
  }

  const { data, error } = await supabase
    .from("quizzes")
    .update({ is_default: body.is_default })
    .eq("id", body.id)
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ quiz: data });
}

/** DELETE /api/quizzes — delete a quiz. Questions that only belonged to this
 * quiz (no remaining memberships) are removed too; shared questions survive. */
export async function DELETE(req: NextRequest) {
  const body = (await req.json()) as { id?: string };
  if (!body.id) return Response.json({ error: "id is required" }, { status: 400 });

  const { error } = await supabase.from("quizzes").delete().eq("id", body.id);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  // Clean up orphaned questions (no quiz memberships left after the cascade).
  const { data: linked, error: lErr } = await supabase
    .from("question_quizzes")
    .select("question_id");
  if (lErr) return Response.json({ error: lErr.message }, { status: 500 });
  const { data: allQuestions, error: qErr } = await supabase.from("questions").select("id");
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });
  const linkedIds = new Set((linked ?? []).map((l) => l.question_id));
  const orphans = (allQuestions ?? []).filter((q) => !linkedIds.has(q.id)).map((q) => q.id);
  if (orphans.length > 0) {
    const { error: oErr } = await supabase.from("questions").delete().in("id", orphans);
    if (oErr) return Response.json({ error: oErr.message }, { status: 500 });
  }

  return Response.json({ deleted: true, questions_removed: orphans.length });
}
