import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { Difficulty } from "@/lib/types";

/** GET /api/questions?quiz_id=<uuid> — list questions (optionally filtered by quiz). */
export async function GET(req: NextRequest) {
  const quizId = new URL(req.url).searchParams.get("quiz_id");

  let query = supabase
    .from("questions")
    .select("*, quizzes(quiz_name)")
    .order("created_at", { ascending: true });
  if (quizId) query = query.eq("quiz_id", quizId);

  const { data, error } = await query;
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const questions = (data ?? []).map((q) => {
    const { quizzes, ...rest } = q as {
      quizzes: { quiz_name: string } | null;
      [k: string]: unknown;
    };
    return { ...rest, quiz_name: quizzes?.quiz_name ?? "(deleted quiz)" };
  });
  return Response.json({ questions });
}

interface QuestionBody {
  id?: string;
  quiz_id?: string;
  question_text?: string;
  option_1?: string;
  option_2?: string;
  option_3?: string;
  option_4?: string;
  option_5?: string;
  option_6?: string;
  option_7?: string;
  option_8?: string;
  correct_option?: number | string;
  difficulty?: string;
  total_marks?: number | string;
  duration_minutes?: number | string;
}

/** Validate + normalize a question payload. Returns a ready-to-save row or an error. */
function parseQuestionBody(body: QuestionBody) {
  const quiz_id = String(body.quiz_id ?? "").trim();
  const question_text = String(body.question_text ?? "").trim();
  if (!quiz_id) return { error: "Quiz is required" } as const;
  if (!question_text) return { error: "Question text is required" } as const;

  const options: (string | null)[] = [];
  for (let i = 1; i <= 8; i++) {
    const v = String((body as Record<string, unknown>)["option_" + i] ?? "").trim();
    options.push(v === "" ? null : v);
  }

  // option_1 and option_2 are mandatory; the rest optional.
  if (!options[0] || !options[1])
    return { error: "At least two answer options (1 and 2) are required" } as const;

  const correct_option = Number(body.correct_option);
  if (!Number.isInteger(correct_option) || correct_option < 1 || correct_option > 8)
    return { error: "Correct Option must be between 1 and 8" } as const;
  if (!options[correct_option - 1])
    return { error: `Option ${correct_option} is empty — it cannot be the correct answer` } as const;

  const difficultyRaw = String(body.difficulty ?? "Medium");
  const difficulty: Difficulty =
    difficultyRaw === "Easy" || difficultyRaw === "Hard" ? difficultyRaw : "Medium";

  const total_marks = Number(body.total_marks ?? 1);
  if (!Number.isInteger(total_marks) || total_marks < 1 || total_marks > 100)
    return { error: "Total Marks must be a whole number between 1 and 100" } as const;

  const duration_minutes = Number(body.duration_minutes ?? 1);
  if (!Number.isInteger(duration_minutes) || duration_minutes < 1 || duration_minutes > 180)
    return { error: "Quiz Duration must be a whole number between 1 and 180 minutes" } as const;

  return {
    quiz_id,
    question_text,
    option_1: options[0],
    option_2: options[1],
    option_3: options[2],
    option_4: options[3],
    option_5: options[4],
    option_6: options[5],
    option_7: options[6],
    option_8: options[7],
    correct_option,
    difficulty,
    total_marks,
    duration_minutes,
  } as const;
}

/** POST /api/questions — add a question. */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as QuestionBody;
  const parsed = parseQuestionBody(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase.from("questions").insert(parsed).select().single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ question: data }, { status: 201 });
}

/** PUT /api/questions — update a question by id. */
export async function PUT(req: NextRequest) {
  const body = (await req.json()) as QuestionBody;
  if (!body.id) return Response.json({ error: "id is required" }, { status: 400 });

  const parsed = parseQuestionBody(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase
    .from("questions")
    .update(parsed)
    .eq("id", body.id)
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ question: data });
}

/** DELETE /api/questions — {id} | {ids} | {quiz_id}. */
export async function DELETE(req: NextRequest) {
  const body = (await req.json()) as { id?: string; ids?: string[]; quiz_id?: string };

  if (body.quiz_id) {
    const { error } = await supabase.from("questions").delete().eq("quiz_id", body.quiz_id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: true });
  }
  if (body.ids?.length) {
    const { error } = await supabase.from("questions").delete().in("id", body.ids);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: body.ids.length });
  }
  if (body.id) {
    const { error } = await supabase.from("questions").delete().eq("id", body.id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: true });
  }
  return Response.json({ error: "id, ids or quiz_id is required" }, { status: 400 });
}
