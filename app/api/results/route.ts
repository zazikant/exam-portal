import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";

/** GET /api/results — all candidate attempts, newest first. */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const { data, error } = await supabase
    .from("attempts")
    .select("*")
    .order("started_at", { ascending: false });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ results: data ?? [] });
}

/** DELETE /api/results — {id} or {ids}. */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; ids?: string[] };

  if (body.ids?.length) {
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
