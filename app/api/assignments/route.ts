import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { collectAllRpcPages, isMissingRpcError, parsePageParams, stripTotalCount } from "@/lib/pagination";
import { Assignment } from "@/lib/types";

/**
 * Admin assignment of quizzes to candidate emails.
 *
 * GET    /api/assignments            — all assignments (legacy: quiz info + completed flag)
 * GET    /api/assignments?email=...  — assignments for one email (legacy)
 * GET    /api/assignments?page&pageSize&q[&email] — server-paginated search:
 *         `{rows, total, pending, page, pageSize}` via the search_assignments
 *         RPC (one round-trip; `pending` is the pending count over the whole
 *         search-filtered set, not just the visible page).
 * GET    /api/assignments?export=1[&q&email] — every matching row (CSV export).
 * POST   /api/assignments {email, quiz_ids: [...]} — assign quizzes (duplicates ignored)
 * DELETE /api/assignments {id} | {email, quiz_id} | {email}
 */

/** Legacy path: every assignment (optionally for one email) with quiz info + completed flag. */
async function listAllAssignments(email: string | null): Promise<Assignment[]> {
  let query = supabase
    .from("assignments")
    .select("*, quizzes(quiz_name, total_questions, timer_mode)")
    .order("created_at", { ascending: true });
  if (email) query = query.eq("email", email);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Array<{
    id: string;
    email: string;
    quiz_id: string;
    allow_retake: boolean;
    created_at: string;
    quizzes: { quiz_name: string; total_questions: number; timer_mode: string } | null;
  }>;

  const { data: attempts, error: aErr } = await supabase
    .from("attempts")
    .select("email, quiz_id")
    .not("submitted_at", "is", null);
  if (aErr) throw new Error(aErr.message);

  const done = new Set((attempts ?? []).map((a) => `${a.email}|${a.quiz_id}`));

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    quiz_id: r.quiz_id,
    quiz_name: r.quizzes?.quiz_name ?? "(deleted quiz)",
    total_questions: r.quizzes?.total_questions ?? 0,
    timer_mode: (r.quizzes?.timer_mode ?? "total") as Assignment["timer_mode"],
    completed: done.has(`${r.email}|${r.quiz_id}`),
    allow_retake: Boolean(r.allow_retake),
    created_at: r.created_at,
  }));
}

/** In-memory filter mirroring the search_assignments RPC semantics. */
function filterAssignmentsInMemory(
  all: Assignment[],
  filters: { q: string | null; email: string | null; quizId: string | null; status: string | null }
): Assignment[] {
  const needle = filters.q?.toLowerCase() ?? null;
  return all.filter((r) => {
    if (filters.email && r.email !== filters.email) return false;
    if (filters.quizId && r.quiz_id !== filters.quizId) return false;
    if (filters.status === "pending" && r.completed) return false;
    if (filters.status === "completed" && !r.completed) return false;
    if (!needle) return true;
    return r.email.toLowerCase().includes(needle) || r.quiz_name.toLowerCase().includes(needle);
  });
}

