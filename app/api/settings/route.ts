import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { AppSettings } from "@/lib/types";

/** GET /api/settings — global difficulty timings (seconds per question). */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const { data, error } = await supabase.from("app_settings").select("*").eq("id", 1).maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data) return Response.json({ error: "Settings row missing" }, { status: 500 });
  return Response.json({ settings: data as AppSettings });
}

/** PUT /api/settings — update Easy / Medium / Hard seconds. */
export async function PUT(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as Partial<AppSettings>;

  const fields = [
    ["easy_seconds", body.easy_seconds],
    ["medium_seconds", body.medium_seconds],
    ["hard_seconds", body.hard_seconds],
  ] as const;
  const update: Record<string, number> = {};
  for (const [name, value] of fields) {
    if (value === undefined || value === null) continue;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 5 || n > 3600)
      return Response.json(
        { error: `${name} must be a whole number of seconds between 5 and 3600` },
        { status: 400 }
      );
    update[name] = n;
  }
  if (Object.keys(update).length === 0)
    return Response.json({ error: "Nothing to update" }, { status: 400 });

  const { data, error } = await supabase
    .from("app_settings")
    .update({ ...update, updated_at: new Date().toISOString() })
    .eq("id", 1)
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ settings: data as AppSettings });
}
