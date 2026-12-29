import type { NextRequest } from "next/server";
import { supabase } from "./supabase";

/**
 * Shared helpers for the server-paginated GET routes (the pattern ported
 * from csv-chat-vercel: RPC-first, fetch-all+filter fallback).
 *
 * A route is in "paginated mode" when the request carries a `page` param
 * (optionally `pageSize`, `q` and route-specific filters). Without `page`
 * the route keeps its legacy bare-array shape so existing consumers
 * (modals, dropdowns) keep working.
 */

export interface PageParams {
  page: number;
  pageSize: number;
}

/** Parse ?page&pageSize (clamped). Returns null when `page` is absent → legacy mode. */
export function parsePageParams(req: NextRequest): PageParams | null {
  const sp = new URL(req.url).searchParams;
  if (sp.get("page") === null && sp.get("export") !== "1") return null;
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(sp.get("pageSize") ?? "25", 10) || 25));
  return { page, pageSize };
}

/**
 * True when the error means "the search RPC (or a column it uses) isn't
 * deployed on this database yet" — in that case the route falls back to the
 * fetch-all + in-memory filter path instead of failing.
 */
export function isMissingRpcError(msg: string): boolean {
  return /function .* does not exist|schema .* does not exist|column .* does not exist|relation .* does not exist/i.test(msg);
}

/** Split RPC rows into clean rows + the count(*) OVER() window total. */
export function stripTotalCount<T extends Record<string, unknown>>(
  rpcRows: T[]
): { rows: Record<string, unknown>[]; total: number } {
  const total =
    rpcRows.length > 0 ? Number((rpcRows[0] as Record<string, unknown>)._total_count ?? 0) : 0;
  const rows = rpcRows.map((r) => {
    const { _total_count: _ignored, ...rest } = r as Record<string, unknown>;
    void _ignored;
    return rest;
  });
  return { rows, total: total || rows.length };
}

const EXPORT_PAGE_SIZE = 1000;
const EXPORT_MAX_PAGES = 200; // hard cap: 200 × 1000 = 200k rows

/**
 * CSV-export mode: collect EVERY row matching the filters by looping the
 * search RPC 1000 rows at a time (each page carries the same _total_count
 * window value, so we know when to stop).
 */
export async function collectAllRpcPages(
  fnName: string,
  baseArgs: Record<string, unknown>
): Promise<{ rows: Record<string, unknown>[]; total: number; rpcAvailable: boolean; error?: string }> {
  const allRows: Record<string, unknown>[] = [];
  let total = 0;
  for (let pageNum = 1; pageNum <= EXPORT_MAX_PAGES; pageNum++) {
    const { data: rpcRows, error: rpcError } = await supabase.rpc(fnName, {
      ...baseArgs,
      p_page: pageNum,
      p_page_size: EXPORT_PAGE_SIZE,
    });
    if (rpcError || !Array.isArray(rpcRows)) {
      const message = rpcError?.message ?? "unexpected RPC response";
      if (!isMissingRpcError(message)) return { rows: [], total: 0, rpcAvailable: false, error: message };
      return { rows: [], total: 0, rpcAvailable: false };
    }
    if (rpcRows.length > 0) {
      total = Number((rpcRows[0] as Record<string, unknown>)._total_count ?? 0);
    }
    for (const r of rpcRows as Record<string, unknown>[]) {
      const { _total_count: _ignored, ...rest } = r;
      void _ignored;
      allRows.push(rest);
    }
    if (allRows.length >= total || rpcRows.length < EXPORT_PAGE_SIZE) break;
  }
  return { rows: allRows, total, rpcAvailable: true };
}
