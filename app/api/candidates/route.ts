import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { fetchAll } from "@/lib/fetchAll";
import { collectAllRpcPages, isMissingRpcError, parsePageParams, stripTotalCount } from "@/lib/pagination";
import type { Candidate } from "@/lib/types";

/**
 * GET /api/candidates — the admin-managed candidate directory.
 *
 * No `page` param → legacy shape: all candidates as `{candidates: [...]}`.
 * With `page` → server-paginated search: `?page&pageSize&q` returns
 *   `{rows, total, page, pageSize}` via the search_candidates RPC
 *   (one round-trip: ILIKE filter + LIMIT/OFFSET + count(*) OVER() total).
 * `export=1` → CSV-export mode: ALL rows matching `q` (looped 1000/page).
 *
 * Falls back to fetchAll + in-memory filter when the RPC isn't deployed.
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim() || null;
  const quizFilter = (sp.get("quiz") ?? "").trim() || null;
  const unassigned = sp.get("unassigned") === "1";
  const pageParams = parsePageParams(req);
  // Filter args shared by the paginated + export paths.
  const filterArgs = { p_quiz_id: quizFilter, p_unassigned: unassigned || null };

  // ---- CSV export mode: every row matching the search + filters -----------
  if (sp.get("export") === "1") {
    const collected = await collectAllRpcPages("search_candidates", {
      p_search: q,
      ...filterArgs,
    });
    if (collected.rpcAvailable) {
      return Response.json({ rows: collected.rows, total: collected.total, exported: true });
    }
    if (collected.error) return Response.json({ error: collected.error }, { status: 500 });
    // Fallback: fetch-all + in-memory filter (mirrors search_candidates).
    const { all, filtered } = await filterCandidatesFallback(q, quizFilter, unassigned);
    void all;
    return Response.json({ rows: filtered, total: filtered.length, exported: true });
  }

  // ---- Legacy mode: bare array of everything -------------------------------
  if (!pageParams) {
    const { data, error } = await supabase
      .from("candidates")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ candidates: data ?? [] });
  }

  // ---- Server-paginated mode ------------------------------------------------
  const { data: rpcRows, error: rpcError } = await supabase.rpc("search_candidates", {
    p_search: q,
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
    const { filtered } = await filterCandidatesFallback(q, quizFilter, unassigned);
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

/** Fallback path: fetch-all + in-memory search + assignment filters. */
async function filterCandidatesFallback(
  q: string | null,
  quizFilter: string | null,
  unassigned: boolean
): Promise<{ all: Candidate[]; filtered: Candidate[] }> {
  const all = await fetchAll<Candidate>(
    "candidates",
    [{ column: "created_at", ascending: false, nullsFirst: false }, { column: "id" }]
  );
  const { data: links } = await supabase.from("assignments").select("email, quiz_id");
  const assignedEmails = new Set((links ?? []).map((l) => l.email));
  const quizEmails =
    quizFilter != null
      ? new Set((links ?? []).filter((l) => l.quiz_id === quizFilter).map((l) => l.email))
      : null;
  const needle = q?.toLowerCase() ?? null;
  const filtered = all.filter((r) => {
    if (quizEmails != null && !quizEmails.has(r.email)) return false;
    if (unassigned && assignedEmails.has(r.email)) return false;
    if (!needle) return true;
    return [r.name, r.email, r.phone ?? ""].join(" ").toLowerCase().includes(needle);
  });
  return { all, filtered };
}

interface CandidateBody {
  id?: string;
  name?: string;
  email?: string;
  phone?: string;
}

function parseBody(body: CandidateBody) {
  const name = String(body.name ?? "").trim();
  const email = String(body.email ?? "").trim().toLowerCase();
  const phone = String(body.phone ?? "").trim();
  if (!name) return { error: "Name is required" } as const;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { error: "A valid email is required" } as const;
  return { name, email, phone: phone || null } as const;
}

/** POST /api/candidates — add a candidate. */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const parsed = parseBody(await req.json());
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase.from("candidates").insert(parsed).select().single();
  if (error)
    return Response.json(
      { error: error.message.includes("duplicate") || error.code === "23505"
          ? `A candidate with email ${parsed.email} already exists`
          : error.message },
      { status: 400 }
    );
  return Response.json({ candidate: data }, { status: 201 });
}

/** PUT /api/candidates — update a candidate by id. */
export async function PUT(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as CandidateBody;
  if (!body.id) return Response.json({ error: "id is required" }, { status: 400 });

  const parsed = parseBody(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase
    .from("candidates")
    .update({ ...parsed, updated_at: new Date().toISOString() })
    .eq("id", body.id)
    .select()
    .single();
  if (error)
    return Response.json(
      { error: error.code === "23505"
          ? `A candidate with email ${parsed.email} already exists`
          : error.message },
      { status: 400 }
    );
  return Response.json({ candidate: data });
}

/**
 * DELETE /api/candidates — {id} or {ids}. Assignments and default-quiz
 * revocations for the deleted candidates' emails are removed so the email no
 * longer matches anything. Result records (attempts) are kept.
 */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; ids?: string[]; email?: string; cascade?: boolean };

  const ids =
    Array.isArray(body.ids) && body.ids.length > 0
      ? body.ids
      : typeof body.id === "string" && body.id
        ? [body.id]
        : [];
  if (ids.length === 0) return Response.json({ error: "id or ids is required" }, { status: 400 });

  // Resolve emails first (bulk delete unassigns everything for them too).
  const { data: rows, error: fErr } = await supabase
    .from("candidates")
    .select("id, email")
    .in("id", ids);
  if (fErr) return Response.json({ error: fErr.message }, { status: 500 });
  const emails = Array.from(new Set((rows ?? []).map((r) => r.email).filter(Boolean))) as string[];
  const foundIds = (rows ?? []).map((r) => r.id);
  if (foundIds.length === 0) return Response.json({ deleted: 0, notFound: ids });

  if (emails.length > 0) {
    const { error: aErr } = await supabase.from("assignments").delete().in("email", emails);
    if (aErr) return Response.json({ error: aErr.message }, { status: 500 });
    // Remove default-quiz revocations too — deleting the candidate is a
    // reset, so a re-registered same email gets defaults fresh.
    const { error: rErr } = await supabase.from("assignment_revocations").delete().in("email", emails);
    if (rErr) return Response.json({ error: rErr.message }, { status: 500 });
    // Their OPEN exams (in-progress / terminated) are dead without an
    // account — remove them; submitted result records are kept.
    const { data: openRemoved, error: oErr } = await supabase
      .from("attempts")
      .delete()
      .in("email", emails)
      .is("submitted_at", null)
      .select("id");
    if (oErr) return Response.json({ error: oErr.message }, { status: 500 });
    void openRemoved;
  }

  const { error } = await supabase.from("candidates").delete().in("id", foundIds);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ deleted: foundIds.length, notFound: ids.filter((i) => !foundIds.includes(i)) });
}
