import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";

/** GET /api/candidates — the admin-managed candidate directory. */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const { data, error } = await supabase
    .from("candidates")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ candidates: data ?? [] });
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

/** DELETE /api/candidates — {id}. Optionally cascade assignments; results are kept. */
export async function DELETE(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { id?: string; email?: string; cascade?: boolean };
  const email = body.email?.trim().toLowerCase();

  if (body.id) {
    if (email && body.cascade) {
      await supabase.from("assignments").delete().eq("email", email);
    }
    const { error } = await supabase.from("candidates").delete().eq("id", body.id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ deleted: true });
  }
  return Response.json({ error: "id is required" }, { status: 400 });
}
