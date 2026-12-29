"use client";

import { useEffect, useState, useTransition } from "react";
import Pagination from "./Pagination";
import QuizModal from "./QuizModal";
import { useDebounce } from "@/hooks/useDebounce";
import { Quiz } from "@/lib/types";

const PAGE_SIZE = 25;

/**
 * Quizzes tab — manage the quiz library (name, total questions, passing marks).
 *
 * Server-paged: the search box hits `GET /api/quizzes?page&pageSize&q`
 * (300ms debounce); question_count is computed in-DB by the search_quizzes
 * RPC, so the extra question_quizzes links round-trip is gone too.
 */
export default function QuizzesTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Quiz[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<"add" | { edit: Quiz } | null>(null);
  const [, startTransition] = useTransition();

  const debouncedSearch = useDebounce(search, 300);

  // Server-paged fetch — keyed on [page, debouncedSearch, refreshToken].
  useEffect(() => {
    let cancelled = false;
    // Defer the loading-flag flip to a microtask to satisfy the React 19
    // set-state-in-effect rule.
    queueMicrotask(() => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
    });
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("pageSize", String(PAGE_SIZE));
    if (debouncedSearch.trim()) params.set("q", debouncedSearch.trim());

    fetch(`/api/quizzes?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (cancelled) return;
        const fetchedTotal = Number(json.total ?? 0);
        const totalPages = Math.max(1, Math.ceil(fetchedTotal / PAGE_SIZE));
        if (page > totalPages) {
          setPage(totalPages);
          return;
        }
        startTransition(() => {
          setRows(Array.isArray(json.rows) ? json.rows : []);
          setTotal(fetchedTotal);
        });
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, debouncedSearch, refreshToken, startTransition]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const query = debouncedSearch.trim();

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

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search quizzes…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1); // new search → back to the first page
          }}
        />
        <span className="text-xs text-gray-500">
          {loading ? "Searching…" : `${total} quiz${total === 1 ? "" : "zes"}`}
        </span>
        <button
          onClick={() => setModal("add")}
          className="ml-auto rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
        >
          + Add Quiz
        </button>
      </div>

      {error && (
        <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <p className="mb-3 text-[11px] text-gray-400">
        Candidates only see quizzes explicitly assigned to their email (see the Candidates tab).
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
            {loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-sm text-gray-400">
                  {query
                    ? "No quizzes match your search."
                    : "No quizzes yet. Click \u201cAdd Quiz\u201d to create one, then add questions in the Question Bank tab."}
                </td>
              </tr>
            )}
            {rows.map((q) => {
              const missing = q.total_questions - (q.question_count ?? 0);
              return (
                <tr key={q.id} className="border-b border-gray-100 text-gray-700 hover:bg-gray-50">
                  <td className="px-3 py-2 font-medium text-gray-900">{q.quiz_name}</td>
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

      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        unit="quizzes"
        onPageChange={setPage}
      />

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
