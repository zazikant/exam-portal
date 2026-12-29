import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { collectAllRpcPages, isMissingRpcError, parsePageParams, stripTotalCount } from "@/lib/pagination";
import { Difficulty, Question } from "@/lib/types";

/** Merge quiz links (many-to-many) into the question rows. */
async function attachQuizLinks(questions: Record<string, unknown>[]): Promise<Question[]> {
  if (questions.length === 0) return [];
  const ids = questions.map((q) => q.id as string);
  const { data: links, error } = await supabase
    .from("question_quizzes")
    .select("question_id, quiz_id, quizzes(quiz_name)")
    .in("question_id", ids);
  if (error) throw new Error(error.message);

  const byQuestion = new Map<string, { quiz_id: string; quiz_name: string }[]>();
  for (const l of (links ?? []) as Array<{
    question_id: string;
    quiz_id: string;
    quizzes: { quiz_name: string } | null | { quiz_name: string }[];
  }>) {
    const quizName = Array.isArray(l.quizzes) ? l.quizzes[0]?.quiz_name : l.quizzes?.quiz_name;
    const arr = byQuestion.get(l.question_id) ?? [];
    arr.push({ quiz_id: l.quiz_id, quiz_name: quizName ?? "(deleted quiz)" });
    byQuestion.set(l.question_id, arr);
  }

  return questions.map((q) => {
    const links = byQuestion.get(q.id as string) ?? [];
    return {
      ...q,
      quiz_ids: links.map((l) => l.quiz_id),
      quiz_names: links.map((l) => l.quiz_name),
    } as unknown as Question;
  });
}

/** Legacy path: every question with its quiz memberships merged in JS. */
async function listAllQuestions(): Promise<Question[]> {
  const { data, error } = await supabase
    .from("questions")
    .select("*")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return attachQuizLinks((data ?? []) as Record<string, unknown>[]);
}

/** In-memory filter mirroring the search_questions RPC semantics. */
function filterQuestionsInMemory(
  all: Question[],
  filters: { q: string | null; difficulty: string | null; quizId: string | null }
): Question[] {
  const needle = filters.q?.toLowerCase() ?? null;
  return all.filter((x) => {
    if (filters.quizId && !x.quiz_ids.includes(filters.quizId)) return false;
    if (filters.difficulty && x.difficulty !== filters.difficulty) return false;
    if (!needle) return true;
    return (
      x.question_text.toLowerCase().includes(needle) ||
      [x.option_1, x.option_2, x.option_3, x.option_4, x.option_5, x.option_6, x.option_7, x.option_8]
        .map((o) => o ?? "")
        .some((o) => o.toLowerCase().includes(needle)) ||
      (x.quiz_names ?? []).join(", ").toLowerCase().includes(needle) ||
      x.difficulty.toLowerCase().includes(needle)
    );
  });
}

