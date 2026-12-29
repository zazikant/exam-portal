import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { fetchAll } from "@/lib/fetchAll";
import { collectAllRpcPages, isMissingRpcError, parsePageParams, stripTotalCount } from "@/lib/pagination";
import { Attempt } from "@/lib/types";

/**
 * GET /api/results — candidate attempt records.
 *
 * No `page` param → legacy shape: all attempts as `{results: [...]}`.
 * With `page` → server-paginated search: `?page&pageSize&q[&email][&quiz][&status]`
 *   returns `{rows, total, page, pageSize}` via the search_attempts RPC
 *   (status filter: in_progress | terminated | passed | failed).
 * `export=1` → CSV-export mode: ALL rows matching the filters (the UI's CSV
 *   download loops this 1000 rows at a time so the file matches the total).
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim() || null;
  const email = sp.get("email")?.trim().toLowerCase() || null;
  const quizFilter = (sp.get("quiz") ?? "").trim() || null;
  const statusFilter = (sp.get("status") ?? "").trim().toLowerCase() || null;
  const pageParams = parsePageParams(req);
  const filterArgs = { p_quiz_id: quizFilter, p_status: statusFilter };

  // ---- CSV export mode ------------------------------------------------------
  if (sp.get("export") === "1") {
    const collected = await collectAllRpcPages("search_attempts", {
      p_search: q,
      p_email: email,
      ...filterArgs,
    });
    if (collected.rpcAvailable) {
      return Response.json({ rows: collected.rows, total: collected.total, exported: true });
    }
    if (collected.error) return Response.json({ error: collected.error }, { status: 500 });
    try {
      const filtered = filterAttemptsInMemory(await listAllAttempts(), {
        q,
        email,
        quizId: quizFilter,
        status: statusFilter,
      });
      return Response.json({ rows: filtered, total: filtered.length, exported: true });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // ---- Legacy mode ----------------------------------------------------------
  if (!pageParams) {
    try {
      return Response.json({ results: await listAllAttempts() });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // ---- Server-paginated mode ------------------------------------------------
  const { data: rpcRows, error: rpcError } = await supabase.rpc("search_attempts", {
    p_search: q,
    p_email: email,
    ...filterArgs,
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

  // Fallback: RPC not deployed yet — fetch-all + in-memory filter + slice.
  try {
    const filtered = filterAttemptsInMemory(await listAllAttempts(), {
      q,
      email,
      quizId: quizFilter,
      status: statusFilter,
    });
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

/** Legacy path: every attempt, newest first. */
async function listAllAttempts(): Promise<Attempt[]> {
  return fetchAll<Attempt>("attempts", [
    { column: "started_at", ascending: false, nullsFirst: false },
    { column: "id" },
  ]);
}

/** In-memory filter mirroring the search_attempts RPC semantics. */
function filterAttemptsInMemory(
  all: Attempt[],
  filters: {
    q: string | null;
    email: string | null;
    quizId: string | null;
    status: string | null; // in_progress | terminated | passed | failed
  }
): Attempt[] {
  const needle = filters.q?.toLowerCase() ?? null;
  return all.filter((r) => {
    if (filters.email && r.email !== filters.email) return false;
    if (filters.quizId && r.quiz_id !== filters.quizId) return false;
    const graded = Boolean(r.submitted_at);
    if (filters.status === "in_progress" && (graded || r.status !== "in_progress")) return false;
    if (filters.status === "terminated" && (graded || r.status !== "terminated")) return false;
    if (filters.status === "passed" && (!graded || !r.passed)) return false;
    if (filters.status === "failed" && (!graded || r.passed)) return false;
    if (!needle) return true;
    return [r.candidate_name, r.email, r.phone ?? "", r.quiz_name]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });
}

/** PATCH /api/results — {id, resume: true} resumes a TERMINATED exam.
 *
 * The candidate continues from the termination snapshot: their answers so
 * far, the question they were on, and the remaining time as of termination
 * (the clock is paused while terminated). */
export async function PATCH(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; resume?: boolean };

  if (!body.id || body.resume !== true)
    return Response.json({ error: "id and resume: true are required" }, { status: 400 });

  const { data: attempt, error } = await supabase
    .from("attempts")
    .select("id, status, email, quiz_name")
    .eq("id", body.id)
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!attempt) return Response.json({ error: "Attempt not found" }, { status: 404 });
  if (attempt.status !== "terminated")
    return Response.json(
      { error: "Only terminated exams can be resumed (this one is " + (attempt.status ?? "in_progress") + ")" },
      { status: 400 }
    );

  const { data: updated, error: updateError } = await supabase
    .from("attempts")
    .update({ status: "in_progress", resumed_at: new Date().toISOString() })
    .eq("id", body.id)
    .select()
    .single();
  if (updateError) return Response.json({ error: updateError.message }, { status: 500 });
  return Response.json({ attempt: updated, resumed: true });
}

/** DELETE /api/results — {id} or {ids}. */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; ids?: string[] };

  if (Array.isArray(body.ids) && body.ids.length > 0) {
    const { error } = await supabase.from("attempts").delete().in("id", body.ids);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: body.ids.length });
  }
  if (body.id) {
    const { error } = await supabase.from("attempts").delete().eq("id", body.id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: true });
  }
  return Response.json({ error: "id or ids is required" }, { status: 400 });
}
