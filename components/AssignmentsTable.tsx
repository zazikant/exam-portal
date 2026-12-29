"use client";

import { useEffect, useState, useTransition } from "react";
import AssignQuizModal from "./AssignQuizModal";
import Pagination from "./Pagination";
import { useDebounce } from "@/hooks/useDebounce";
import { Assignment, Quiz } from "@/lib/types";

const PAGE_SIZE = 25;

/**
 * Candidates tab — quiz assignments per candidate email. The candidate portal
 * has no quiz dropdown: candidates see exactly what is assigned here.
 *
 * Server-paged: the search box (email or quiz name) hits
 * `GET /api/assignments?page&pageSize&q` (300ms debounce). `pending` comes
 * from the RPC's _pending_count window — the pending total over the whole
 * search-filtered set, not just the visible page.
 */
export default function AssignmentsTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Assignment[]>([]);
  const [total, setTotal] = useState(0);
  const [pending, setPending] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [, startTransition] = useTransition();

  const debouncedSearch = useDebounce(search, 300);

  // Full quiz list for the Assign modal (small table, legacy endpoint).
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

    fetch(`/api/assignments?${params.toString()}`)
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
          setPending(Number(json.pending ?? 0));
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

  async function handleDelete(row: Assignment) {
    if (!confirm(`Unassign "${row.quiz_name}" from ${row.email}?`)) return;
    await fetch("/api/assignments", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id }),
    });
    onChanged();
  }

  /** Toggle retake eligibility (for completed assignments). */
  async function toggleRetake(row: Assignment) {
    await fetch("/api/assignments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id, allow_retake: !row.allow_retake }),
    });
    onChanged();
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const query = debouncedSearch.trim();

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search by email or quiz…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1); // new search → back to the first page
          }}
        />
        <span className="text-xs text-gray-500">
          {loading ? "Searching…" : `${pending} pending assignment${pending === 1 ? "" : "s"}`}
        </span>
        <button
          onClick={() => setShowModal(true)}
          disabled={quizzes.length === 0}
          title={quizzes.length === 0 ? "Create a quiz first" : undefined}
          className="ml-auto rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          + Assign Quiz
        </button>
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
              <th className="px-3 py-2">Candidate Email</th>
              <th className="px-3 py-2">Assigned Quiz</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Assigned At</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-gray-400">
                  No assignments{query ? " match your search" : " yet"}. Click{" "}
                  &ldquo;Assign Quiz&rdquo; (or use the candidates list above) to give a
                  candidate their exam.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-gray-100 text-gray-700 hover:bg-gray-50">
                <td className="px-3 py-2 font-medium text-gray-900">{r.email}</td>
                <td className="px-3 py-2">{r.quiz_name}</td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                      r.completed
                        ? "bg-green-100 text-green-700"
                        : "bg-yellow-100 text-yellow-700"
                    }`}
                  >
                    {r.completed ? "COMPLETED" : "PENDING"}
                  </span>
                  {r.allow_retake && (
                    <span className="ml-1 rounded bg-purple-100 px-1.5 py-0.5 text-[11px] font-semibold text-purple-700">
                      ↻ RETAKE
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-xs text-gray-500">
                  {new Date(r.created_at).toLocaleString()}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  {r.completed && (
                    <button
                      onClick={() => toggleRetake(r)}
                      className={`mr-3 text-xs font-medium hover:underline ${
                        r.allow_retake ? "text-purple-600" : "text-gray-600"
                      }`}
                      title={
                        r.allow_retake
                          ? "Candidate can take this again — click to disable"
                          : "Mark this quiz as eligible to retake for this candidate"
                      }
                    >
                      {r.allow_retake ? "↻ Retake Enabled" : "↻ Allow Retake"}
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(r)}
                    className="text-xs font-medium text-red-600 hover:underline"
                  >
                    Unassign
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        unit="assignments"
        onPageChange={setPage}
      />

      {showModal && (
        <AssignQuizModal
          quizzes={quizzes}
          onClose={() => setShowModal(false)}
          onSaved={() => {
            setShowModal(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
