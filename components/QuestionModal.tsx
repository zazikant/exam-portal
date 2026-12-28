"use client";

import { useState } from "react";
import { Difficulty, OPTION_LETTERS, Question, Quiz } from "@/lib/types";

/** Add/Edit question modal — up to 8 options, difficulty, marks. */
export default function QuestionModal({
  initial,
  quizzes,
  initialQuizIds,
  onClose,
  onSaved,
}: {
  initial: Question | null;
  quizzes: Quiz[];
  initialQuizIds?: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [quizIds, setQuizIds] = useState<Set<string>>(
    new Set(initial?.quiz_ids ?? initialQuizIds ?? [])
  );
  const [questionText, setQuestionText] = useState(initial?.question_text ?? "");
  const [options, setOptions] = useState<string[]>(
    initial
      ? [initial.option_1, initial.option_2, initial.option_3, initial.option_4, initial.option_5, initial.option_6, initial.option_7, initial.option_8].map(
          (o) => o ?? ""
        )
      : ["", "", "", "", "", "", "", ""]
  );
  const [correctOption, setCorrectOption] = useState(initial?.correct_option ?? 1);
  const [difficulty, setDifficulty] = useState<Difficulty>(initial?.difficulty ?? "Medium");
  const [totalMarks, setTotalMarks] = useState(String(initial?.total_marks ?? 1));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const filledCount = options.filter((o) => o.trim() !== "").length;

  function toggleQuiz(id: string) {
    setQuizIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function setOption(i: number, value: string) {
    setOptions((prev) => {
      const next = [...prev];
      next[i] = value;
      return next;
    });
    // Keep the correct-option selection pointing at a non-empty option.
    const stillFilled = options.filter((o, idx) => idx === i || o.trim() !== "").length;
    if (correctOption > stillFilled) setCorrectOption(1);
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        id: initial?.id,
        quiz_ids: Array.from(quizIds),
        question_text: questionText,
        correct_option: correctOption,
        difficulty,
        total_marks: Number(totalMarks),
      };
      options.forEach((o, i) => (payload["option_" + (i + 1)] = o));

      const res = await fetch("/api/questions", {
        method: initial ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || `Save failed (HTTP ${res.status})`);
        return;
      }
      onSaved();
    } catch {
      setError("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  const inputCls =
    "w-full rounded border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-black outline-none focus:border-blue-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg bg-white shadow-xl">
        <div className="border-b border-gray-200 px-5 py-3 text-sm font-semibold text-gray-800">
          {initial ? "Edit Question" : "Add Question"}
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <span className="mb-1 block text-xs font-medium text-gray-600">
              Quizzes (the same question can be in multiple quizzes — tick all that apply)
            </span>
            {quizzes.length === 0 && (
              <p className="text-xs text-red-600">Create a quiz first.</p>
            )}
            <div className="max-h-32 space-y-1 overflow-y-auto rounded border border-gray-200 p-2">
              {quizzes.map((z) => (
                <label
                  key={z.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-gray-50"
                >
                  <input
                    type="checkbox"
                    checked={quizIds.has(z.id)}
                    onChange={() => toggleQuiz(z.id)}
                  />
                  <span className="text-gray-700">{z.quiz_name}</span>
                </label>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Question</span>
            <textarea
              className={inputCls}
              rows={2}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              placeholder="Type the question here…"
            />
          </label>

          <div>
            <span className="mb-1 block text-xs font-medium text-gray-600">
              Answer Options (leave extras blank — up to 8 supported)
            </span>
            <div className="space-y-2">
              {options.map((opt, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-5 shrink-0 text-center text-xs font-semibold text-gray-500">
                    {OPTION_LETTERS[i]}
                  </span>
                  <input
                    className={inputCls}
                    value={opt}
                    onChange={(e) => setOption(i, e.target.value)}
                    placeholder={`Option ${i + 1}${i > 1 ? " (optional)" : ""}`}
                  />
                  <label className="flex shrink-0 cursor-pointer items-center gap-1 text-xs text-gray-600">
                    <input
                      type="radio"
                      name="correct"
                      checked={correctOption === i + 1}
                      disabled={opt.trim() === ""}
                      onChange={() => setCorrectOption(i + 1)}
                    />
                    Correct
                  </label>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Difficulty Level</span>
              <select
                className={inputCls}
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as Difficulty)}
              >
                <option>Easy</option>
                <option>Medium</option>
                <option>Hard</option>
              </select>
              <span className="mt-1 block text-[11px] text-gray-400">
                Per-question timing comes from the global Easy / Medium / Hard seconds settings.
              </span>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Total Marks</span>
              <input
                className={inputCls}
                type="number"
                min={1}
                value={totalMarks}
                onChange={(e) => setTotalMarks(e.target.value)}
              />
            </label>
          </div>

          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-gray-200 px-5 py-3">
          <span className="text-[11px] text-gray-400">
            {filledCount} option{filledCount === 1 ? "" : "s"} filled · {quizIds.size} quiz
            {quizIds.size === 1 ? "" : "zes"} selected
          </span>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={save}
              disabled={saving || quizIds.size === 0 || quizzes.length === 0}
              className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save Question"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
