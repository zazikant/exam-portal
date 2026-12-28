import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { parseCsv } from "@/lib/csv";

/**
 * POST /api/candidates/bulk — bulk upload candidates from CSV. Admin only.
 *
 * Body: { csv: string }
 * CSV header (case-insensitive, any column order): name, email, phone
 *
 * Upsert by email — the latest uploaded values win:
 * - new emails are inserted;
 * - existing emails have name/phone updated (a blank cell keeps the existing value);
 * - if the same email appears twice in the CSV, the LATER row wins;
 * - invalid rows are skipped and reported per line.
 */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();

  const body = (await req.json()) as { csv?: string };
  const csv = String(body.csv ?? "");
  if (!csv.trim()) return Response.json({ error: "CSV content is empty" }, { status: 400 });

  const rows = parseCsv(csv);
  if (rows.length < 2)
    return Response.json(
      { error: "CSV needs a header row and at least one candidate row" },
      { status: 400 }
    );

  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const iName = header.indexOf("name");
  const iPhone = header.indexOf("phone");
  const iEmail = header.indexOf("email");
  if (iEmail === -1) return Response.json({ error: 'CSV must have an "email" column' }, { status: 400 });
  if (iName === -1) return Response.json({ error: 'CSV must have a "name" column' }, { status: 400 });

  // Existing candidates for the merge (blank cells keep existing values).
  const { data: existing, error: findErr } = await supabase
    .from("candidates")
    .select("id, name, email, phone");
  if (findErr) return Response.json({ error: findErr.message }, { status: 500 });
  const byEmail = new Map((existing ?? []).map((c) => [c.email.toLowerCase(), c]));

  const errors: { row: number; reason: string }[] = [];
  // email → parsed row; a later row for the same email overwrites the earlier one.
  const parsed = new Map<string, { name: string; phone: string | null }>();

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const rowNo = r + 1;
    const get = (i: number) => (i >= 0 && i < row.length ? row[i].trim() : "");

    const name = get(iName);
    const email = get(iEmail).toLowerCase();
    const phone = get(iPhone);

    if (!name) {
      errors.push({ row: rowNo, reason: "name is empty" });
      continue;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push({ row: rowNo, reason: `invalid email "${email}"` });
      continue;
    }
    parsed.set(email, { name, phone: phone || null }); // later row wins
  }

  const toInsert: { name: string; email: string; phone: string | null }[] = [];
  const toUpdate: { id: string; name: string; phone: string | null }[] = [];
  for (const [email, vals] of parsed) {
    const prev = byEmail.get(email);
    if (prev) {
      toUpdate.push({ id: prev.id, name: vals.name, phone: vals.phone ?? prev.phone });
    } else {
      toInsert.push({ ...vals, email });
    }
  }

  let inserted = 0;
  for (let i = 0; i < toInsert.length; i += 100) {
    const batch = toInsert.slice(i, i + 100);
    const { error } = await supabase
      .from("candidates")
      .upsert(batch, { onConflict: "email" });
    if (error)
      return Response.json({ error: error.message, inserted_so_far: inserted }, { status: 500 });
    inserted += batch.length;
  }

  let updated = 0;
  for (const u of toUpdate) {
    const { error } = await supabase
      .from("candidates")
      .update({ name: u.name, phone: u.phone, updated_at: new Date().toISOString() })
      .eq("id", u.id);
    if (error) {
      errors.push({ row: 0, reason: `update failed: ${error.message}` });
      continue;
    }
    updated++;
  }

  return Response.json({
    inserted,
    updated,
    skipped: errors.length,
    total_parsed: rows.length - 1,
    errors,
  });
}
