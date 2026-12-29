"use client";

import { Fragment, useEffect, useState, useTransition } from "react";
import Pagination from "./Pagination";
import QuestionModal from "./QuestionModal";
import QuestionsUploadModal from "./QuestionsUploadModal";
import { useDebounce } from "@/hooks/useDebounce";
import { DIFFICULTIES, OPTION_LETTERS, Question, Quiz, questionOptions } from "@/lib/types";

const PAGE_SIZE = 25;

/**
 * Question Bank tab — manage questions (up to 8 options each, difficulty,
 * marks, duration) with per-quiz filtering, CSV bulk upload and an
 * expandable options view.
 *
 * Server-paged: the search box and both filter dropdowns hit
 * `GET /api/questions?page&pageSize&q&difficulty&quiz` (300ms debounce) —
 * the ILIKE search (question text, every option, difficulty, quiz names)
 * runs in Postgres against the trigram indexes. Bulk selection is scoped to
 * the visible page (delete-by-ids still works across pages).
 */
export default function QuestionsTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quizFilter, setQuizFilter] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState("");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [modal, setModal] = useState<"add" | "upload" | { edit: Question } | null>(null);
  // Multi-select for bulk delete (ids accumulate across pages).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [, startTransition] = useTransition();

  const debouncedSearch = useDebounce(search, 300);

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Full quiz list for the filter dropdown + modals (small table, legacy
  // endpoint — the dropdown needs every quiz, not just the visible page).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/quizzes")
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (!cancelled && Array.isArray(json.quizzes)) setQuizzes(json.quizzes);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  // Server-paged fetch — keyed on [page, debouncedSearch, filters, refreshToken].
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
    if (difficultyFilter) params.set("difficulty", difficultyFilter);
    if (quizFilter) params.set("quiz", quizFilter);

    fetch(`/api/questions?${params.toString()}`)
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
          setQuestions(Array.isArray(json.rows) ? json.rows : []);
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
  }, [page, debouncedSearch, difficultyFilter, quizFilter, refreshToken, startTransition]);

  async function handleDelete(q: Question) {
    if (!confirm("Delete this question?")) return;
    await fetch("/api/questions", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: q.id }),
    });
    onChanged();
  }

  async function handleDeleteSelected() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    if (
      !confirm(
        `Delete ${ids.length} selected question${ids.length === 1 ? "" : "s"}?\n\n` +
          "Each question is removed from every quiz it belongs to. Candidate result records are kept."
      )
    )
      return;
    const res = await fetch("/api/questions", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      alert(json?.error || `Delete failed (HTTP ${res.status})`);
      return;
    }
    setSelected(new Set());
    onChanged();
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const query = debouncedSearch.trim();
  const pageIds = questions.map((q) => q.id);
  const allOnPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  const difficultyBadge = (d: string) =>
    d === "Easy"
      ? "bg-green-100 text-green-700"
      : d === "Hard"
        ? "bg-red-100 text-red-700"
        : "bg-yellow-100 text-yellow-700";

  const selectCls =
    "rounded border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-black outline-none focus:border-blue-500";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          className={selectCls}
          value={quizFilter}
          onChange={(e) => {
            setQuizFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All quizzes</option>
          {quizzes.map((z) => (
            <option key={z.id} value={z.id}>
              {z.quiz_name}
            </option>
          ))}
        </select>
        <select
          className={selectCls}
          value={difficultyFilter}
          onChange={(e) => {
            setDifficultyFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All difficulties</option>
          {DIFFICULTIES.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search questions…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1); // new search → back to the first page
          }}
        />
        <span className="text-xs text-gray-500">
          {loading ? "Searching…" : `${total} question${total === 1 ? "" : "s"}`}
          {selected.size > 0 && (
            <span className="ml-1 font-semibold text-blue-600">
              · {selected.size} selected
            </span>
          )}
        </span>
        <div className="ml-auto flex gap-2">
          {selected.size > 0 && (
            <>
              <button
                onClick={() => setSelected(new Set())}
                className="rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
              >
                Clear selection
              </button>
              <button
                onClick={handleDeleteSelected}
                className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
              >
                🗑 Delete Selected ({selected.size})
              </button>
            </>
          )}
          <button
            onClick={() => setModal("upload")}
            className="rounded bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700"
          >
            ⬆ Upload CSV
          </button>
          <button
            onClick={() => setModal("add")}
            disabled={quizzes.length === 0}
            title={quizzes.length === 0 ? "Create a quiz first" : undefined}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            + Add Question
          </button>
        </div>
      </div>

      {error && (
        <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <div className="overflow-x-auto rounded border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="w-10 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="Select all questions on this page"
                  checked={allOnPageSelected}
                  onChange={(e) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) pageIds.forEach((id) => next.add(id));
                      else pageIds.forEach((id) => next.delete(id));
                      return next;
                    })
                  }
                />
              </th>
              <th className="px-3 py-2">Quizzes</th>
              <th className="px-3 py-2">Question</th>
              <th className="px-3 py-2">Options</th>
              <th className="px-3 py-2">Difficulty</th>
              <th className="px-3 py-2">Marks</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && questions.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && questions.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-sm text-gray-400">
                  {query || quizFilter || difficultyFilter
                    ? "No questions match your search."
                    : "No questions yet. Add one manually or upload a CSV."}
                </td>
              </tr>
            )}
            {questions.map((q) => {
              const options = questionOptions(q);
              return (
                <Fragment key={q.id}>
                  <tr
                    className={`border-b border-gray-100 text-gray-700 hover:bg-gray-50 ${
                      selected.has(q.id) ? "bg-blue-50/60" : "cursor-pointer"
                    }`}
                    onClick={() => setExpandedId(expandedId === q.id ? null : q.id)}
                  >
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select question: ${q.question_text.slice(0, 40)}`}
                        checked={selected.has(q.id)}
                        onChange={() => toggleSelected(q.id)}
                      />
                    </td>
                    <td className="px-3 py-2 text-xs text-gray-500">
                      {(q.quiz_names ?? []).join(", ") || "—"}
                    </td>
                    <td className="max-w-md px-3 py-2 font-medium text-gray-900">
                      {q.question_text}
                    </td>
                    <td className="px-3 py-2 text-xs text-gray-500">
                      {options.length} options{" "}
                      <span className="text-gray-400">
                        (correct: {OPTION_LETTERS[q.correct_option - 1]})
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${difficultyBadge(q.difficulty)}`}
                      >
                        {q.difficulty}
                      </span>
                    </td>
                    <td className="px-3 py-2">{q.total_marks}</td>
                    <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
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
                  {expandedId === q.id && (
                    <tr className="border-b border-gray-100 bg-gray-50/60">
                      <td colSpan={7} className="px-3 py-3">
                        <ul className="space-y-1 text-xs">
                          {options.map((o, i) => (
                            <li
                              key={i}
                              className={
                                i + 1 === q.correct_option
                                  ? "font-semibold text-green-700"
                                  : "text-gray-600"
                              }
                            >
                              {OPTION_LETTERS[i]}. {o}
                              {i + 1 === q.correct_option && " ✓ (correct)"}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        unit="questions"
        onPageChange={setPage}
      />

      {modal === "add" && (
        <QuestionModal
          initial={null}
          quizzes={quizzes}
          initialQuizIds={quizFilter ? [quizFilter] : undefined}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            onChanged();
          }}
        />
      )}
      {modal === "upload" && (
        <QuestionsUploadModal
          quizzes={quizzes}
          initialQuizId={quizFilter || undefined}
          onClose={() => setModal(null)}
          onUploaded={onChanged}
        />
      )}
      {modal && typeof modal === "object" && "edit" in modal && (
        <QuestionModal
          initial={modal.edit}
          quizzes={quizzes}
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
