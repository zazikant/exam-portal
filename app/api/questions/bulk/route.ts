import { NextRequest } from "next/server";
import { supabase } from "@/lib/supabase";
import { isAdminRequest, unauthorized } from "@/lib/adminAuth";
import { parseCsv } from "@/lib/csv";
import { Difficulty } from "@/lib/types";

/**
 * POST /api/questions/bulk — bulk-upload questions for one quiz.
 *
 * Body: { quiz_id: string, csv: string }
 * CSV header (case-insensitive, any column order):
 *   question, option_1 .. option_8, correct_option, difficulty, total_marks
 *
 * correct_option can be a number (1-8) or a letter (A-H).
 * difficulty: Easy | Medium | Hard (default Medium).
 * total_marks (default 1).
 * Question timing comes from the global Easy/Medium/Hard seconds settings.
 */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();
  const body = (await req.json()) as { quiz_id?: string; csv?: string };
  const quiz_id = String(body.quiz_id ?? "").trim();
  const csv = String(body.csv ?? "");

  if (!quiz_id) return Response.json({ error: "quiz_id is required" }, { status: 400 });
  if (!csv.trim()) return Response.json({ error: "CSV content is empty" }, { status: 400 });

  const { data: quiz } = await supabase
    .from("quizzes")
    .select("id")
    .eq("id", quiz_id)
    .maybeSingle();
  if (!quiz) return Response.json({ error: "Quiz not found" }, { status: 404 });

  const rows = parseCsv(csv);
  if (rows.length < 2)
    return Response.json({ error: "CSV needs a header row and at least one question row" }, { status: 400 });

  // Normalize header names.
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const col = (name: string) => header.indexOf(name);
  const iQuestion = col("question");
  if (iQuestion === -1)
    return Response.json({ error: 'CSV must have a "question" column' }, { status: 400 });
  const iOptions = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => col(`option_${n}`));
  const iCorrect = col("correct_option");
  if (iCorrect === -1)
    return Response.json({ error: 'CSV must have a "correct_option" column' }, { status: 400 });
  const iDifficulty = col("difficulty");
  const iMarks = col("total_marks");

  const toInsert: Record<string, unknown>[] = [];
  const errors: { row: number; reason: string }[] = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const rowNo = r + 1; // 1-based, accounting for the header line
    const get = (i: number) => (i >= 0 && i < row.length ? row[i].trim() : "");

    const question_text = get(iQuestion);
    if (!question_text) {
      errors.push({ row: rowNo, reason: "question is empty" });
      continue;
    }

    const optionValues: (string | null)[] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
      const v = get(iOptions[n - 1]);
      return v === "" ? null : v;
    });
    if (!optionValues[0] || !optionValues[1]) {
      errors.push({ row: rowNo, reason: "at least option_1 and option_2 are required" });
      continue;
    }

    // correct_option: number 1-8 or letter A-H.
    const correctRaw = get(iCorrect);
    const correctLetter = correctRaw.toUpperCase();
    const correct_option = /^[1-8]$/.test(correctRaw)
      ? Number(correctRaw)
      : /^[A-H]$/.test(correctLetter)
        ? correctLetter.charCodeAt(0) - "A".charCodeAt(0) + 1
        : NaN;
    if (!Number.isInteger(correct_option) || !optionValues[correct_option - 1]) {
      errors.push({
        row: rowNo,
        reason: `invalid correct_option "${correctRaw}" — use a number 1-8 or letter A-H pointing at a non-empty option`,
      });
      continue;
    }

    const difficultyRaw = get(iDifficulty) || "Medium";
    const difficulty: Difficulty =
      difficultyRaw === "Easy" || difficultyRaw === "Hard" ? difficultyRaw : "Medium";

    const total_marks = Number(get(iMarks) || "1");
    if (!Number.isInteger(total_marks) || total_marks < 1 || total_marks > 100) {
      errors.push({ row: rowNo, reason: "total_marks must be a whole number between 1 and 100" });
      continue;
    }

    toInsert.push({
      question_text,
      option_1: optionValues[0],
      option_2: optionValues[1],
      option_3: optionValues[2],
      option_4: optionValues[3],
      option_5: optionValues[4],
      option_6: optionValues[5],
      option_7: optionValues[6],
      option_8: optionValues[7],
      correct_option,
      difficulty,
      total_marks,
    });
  }

  let inserted = 0;
  for (let i = 0; i < toInsert.length; i += 100) {
    const batch = toInsert.slice(i, i + 100);
    const { data, error } = await supabase.from("questions").insert(batch).select("id");
    if (error) {
      return Response.json({ error: error.message, inserted_so_far: inserted }, { status: 500 });
    }
    // Link each new question to the target quiz (many-to-many).
    const links = (data ?? []).map((q) => ({ question_id: q.id, quiz_id }));
    if (links.length > 0) {
      const { error: linkError } = await supabase.from("question_quizzes").insert(links);
      if (linkError) {
        return Response.json({ error: linkError.message, inserted_so_far: inserted }, { status: 500 });
      }
    }
    inserted += batch.length;
  }

  return Response.json({
    inserted,
    skipped: errors.length,
    total_parsed: rows.length - 1,
    errors,
  });
}