export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const sp = new URL(req.url).searchParams;
  const email = sp.get("email")?.trim().toLowerCase() || null;
  const q = (sp.get("q") ?? "").trim() || null;
  const quizFilter = (sp.get("quiz") ?? "").trim() || null;
  const statusFilter = (sp.get("status") ?? "").trim().toLowerCase() || null; // pending | completed
  const pageParams = parsePageParams(req);
  const filterArgs = { p_quiz_id: quizFilter, p_status: statusFilter };

  // ---- CSV export mode ------------------------------------------------------
  if (sp.get("export") === "1") {
    const collected = await collectAllRpcPages("search_assignments", {
      p_search: q,
      p_email: email,
      ...filterArgs,
    });
    if (collected.rpcAvailable) {
      return Response.json({ rows: collected.rows, total: collected.total, exported: true });
    }
    if (collected.error) return Response.json({ error: collected.error }, { status: 500 });
    try {
      const filtered = filterAssignmentsInMemory(await listAllAssignments(email), {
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
      return Response.json({ assignments: await listAllAssignments(email) });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // ---- Server-paginated mode ------------------------------------------------
  const { data: rpcRows, error: rpcError } = await supabase.rpc("search_assignments", {
    p_search: q,
    p_email: email,
    ...filterArgs,
    p_page: pageParams.page,
    p_page_size: pageParams.pageSize,
  });
  if (!rpcError && Array.isArray(rpcRows)) {
    const { rows, total } = stripTotalCount(rpcRows as Record<string, unknown>[]);
    const pending =
      rpcRows.length > 0 ? Number((rpcRows[0] as Record<string, unknown>)._pending_count ?? 0) : 0;
    // Deleted quizzes: the RPC returns NULL quiz fields — map to legacy values.
    for (const r of rows) {
      if (r.quiz_name == null) r.quiz_name = "(deleted quiz)";
      if (r.total_questions == null) r.total_questions = 0;
      if (r.timer_mode == null) r.timer_mode = "total";
    }
    return Response.json({ rows, total, pending, ...pageParams });
  }
  if (rpcError && !isMissingRpcError(rpcError.message)) {
    return Response.json({ error: rpcError.message }, { status: 500 });
  }

  // Fallback: RPC not deployed yet — legacy list + in-memory filter + slice.
  try {
    const filtered = filterAssignmentsInMemory(await listAllAssignments(email), {
      q,
      email,
      quizId: quizFilter,
      status: statusFilter,
    });
    const pending = filtered.filter((r) => !r.completed).length;
    const start = (pageParams.page - 1) * pageParams.pageSize;
    return Response.json({
      rows: filtered.slice(start, start + pageParams.pageSize),
      total: filtered.length,
      pending,
      ...pageParams,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** POST — assign one or more quizzes to a candidate email. */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { email?: string; quiz_ids?: string[] };
  const email = String(body.email ?? "").trim().toLowerCase();
  const quiz_ids = Array.isArray(body.quiz_ids) ? body.quiz_ids.filter(Boolean) : [];

  if (!email) return Response.json({ error: "Candidate email is required" }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return Response.json({ error: "A valid email is required" }, { status: 400 });
  if (quiz_ids.length === 0)
    return Response.json({ error: "Select at least one quiz to assign" }, { status: 400 });

  const inserts = quiz_ids.map((quiz_id) => ({ email, quiz_id }));

  // Duplicates (email, quiz_id) are ignored — re-assigning is a no-op…
  const { data, error } = await supabase
    .from("assignments")
    .upsert(inserts, { ignoreDuplicates: true, onConflict: "email,quiz_id" })
    .select();
  if (error) return Response.json({ error: error.message }, { status: 500 });

  // …BUT if the candidate already completed any of these quizzes, re-assigning
  // marks them eligible to retake it (earlier attempts stay in the records).
  const { data: completed, error: cErr } = await supabase
    .from("attempts")
    .select("quiz_id")
    .eq("email", email)
    .not("submitted_at", "is", null)
    .in("quiz_id", quiz_ids);
  if (cErr) return Response.json({ error: cErr.message }, { status: 500 });
  const completedIds = Array.from(new Set((completed ?? []).map((a) => a.quiz_id)));
  if (completedIds.length > 0) {
    const { error: rErr } = await supabase
      .from("assignments")
      .update({ allow_retake: true })
      .eq("email", email)
      .in("quiz_id", completedIds);
    if (rErr) return Response.json({ error: rErr.message }, { status: 500 });
  }

  // Manual assignment clears any "unassigned default quiz" revocation for
  // these pairs — the admin explicitly wants them assigned again.
  const { error: revErr } = await supabase
    .from("assignment_revocations")
    .delete()
    .eq("email", email)
    .in("quiz_id", quiz_ids);
  if (revErr) return Response.json({ error: revErr.message }, { status: 500 });

  return Response.json({ assigned: data?.length ?? 0, retake_enabled: completedIds.length }, { status: 201 });
}

/**
 * PATCH /api/assignments — toggle retake eligibility.
 *
 * Body (allow_retake boolean required in every shape):
 *   {id}                                  — one assignment by id
 *   {ids: [...]}                          — many assignments by id (bulk select)
 *   {email, quiz_id}                      — one assignment by pair (Candidate Records row)
 *   {pairs: [{email, quiz_id}, ...]}      — many by pair (Candidate Records bulk select)
 */
export async function PATCH(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as {
    id?: string;
    ids?: string[];
    email?: string;
    quiz_id?: string;
    pairs?: { email?: string; quiz_id?: string }[];
    allow_retake?: boolean;
  };
  if (typeof body.allow_retake !== "boolean")
    return Response.json({ error: "allow_retake (boolean) is required" }, { status: 400 });

  const email = body.email?.trim().toLowerCase();

  // Bulk by assignment ids (Quiz Assignments table, checkbox selection).
  if (Array.isArray(body.ids) && body.ids.length > 0) {
    const { data, error } = await supabase
      .from("assignments")
      .update({ allow_retake: body.allow_retake })
      .in("id", body.ids)
      .select("id");
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ updated: (data ?? []).length });
  }

  // One assignment by (email, quiz_id) — e.g. the Candidate Records row
  // button for a submitted attempt.
  if (email && body.quiz_id) {
    const { data, error } = await supabase
      .from("assignments")
      .update({ allow_retake: body.allow_retake })
      .eq("email", email)
      .eq("quiz_id", body.quiz_id)
      .select()
      .single();
    if (error)
      return Response.json(
        { error: error.code === "PGRST116" ? "No assignment found for this email + quiz" : error.message },
        { status: error.code === "PGRST116" ? 404 : 500 }
      );
    return Response.json({ assignment: data });
  }

  // Bulk by (email, quiz_id) pairs — Candidate Records checkbox selection
  // over submitted attempts. Unknown pairs are skipped and reported.
  if (Array.isArray(body.pairs) && body.pairs.length > 0) {
    let updated = 0;
    const notFound: string[] = [];
    for (const pair of body.pairs) {
      const pairEmail = pair.email?.trim().toLowerCase();
      if (!pairEmail || !pair.quiz_id) continue;
      const { data, error } = await supabase
        .from("assignments")
        .update({ allow_retake: body.allow_retake })
        .eq("email", pairEmail)
        .eq("quiz_id", pair.quiz_id)
        .select("id");
      if (error) return Response.json({ error: error.message }, { status: 500 });
      if ((data ?? []).length > 0) updated++;
      else notFound.push(`${pairEmail} · ${pair.quiz_id}`);
    }
    return Response.json({ updated, notFound });
  }

  // Single by id (original shape).
  if (body.id) {
    const { data, error } = await supabase
      .from("assignments")
      .update({ allow_retake: body.allow_retake })
      .eq("id", body.id)
      .select()
      .single();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ assignment: data });
  }
  return Response.json(
    { error: "id, ids, email + quiz_id, or pairs is required" },
    { status: 400 }
  );
}

/**
 * For every (email, quiz_id) pair being unassigned, record a revocation when
 * the quiz is a Default Quiz — so sync_default_assignments never re-adds it.
 * Manual re-assignment (POST) deletes the revocation again.
 */
async function revokeDefaultPairs(pairs: { email: string; quiz_id: string }[]) {
  if (pairs.length === 0) return;
  const quizIds = Array.from(new Set(pairs.map((p) => p.quiz_id)));
  const { data: defaults, error } = await supabase
    .from("quizzes")
    .select("id")
    .eq("is_default", true)
    .in("id", quizIds);
  if (error) throw new Error(error.message);
  const defaultIds = new Set((defaults ?? []).map((d) => d.id));
  const revocations = pairs
    .filter((p) => defaultIds.has(p.quiz_id))
    .map((p) => ({ email: p.email, quiz_id: p.quiz_id }));
  if (revocations.length === 0) return;
  const { error: rErr } = await supabase
    .from("assignment_revocations")
    .upsert(revocations, { onConflict: "email,quiz_id", ignoreDuplicates: true });
  if (rErr) throw new Error(rErr.message);
}

/**
 * Delete the candidate's OPEN (non-submitted) attempts for the unassigned
 * pairs — an unassigned quiz can no longer be continued, so in-progress /
 * terminated attempts for it would be dead rows in Candidate Records.
 * Submitted records are kept (history). Returns the number removed.
 */
async function deleteOpenAttempts(pairs: { email: string; quiz_id: string }[]): Promise<number> {
  let removed = 0;
  for (const p of pairs) {
    const { data: deleted, error } = await supabase
      .from("attempts")
      .delete()
      .eq("email", p.email)
      .eq("quiz_id", p.quiz_id)
      .is("submitted_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    removed += (deleted ?? []).length;
  }
  return removed;
}

/**
 * DELETE — {ids} | {id} | {email, quiz_id} | {email}.
 * Unassigning a Default Quiz records a revocation for that email so the
 * auto-assign doesn't silently re-add it. The candidate's OPEN exams
 * (in-progress / terminated) for the unassigned quiz are deleted too — they
 * can no longer be continued; submitted records are kept.
 */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; ids?: string[]; email?: string; quiz_id?: string };
  const email = body.email?.trim().toLowerCase();

  if (Array.isArray(body.ids) && body.ids.length > 0) {
    // Fetch the rows first so we know which (email, quiz) pairs are revoked
    // and which open attempts to remove.
    const { data: rows, error: fErr } = await supabase
      .from("assignments")
      .select("email, quiz_id")
      .in("id", body.ids);
    if (fErr) return Response.json({ error: fErr.message }, { status: 500 });
    const { error } = await supabase.from("assignments").delete().in("id", body.ids);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    try {
      const pairs = (rows ?? []) as { email: string; quiz_id: string }[];
      await revokeDefaultPairs(pairs);
      const attemptsRemoved = await deleteOpenAttempts(pairs);
      return Response.json({ deleted: body.ids.length, attempts_removed: attemptsRemoved });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }
  if (body.id) {
    const { data: row } = await supabase
      .from("assignments")
      .select("email, quiz_id")
      .eq("id", body.id)
      .maybeSingle();
    const { error } = await supabase.from("assignments").delete().eq("id", body.id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (row) {
      try {
        const pair = row as { email: string; quiz_id: string };
        await revokeDefaultPairs([pair]);
        const attemptsRemoved = await deleteOpenAttempts([pair]);
        return Response.json({ deleted: true, attempts_removed: attemptsRemoved });
      } catch (e) {
        return Response.json({ error: (e as Error).message }, { status: 500 });
      }
    }
    return Response.json({ deleted: true, attempts_removed: 0 });
  }
  if (email && body.quiz_id) {
    const { error } = await supabase
      .from("assignments")
      .delete()
      .eq("email", email)
      .eq("quiz_id", body.quiz_id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    try {
      const pair = { email, quiz_id: body.quiz_id };
      await revokeDefaultPairs([pair]);
      const attemptsRemoved = await deleteOpenAttempts([pair]);
      return Response.json({ deleted: true, attempts_removed: attemptsRemoved });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }
  if (email) {
    // Unassign everything for the email — revoke the default quizzes that
    // were actually assigned (so they don't auto-come back) and remove the
    // candidate's OPEN exams for those quizzes (submitted records are kept).
    const { data: rows, error: fErr } = await supabase
      .from("assignments")
      .select("email, quiz_id")
      .eq("email", email);
    if (fErr) return Response.json({ error: fErr.message }, { status: 500 });
    const { error } = await supabase.from("assignments").delete().eq("email", email);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    try {
      const pairs = (rows ?? []) as { email: string; quiz_id: string }[];
      await revokeDefaultPairs(pairs);
      const attemptsRemoved = await deleteOpenAttempts(pairs);
      return Response.json({ deleted: true, attempts_removed: attemptsRemoved });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }
  return Response.json({ error: "ids, id, email, or email + quiz_id is required" }, { status: 400 });
}
