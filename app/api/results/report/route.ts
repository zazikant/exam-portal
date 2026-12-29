import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { collectAllRpcPages } from "@/lib/pagination";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 1000; // hard cap per report

/**
 * GET /api/results/report — detailed per-question answer report.
 *
 * Two modes:
 *   ?ids=<uuid>[,<uuid>…] — specific attempts (per-row / selected downloads)
 *   ?q=&email=&quiz=&status= — EVERY attempt matching the current Candidate
 *                           Records filters (looped 1000/page via
 *                           search_attempts, like the CSV export)
 *
 * Returns one row per (attempt × served question) with the chosen option,
 * the correct option and the ✓/✗ outcome, built entirely in-DB by the
 * get_attempt_details RPC (one round trip — the browser never needs the
 * full question bank).
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const sp = new URL(req.url).searchParams;
  const idsParam = sp.get("ids");
  const q = (sp.get("q") ?? "").trim() || null;
  const email = sp.get("email")?.trim().toLowerCase() || null;
  const quizFilter = (sp.get("quiz") ?? "").trim() || null;
  const statusFilter = (sp.get("status") ?? "").trim().toLowerCase() || null;

  let attemptIds: string[];

  if (idsParam !== null) {
    attemptIds = idsParam
      .split(",")
      .map((s) => s.trim())
      .filter((s) => UUID_RE.test(s))
      .slice(0, MAX_IDS);
    if (attemptIds.length === 0)
      return Response.json({ error: "ids must be one or more attempt UUIDs" }, { status: 400 });
  } else {
    // All attempts matching the current filters.
    const collected = await collectAllRpcPages("search_attempts", {
      p_search: q,
      p_email: email,
      p_quiz_id: quizFilter,
      p_status: statusFilter,
    });
    if (!collected.rpcAvailable)
      return Response.json(
        { error: collected.error ?? "search_attempts RPC unavailable" },
        { status: 500 }
      );
    attemptIds = collected.rows.map((r) => String(r.id)).slice(0, MAX_IDS);
  }

  if (attemptIds.length === 0)
    return Response.json({ rows: [], attemptCount: 0, total: 0 });

  const { data: rows, error } = await supabase.rpc("get_attempt_details", {
    p_attempt_ids: attemptIds,
  });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  return Response.json({
    rows: (rows ?? []) as Record<string, unknown>[],
    attemptCount: attemptIds.length,
    total: (rows ?? []).length,
  });
}
