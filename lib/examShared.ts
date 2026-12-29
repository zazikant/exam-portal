/**
 * Shared helpers for the candidate exam routes (start / save / terminate /
 * submit) — all of which handle the same answers payload shape.
 */

/**
 * Keep only answers for questions actually served in the attempt, with a
 * valid option number (1-8). Anything else is dropped — the client state is
 * never trusted as-is.
 */
export function cleanAttemptAnswers(
  questionIds: string[],
  answers: Record<string, number> | null | undefined
): Record<string, number> {
  const served = new Set(questionIds);
  const clean: Record<string, number> = {};
  for (const [qid, raw] of Object.entries(answers ?? {})) {
    if (!served.has(qid)) continue;
    const selected = Number(raw);
    if (!Number.isInteger(selected) || selected < 1 || selected > 8) continue;
    clean[qid] = selected;
  }
  return clean;
}
