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
 * With `page` → server-paginated search: `?page&pageSize&q[&email]` returns
 *   `{rows, total, page, pageSize}` via the search_attempts RPC.
 * `export=1` → CSV-export mode: ALL rows matching the filters (the UI's CSV
 *   download loops this 1000 rows at a time so the file matches the total).
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim() || null;
  const email = sp.get("email")?.trim().toLowerCase() || null;
  const pageParams = parsePageParams(req);

  // ---- CSV export mode ------------------------------------------------------
  if (sp.get("export") === "1") {
    const collected = await collectAllRpcPages("search_attempts", {
      p_search: q,
      p_email: email,
    });
    if (collected.rpcAvailable) {
      return Response.json({ rows: collected.rows, total: collected.total, exported: true });
    }
    if (collected.error) return Response.json({ error: collected.error }, { status: 500 });
    try {
      const filtered = filterAttemptsInMemory(await listAllAttempts(), { q, email });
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
    const filtered = filterAttemptsInMemory(await listAllAttempts(), { q, email });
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
  filters: { q: string | null; email: string | null }
): Attempt[] {
  const needle = filters.q?.toLowerCase() ?? null;
  return all.filter((r) => {
    if (filters.email && r.email !== filters.email) return false;
    if (!needle) return true;
    return [r.candidate_name, r.email, r.phone ?? "", r.quiz_name]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });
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
