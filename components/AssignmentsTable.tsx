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
  const [quizFilter, setQuizFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState(""); // "" | pending | completed
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [showModal, setShowModal] = useState(false);
  // Multi-select for bulk unassign (ids accumulate across pages).
  const [selected, setSelected] = useState<Set<string>>(new Set());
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
    if (quizFilter) params.set("quiz", quizFilter);
    if (statusFilter) params.set("status", statusFilter);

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
  }, [page, debouncedSearch, quizFilter, statusFilter, refreshToken, startTransition]);

  async function handleDelete(row: Assignment) {
    if (
      !confirm(
        `Unassign "${row.quiz_name}" from ${row.email}?\n\n` +
          "Their in-progress / terminated exam for this quiz (if any) is removed too. Submitted results are kept. " +
          "Default quizzes stay unassigned until re-assigned manually."
      )
    )
      return;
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

  async function handleUnassignSelected() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    if (
      !confirm(
        `Unassign ${ids.length} selected assignment${ids.length === 1 ? "" : "s"}?\n\n` +
          "Their in-progress / terminated exams for those quizzes (if any) are removed too. Submitted results are kept. " +
          "Default quizzes stay unassigned until re-assigned manually."
      )
    )
      return;
    const res = await fetch("/api/assignments", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      alert(json?.error || `Unassign failed (HTTP ${res.status})`);
      return;
    }
    setSelected(new Set());
    onChanged();
  }

  /** Bulk retake: mark every selected assignment eligible for retaking. */
  async function handleRetakeSelected() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    if (
      !confirm(
        `Allow retake for ${ids.length} selected assignment${ids.length === 1 ? "" : "s"}?\n\n` +
          "Those candidates can take the quiz again; their earlier attempts stay in the records."
      )
    )
      return;
    const res = await fetch("/api/assignments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, allow_retake: true }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      alert(json?.error || `Update failed (HTTP ${res.status})`);
      return;
    }
    setSelected(new Set());
    onChanged();
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const query = debouncedSearch.trim();
  const pageIds = rows.map((r) => r.id);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          className="rounded border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-black outline-none focus:border-blue-500"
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
          className="rounded border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Any status</option>
          <option value="pending">Pending</option>
          <option value="completed">Completed</option>
        </select>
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
                onClick={handleRetakeSelected}
                className="rounded bg-purple-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-purple-700"
                title="Mark every selected assignment eligible for retaking"
              >
                ↻ Allow Retake ({selected.size})
              </button>
              <button
                onClick={handleUnassignSelected}
                className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
              >
                ✖ Unassign Selected ({selected.size})
              </button>
            </>
          )}
          <button
            onClick={() => setShowModal(true)}
            disabled={quizzes.length === 0}
            title={quizzes.length === 0 ? "Create a quiz first" : undefined}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            + Assign Quiz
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
                  aria-label="Select all assignments on this page"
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
                <td colSpan={6} className="px-3 py-6 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-sm text-gray-400">
                  No assignments{query || quizFilter || statusFilter ? " match your filters" : " yet"}. Click{" "}
                  &ldquo;Assign Quiz&rdquo; (or use the candidates list above) to give a
                  candidate their exam.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr
                key={r.id}
                className={`border-b border-gray-100 text-gray-700 hover:bg-gray-50 ${
                  selected.has(r.id) ? "bg-blue-50/60" : ""
                }`}
              >
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Select assignment: ${r.email} — ${r.quiz_name}`}
                    checked={selected.has(r.id)}
                    onChange={() => toggleSelected(r.id)}
                  />
                </td>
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