/**
 * GET /api/questions — the question bank with quiz memberships.
 *
 * No `page` param → legacy shape: `{questions: [...]}`.
 * With `page` → server-paginated search:
 *   `?page&pageSize&q&difficulty&quiz` returns `{rows, total, page, pageSize}`
 *   via the search_questions RPC — quiz memberships come back as
 *   quiz_ids/quiz_names arrays computed in-DB (no links round-trip).
 * `export=1` → CSV-export mode: ALL rows matching the filters.
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim() || null;
  const difficulty = (sp.get("difficulty") ?? "").trim() || null;
  const quizId = (sp.get("quiz") ?? "").trim() || null;
  const pageParams = parsePageParams(req);

  // ---- CSV export mode ------------------------------------------------------
  if (sp.get("export") === "1") {
    const collected = await collectAllRpcPages("search_questions", {
      p_search: q,
      p_difficulty: difficulty,
      p_quiz_id: quizId,
    });
    if (collected.rpcAvailable) {
      return Response.json({ rows: collected.rows, total: collected.total, exported: true });
    }
    if (collected.error) return Response.json({ error: collected.error }, { status: 500 });
    try {
      const filtered = filterQuestionsInMemory(await listAllQuestions(), { q, difficulty, quizId });
      return Response.json({ rows: filtered, total: filtered.length, exported: true });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // ---- Legacy mode ----------------------------------------------------------
  if (!pageParams) {
    try {
      return Response.json({ questions: await listAllQuestions() });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // ---- Server-paginated mode ------------------------------------------------
  const { data: rpcRows, error: rpcError } = await supabase.rpc("search_questions", {
    p_search: q,
    p_difficulty: difficulty,
    p_quiz_id: quizId,
    p_page: pageParams.page,
    p_page_size: pageParams.pageSize,
  });
  if (!rpcError && Array.isArray(rpcRows)) {
    const { rows, total } = stripTotalCount(rpcRows as Record<string, unknown>[]);
    return Response.json({ rows, total, ...pageParams });
  }
  if (rpcError && !isMissingRpcError(rpcError.message)) {
    return Response.json({ error: rpcError.message }, { status: 500 });
  }

  // Fallback: RPC not deployed yet — legacy list + in-memory filter + slice.
  try {
    const filtered = filterQuestionsInMemory(await listAllQuestions(), { q, difficulty, quizId });
    const start = (pageParams.page - 1) * pageParams.pageSize;
    return Response.json({
      rows: filtered.slice(start, start + pageParams.pageSize),
      total: filtered.length,
      ...pageParams,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

interface QuestionBody {
  id?: string;
  quiz_ids?: string[];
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
}

/** Validate + normalize a question payload. */
function parseQuestionBody(body: QuestionBody) {
  const quiz_ids = Array.from(
    new Set((Array.isArray(body.quiz_ids) ? body.quiz_ids : []).map((id) => String(id).trim()).filter(Boolean))
  );
  const question_text = String(body.question_text ?? "").trim();
  if (quiz_ids.length === 0) return { error: "Select at least one quiz for this question" } as const;
  if (!question_text) return { error: "Question text is required" } as const;

  const options: (string | null)[] = [];
  for (let i = 1; i <= 8; i++) {
    const v = String((body as Record<string, unknown>)["option_" + i] ?? "").trim();
    options.push(v === "" ? null : v);
  }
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

  return {
    question_body: {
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
    },
    quiz_ids,
  } as const;
}

/** Replace the question's quiz links. */
async function replaceLinks(questionId: string, quizIds: string[]) {
  const { error: delError } = await supabase
    .from("question_quizzes")
    .delete()
    .eq("question_id", questionId);
  if (delError) throw new Error(delError.message);
  if (quizIds.length > 0) {
    const { error: insError } = await supabase
      .from("question_quizzes")
      .insert(quizIds.map((quiz_id) => ({ question_id: questionId, quiz_id })));
    if (insError) throw new Error(insError.message);
  }
}

/** POST /api/questions — add a question (linked to one or more quizzes). */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as QuestionBody;
  const parsed = parseQuestionBody(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase
    .from("questions")
    .insert(parsed.question_body)
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  try {
    await replaceLinks(data.id, parsed.quiz_ids);
    const [question] = await attachQuizLinks([data as unknown as Record<string, unknown>]);
    return Response.json({ question }, { status: 201 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** PUT /api/questions — update a question by id (re-links its quizzes). */
export async function PUT(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as QuestionBody;
  if (!body.id) return Response.json({ error: "id is required" }, { status: 400 });

  const parsed = parseQuestionBody(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase
    .from("questions")
    .update(parsed.question_body)
    .eq("id", body.id)
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  try {
    await replaceLinks(data.id, parsed.quiz_ids);
    const [question] = await attachQuizLinks([data as unknown as Record<string, unknown>]);
    return Response.json({ question });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** DELETE /api/questions — {id} | {ids} | {quiz_id}. */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; ids?: string[]; quiz_id?: string };

  if (body.quiz_id) {
    const { error } = await supabase.from("question_quizzes").delete().eq("quiz_id", body.quiz_id);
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
