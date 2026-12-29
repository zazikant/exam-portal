import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { collectAllRpcPages, isMissingRpcError, parsePageParams, stripTotalCount } from "@/lib/pagination";
import type { Quiz } from "@/lib/types";

/** Quiz row with the live question count merged in. */
interface QuizWithCount extends Quiz {
  question_count: number;
}

/** Legacy path: every quiz + every question_quizzes link, counts merged in JS. */
async function listAllQuizzes(): Promise<QuizWithCount[]> {
  const { data: quizzes, error } = await supabase
    .from("quizzes")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);

  const { data: links, error: qErr } = await supabase.from("question_quizzes").select("quiz_id");
  if (qErr) throw new Error(qErr.message);

  const counts = new Map<string, number>();
  for (const l of links ?? []) {
    counts.set(l.quiz_id, (counts.get(l.quiz_id) ?? 0) + 1);
  }
  return (quizzes ?? []).map((q) => ({ ...q, question_count: counts.get(q.id) ?? 0 }));
}

/**
 * GET /api/quizzes — the quiz library with live question counts.
 *
 * No `page` param → legacy shape: `{quizzes: [...]}` (used by the modals and
 * filter dropdowns that need the full list).
 * With `page` → server-paginated search: `?page&pageSize&q` returns
 *   `{rows, total, page, pageSize}` via the search_quizzes RPC — the count
 *   is computed in-DB, so the links round-trip disappears too.
 * `export=1` → CSV-export mode: ALL rows matching `q`.
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim() || null;
  const pageParams = parsePageParams(req);

  // ---- CSV export mode ------------------------------------------------------
  if (sp.get("export") === "1") {
    const collected = await collectAllRpcPages("search_quizzes", { p_search: q });
    if (collected.rpcAvailable) {
      return Response.json({ rows: collected.rows, total: collected.total, exported: true });
    }
    if (collected.error) return Response.json({ error: collected.error }, { status: 500 });
    try {
      const all = await listAllQuizzes();
      const needle = q?.toLowerCase() ?? null;
      const filtered = needle
        ? all.filter((z) => z.quiz_name.toLowerCase().includes(needle))
        : all;
      return Response.json({ rows: filtered, total: filtered.length, exported: true });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // ---- Legacy mode ----------------------------------------------------------
  if (!pageParams) {
    try {
      return Response.json({ quizzes: await listAllQuizzes() });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // ---- Server-paginated mode ------------------------------------------------
  const { data: rpcRows, error: rpcError } = await supabase.rpc("search_quizzes", {
    p_search: q,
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
    const all = await listAllQuizzes();
    const needle = q?.toLowerCase() ?? null;
    const filtered = needle
      ? all.filter((z) => z.quiz_name.toLowerCase().includes(needle))
      : all;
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

interface QuizBody {
  id?: string;
  quiz_name?: string;
  total_questions?: number | string;
  passing_percent?: number | string;
  timer_mode?: string;
  select_random?: boolean;
  is_default?: boolean;
}

function parseQuizBody(body: QuizBody) {
  const quiz_name = String(body.quiz_name ?? "").trim();
  const total_questions = Number(body.total_questions);
  const passing_percent = Number(body.passing_percent);
  const timer_mode = body.timer_mode === "per_question" ? "per_question" : "total";
  const select_random = body.select_random !== false; // default true
  // undefined = "not provided" → PUT keeps the stored default flag untouched.
  const is_default = typeof body.is_default === "boolean" ? body.is_default : undefined;

  if (!quiz_name) return { error: "Quiz Name is required" } as const;
  if (
    !Number.isInteger(total_questions) ||
    total_questions < 1 ||
    total_questions > 500
  )
    return { error: "Total Questions must be a whole number between 1 and 500" } as const;
  if (!Number.isInteger(passing_percent) || passing_percent < 0 || passing_percent > 100)
    return { error: "Passing Percentage must be a whole number between 0 and 100" } as const;

  return { quiz_name, total_questions, passing_percent, timer_mode, select_random, is_default } as const;
}

/** POST /api/quizzes — create a quiz. */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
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
      is_default: parsed.is_default ?? false,
    })
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ quiz: { ...data, question_count: 0 } }, { status: 201 });
}

/** PUT /api/quizzes — update a quiz by id. */
export async function PUT(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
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
      // Only touch the default flag when the caller explicitly sent it —
      // the edit modal doesn't, so editing never resets "Default Quiz".
      ...(parsed.is_default !== undefined ? { is_default: parsed.is_default } : {}),
    })
    .eq("id", body.id)
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ quiz: data });
}

/**
 * PATCH /api/quizzes — {id, is_default} toggles the Default Quiz flag.
 * Default quizzes are auto-assigned to every candidate (on register / login /
 * viewing their exams) unless explicitly unassigned for that email.
 */
export async function PATCH(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; is_default?: boolean };
  if (!body.id) return Response.json({ error: "id is required" }, { status: 400 });
  if (typeof body.is_default !== "boolean")
    return Response.json({ error: "is_default (boolean) is required" }, { status: 400 });

  const { data, error } = await supabase
    .from("quizzes")
    .update({ is_default: body.is_default, updated_at: new Date().toISOString() })
    .eq("id", body.id)
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ quiz: data });
}

/** Delete orphaned questions (no quiz memberships left after a cascade). */
async function deleteOrphanedQuestions(): Promise<number> {
  const { data: linked, error: lErr } = await supabase
    .from("question_quizzes")
    .select("question_id");
  if (lErr) throw new Error(lErr.message);
  const { data: allQuestions, error: qErr } = await supabase.from("questions").select("id");
  if (qErr) throw new Error(qErr.message);
  const linkedIds = new Set((linked ?? []).map((l) => l.question_id));
  const orphans = (allQuestions ?? []).filter((q) => !linkedIds.has(q.id)).map((q) => q.id);
  if (orphans.length > 0) {
    const { error: oErr } = await supabase.from("questions").delete().in("id", orphans);
    if (oErr) throw new Error(oErr.message);
  }
  return orphans.length;
}

/**
 * DELETE /api/quizzes — {id} or {ids}. Questions that only belonged to the
 * deleted quiz(es) (no remaining memberships) are removed too; shared
 * questions survive. Assignment revocations cascade via FK.
 */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; ids?: string[] };

  if (Array.isArray(body.ids) && body.ids.length > 0) {
    const { error } = await supabase.from("quizzes").delete().in("id", body.ids);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    try {
      const removed = await deleteOrphanedQuestions();
      return Response.json({ deleted: body.ids.length, questions_removed: removed });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }
  if (body.id) {
    const { error } = await supabase.from("quizzes").delete().eq("id", body.id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    try {
      const removed = await deleteOrphanedQuestions();
      return Response.json({ deleted: true, questions_removed: removed });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }
  return Response.json({ error: "id or ids is required" }, { status: 400 });
}
