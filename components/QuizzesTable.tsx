"use client";

import { useEffect, useState } from "react";
import QuizModal from "./QuizModal";
import { Quiz } from "@/lib/types";

/** Quizzes tab — manage the quiz library (name, total questions, passing marks). */
export default function QuizzesTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Quiz[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<"add" | { edit: Quiz } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quizzes");
        const json = await res.json();
        if (!cancelled) {
          setRows(Array.isArray(json.quizzes) ? json.quizzes : []);
          setLoading(false);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  const query = search.trim().toLowerCase();
  const visible = query ? rows.filter((r) => r.quiz_name.toLowerCase().includes(query)) : rows;

  async function handleDelete(quiz: Quiz) {
    if (
      !confirm(
        `Delete quiz "${quiz.quiz_name}"?\n\nQuestions that only belong to this quiz will also be removed (shared questions stay in their other quizzes). Candidate result records are kept.`
      )
    )
      return;
    await fetch("/api/quizzes", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: quiz.id }),
    });
    onChanged();
  }

  async function toggleDefault(quiz: Quiz) {
    await fetch("/api/quizzes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: quiz.id, is_default: !quiz.is_default }),
    });
    onChanged();
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search quizzes…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="text-xs text-gray-500">
          {visible.length} quiz{visible.length === 1 ? "" : "zes"}
        </span>
        <button
          onClick={() => setModal("add")}
          className="ml-auto rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
        >
          + Add Quiz
        </button>
      </div>

      <p className="mb-3 text-[11px] text-gray-400">
        ★ The default quiz is served to candidates who register without an assigned quiz.
      </p>

      <div className="overflow-x-auto rounded border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="px-3 py-2">Quiz Name</th>
              <th className="px-3 py-2">Questions in Bank</th>
              <th className="px-3 py-2">Questions per Exam</th>
              <th className="px-3 py-2">Passing %</th>
              <th className="px-3 py-2">Timing</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && visible.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-sm text-gray-400">
                  {query
                    ? "No quizzes match your search."
                    : "No quizzes yet. Click \u201cAdd Quiz\u201d to create one, then add questions in the Question Bank tab."}
                </td>
              </tr>
            )}
            {!loading &&
              visible.map((q) => {
                const missing = q.total_questions - (q.question_count ?? 0);
                return (
                  <tr key={q.id} className="border-b border-gray-100 text-gray-700 hover:bg-gray-50">
                    <td className="px-3 py-2 font-medium text-gray-900">
                      {q.quiz_name}
                      {q.is_default && (
                        <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700">
                          ★ Default
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {q.question_count ?? 0}
                      {missing > 0 && (
                        <span
                          className="ml-2 rounded bg-yellow-100 px-1.5 py-0.5 text-[11px] font-medium text-yellow-700"
                          title={`Candidates currently get all ${q.question_count ?? 0} questions until the bank reaches ${q.total_questions}`}
                        >
                          short by {missing}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-semibold text-gray-900">{q.total_questions}</span>
                      <span className="ml-1.5 text-[11px] text-gray-400">
                        of {q.question_count ?? 0}
                      </span>
                      <span
                        className={`ml-2 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                          q.select_random ? "bg-purple-100 text-purple-700" : "bg-gray-100 text-gray-600"
                        }`}
                        title={
                          q.select_random
                            ? "A different random set of this size is drawn from the bank per candidate"
                            : "Everyone gets the first N questions in bank order"
                        }
                      >
                        {q.select_random ? "🎲 random" : "→ fixed"}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-semibold text-gray-900">{q.passing_percent}%</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                          q.timer_mode === "per_question"
                            ? "bg-purple-100 text-purple-700"
                            : "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {q.timer_mode === "per_question" ? "Per question · no going back" : "Total time"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <button
                        onClick={() => toggleDefault(q)}
                        className={`mr-3 text-xs font-medium hover:underline ${
                          q.is_default ? "text-blue-600" : "text-gray-500"
                        }`}
                      >
                        {q.is_default ? "★ Remove Default" : "☆ Make Default"}
                      </button>
                      <button
                        onClick={() => setModal({ edit: q })}
                        className="mr-3 text-xs font-medium text-blue-600 hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => handleDelete(q)}
                        className="text-xs font-medium text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      {modal && (
        <QuizModal
          initial={modal === "add" ? null : modal.edit}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
