"use client";

import { useEffect, useState, useTransition } from "react";
import Pagination from "./Pagination";
import { useDebounce } from "@/hooks/useDebounce";
import { downloadCsv } from "@/lib/csv";
import { Attempt } from "@/lib/types";

const PAGE_SIZE = 25;

/**
 * Candidates tab — spreadsheet-like table of every candidate attempt with
 * search, delete and CSV download.
 *
 * Server-paged: the search box hits `GET /api/results?page&pageSize&q`
 * (300ms debounce). The CSV downloads use `?export=1` so the file contains
 * EVERY row matching the current search — not just the visible page.
 */
export default function ResultsTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Attempt[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState(false);
  // Multi-select for bulk delete (ids accumulate across pages).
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

    fetch(`/api/results?${params.toString()}`)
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

  async function handleDelete(row: Attempt) {
    if (!confirm(`Delete the record for "${row.candidate_name}" (${row.quiz_name})?`)) return;
    await fetch("/api/results", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id }),
    });
    onChanged();
  }

  async function handleDeleteSelected() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    if (
      !confirm(
        `Delete ${ids.length} selected record${ids.length === 1 ? "" : "s"}?\n\n` +
          "In-progress attempts are deleted too. This cannot be undone."
      )
    )
      return;
    const res = await fetch("/api/results", {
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

  /** Fetch every row matching a filter set (looped server-side via export=1). */
  async function fetchAllRows(params: { q?: string; email?: string }): Promise<Attempt[]> {
    const sp = new URLSearchParams();
    sp.set("export", "1");
    if (params.q) sp.set("q", params.q);
    if (params.email) sp.set("email", params.email);
    const res = await fetch(`/api/results?${sp.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    return Array.isArray(json.rows) ? (json.rows as Attempt[]) : [];
  }

  const CSV_HEADER = [
    "Candidate Name",
    "Email",
    "Phone Number",
    "Quiz Name Attended",
    "Marks Obtained",
    "Total Marks",
    "Passing Threshold",
    "Result",
    "Submitted At",
  ];

  function attemptToCsvRow(r: Attempt) {
    return [
      r.candidate_name,
      r.email,
      r.phone ?? "",
      r.quiz_name,
      r.marks_obtained,
      r.total_marks,
      r.passing_marks,
      r.passed ? "PASSED" : "FAILED",
      r.submitted_at ?? "",
    ];
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const allRows = await fetchAllRows({ q: debouncedSearch.trim() || undefined });
      if (allRows.length === 0) return;
      downloadCsv("candidates.csv", [CSV_HEADER, ...allRows.map(attemptToCsvRow)]);
    } catch (err) {
      alert(`CSV export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting(false);
    }
  }

  /** Download one candidate's full attempt history (all quizzes + marks). */
  async function exportCandidateCsv(email: string) {
    setExporting(true);
    try {
      const history = (await fetchAllRows({ email })).filter((r) => r.submitted_at);
      if (history.length === 0) return;
      // Prefer the name from their most recent record.
      const name = history[0]?.candidate_name ?? email;
      const header = [
        "Quiz Name Attended",
        "Marks Obtained",
        "Total Marks",
        "Score %",
        "Passing Threshold",
        "Result",
        "Submitted At",
      ];
      const lines = history.map((r) => [
        r.quiz_name,
        r.marks_obtained,
        r.total_marks,
        r.total_marks > 0 ? Math.round((r.marks_obtained / r.total_marks) * 100) : 0,
        r.passing_marks,
        r.passed ? "PASSED" : "FAILED",
        r.submitted_at ? new Date(r.submitted_at).toLocaleString() : "",
      ]);
      downloadCsv(`results-${email}.csv`, [
        ["Candidate Name", name],
        ["Email", email],
        [],
        header,
        ...lines,
      ]);
    } catch (err) {
      alert(`CSV export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const query = debouncedSearch.trim();
  const pageIds = rows.map((r) => r.id);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search candidates…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1); // new search → back to the first page
          }}
        />
        <span className="text-xs text-gray-500">
          {loading ? "Searching…" : `${total} record${total === 1 ? "" : "s"}`}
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
            onClick={exportCsv}
            disabled={exporting || total === 0}
            className="rounded bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
          >
            {exporting ? "Preparing CSV…" : "⬇ Download CSV"}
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
                  aria-label="Select all records on this page"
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
              <th className="px-3 py-2">Candidate Name</th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">Phone Number</th>
              <th className="px-3 py-2">Quiz Name Attended</th>
              <th className="px-3 py-2">Marks Obtained</th>
              <th className="px-3 py-2">Result</th>
              <th className="px-3 py-2">Submitted At</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-sm text-gray-400">
                  {query
                    ? "No records match your search."
                    : "No candidate records yet. Records appear here after a candidate completes an exam."}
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
                    aria-label={`Select record: ${r.candidate_name} — ${r.quiz_name}`}
                    checked={selected.has(r.id)}
                    onChange={() => toggleSelected(r.id)}
                  />
                </td>
                <td className="px-3 py-2 font-medium text-gray-900">{r.candidate_name}</td>
                <td className="px-3 py-2">{r.email}</td>
                <td className="px-3 py-2">{r.phone ?? "—"}</td>
                <td className="px-3 py-2">{r.quiz_name}</td>
                <td className="px-3 py-2 font-semibold text-gray-900">
                  {r.marks_obtained} / {r.total_marks}
                </td>
                <td className="px-3 py-2">
                  {r.submitted_at ? (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                        r.passed ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                      }`}
                    >
                      {r.passed ? "PASSED" : "FAILED"}
                    </span>
                  ) : (
                    <span className="rounded bg-yellow-100 px-1.5 py-0.5 text-[11px] font-semibold text-yellow-700">
                      IN PROGRESS
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-xs text-gray-500">
                  {r.submitted_at ? new Date(r.submitted_at).toLocaleString() : "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <button
                    onClick={() => exportCandidateCsv(r.email)}
                    disabled={exporting}
                    className="mr-3 text-xs font-medium text-green-700 hover:underline disabled:opacity-50"
                    title={`Download all attempted quizzes and marks for ${r.email}`}
                  >
                    ⬇ Results
                  </button>
                  <button
                    onClick={() => handleDelete(r)}
                    className="text-xs font-medium text-red-600 hover:underline"
                  >
                    Delete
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
        unit="records"
        onPageChange={setPage}
      />
    </div>
  );
}
