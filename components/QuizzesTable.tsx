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
  // Multi-select for bulk delete (ids accumulate across pages).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [togglingDefault, setTogglingDefault] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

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
  const pageIds = rows.map((q) => q.id);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const defaultCount = rows.filter((q) => q.is_default).length;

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

  async function handleDeleteSelected() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    if (
      !confirm(
        `Delete ${ids.length} selected quiz${ids.length === 1 ? "" : "zes"}?\n\n` +
          "Questions that only belong to these quizzes will also be removed (shared questions stay in their other quizzes). Candidate result records are kept."
      )
    )
      return;
    const res = await fetch("/api/quizzes", {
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

  /** Toggle the Default Quiz flag — defaults are auto-assigned to every
   * candidate (register / login / viewing their exams) unless explicitly
   * unassigned for that email. Multiple defaults are allowed. */
  async function toggleDefault(quiz: Quiz) {
    setTogglingDefault(quiz.id);
    try {
      const res = await fetch("/api/quizzes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: quiz.id, is_default: !quiz.is_default }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        alert(json?.error || `Update failed (HTTP ${res.status})`);
        return;
      }
      onChanged();
    } finally {
      setTogglingDefault(null);
    }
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
          {defaultCount > 0 && (
            <span className="ml-1 text-amber-600">· {defaultCount} default</span>
          )}
          {selected.size > 0 && (
            <span className="ml-1 font-semibold text-blue-600">· {selected.size} selected</span>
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
            onClick={() => setModal("add")}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            + Add Quiz
          </button>
        </div>
      </div>

      {error && (
        <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <p className="mb-3 text-[11px] text-gray-400">
        Candidates see quizzes assigned to their email (Candidates tab) plus every quiz marked
        &ldquo;Default&rdquo; — default quizzes are auto-assigned on register / login unless
        explicitly unassigned for that candidate.
      </p>

      <div className="overflow-x-auto rounded border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="w-10 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="Select all quizzes on this page"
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
                <td colSpan={7} className="px-3 py-8 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-sm text-gray-400">
                  {query
                    ? "No quizzes match your search."
                    : "No quizzes yet. Click \u201cAdd Quiz\u201d to create one, then add questions in the Question Bank tab."}
                </td>
              </tr>
            )}
            {rows.map((q) => {
              const missing = q.total_questions - (q.question_count ?? 0);
              return (
                <tr
                  key={q.id}
                  className={`border-b border-gray-100 text-gray-700 hover:bg-gray-50 ${
                    selected.has(q.id) ? "bg-blue-50/60" : ""
                  }`}
                >
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`Select quiz: ${q.quiz_name}`}
                      checked={selected.has(q.id)}
                      onChange={() => toggleSelected(q.id)}
                    />
                  </td>
                  <td className="px-3 py-2 font-medium text-gray-900">
                    {q.quiz_name}
                    {q.is_default && (
                      <span
                        className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700"
                        title="Auto-assigned to every candidate unless explicitly unassigned"
                      >
                        ★ DEFAULT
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
                      disabled={togglingDefault === q.id}
                      className={`mr-3 rounded px-2 py-0.5 text-xs font-semibold hover:underline disabled:opacity-50 ${
                        q.is_default ? "text-amber-600" : "text-gray-400 hover:text-amber-600"
                      }`}
                      title={
                        q.is_default
                          ? "Default Quiz — auto-assigned to every candidate (register / login) unless explicitly unassigned. Click to remove default status."
                          : "Make this a Default Quiz — auto-assigned to every candidate (register / login) unless explicitly unassigned."
                      }
                    >
                      {togglingDefault === q.id ? "…" : q.is_default ? "★ Default Quiz" : "☆ Default Quiz"}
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
