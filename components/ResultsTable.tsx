"use client";

import { useEffect, useState, useTransition } from "react";
import Pagination from "./Pagination";
import { useDebounce } from "@/hooks/useDebounce";
import { downloadCsv } from "@/lib/csv";
import { Attempt, OPTION_LETTERS, Quiz } from "@/lib/types";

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
  const [quizFilter, setQuizFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState(""); // "" | in_progress | terminated | passed | failed
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [exporting, setExporting] = useState(false);
  // Multi-select for bulk delete (ids accumulate across pages).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [resuming, setResuming] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Admin resume of a terminated exam — the candidate continues from their
   * snapshot (answers, current question) with the remaining time as of
   * termination. */
  async function resumeAttempt(row: Attempt) {
    if (
      !confirm(
        `Resume the terminated exam for "${row.candidate_name}" (${row.quiz_name})?\n\n` +
          "They continue exactly where they left off — same questions, their saved answers, and the remaining time as of termination."
      )
    )
      return;
    setResuming(row.id);
    try {
      const res = await fetch("/api/results", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, resume: true }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        alert(json?.error || `Resume failed (HTTP ${res.status})`);
        return;
      }
      onChanged();
    } catch {
      alert("Network error — please try again");
    } finally {
      setResuming(null);
    }
  }

  /** Allow retake for one submitted attempt (via its email + quiz pair). */
  async function allowRetake(row: Attempt) {
    if (!row.quiz_id) {
      alert("This record has no linked quiz, so retake cannot be enabled for it.");
      return;
    }
    if (
      !confirm(
        `Allow retake of "${row.quiz_name}" for ${row.candidate_name} (${row.email})?\n\n` +
          "They can take the quiz again; this attempt stays in the records."
      )
    )
      return;
    const res = await fetch("/api/assignments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: row.email, quiz_id: row.quiz_id, allow_retake: true }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      alert(json?.error || `Update failed (HTTP ${res.status})`);
      return;
    }
    onChanged();
  }

  /** Bulk retake for the selected SUBMITTED records (via email + quiz pairs). */
  async function handleRetakeSelected() {
    const pairs = Array.from(selected)
      .map((id) => rows.find((r) => r.id === id))
      .filter((r): r is Attempt => Boolean(r) && Boolean(r!.submitted_at) && Boolean(r!.quiz_id))
      .map((r) => ({ email: r.email, quiz_id: r.quiz_id as string }));
    if (pairs.length === 0) {
      alert("Select submitted records to allow retakes (in-progress and terminated ones cannot be retaken yet).");
      return;
    }
    if (
      !confirm(
        `Allow retake for ${pairs.length} selected record${pairs.length === 1 ? "" : "s"}?\n\n` +
          "Those candidates can take the quiz again; their earlier attempts stay in the records."
      )
    )
      return;
    const res = await fetch("/api/assignments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pairs, allow_retake: true }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      alert(json?.error || `Update failed (HTTP ${res.status})`);
      return;
    }
    if (json?.notFound?.length > 0) {
      alert(
        `Retake enabled for ${json.updated} record(s). ` +
          `${json.notFound.length} had no current assignment (the quiz was unassigned) — re-assign it first.`
      );
    }
    setSelected(new Set());
    onChanged();
  }

  const debouncedSearch = useDebounce(search, 300);

  // Full quiz list for the filter dropdown (small table, legacy endpoint).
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
  }, [page, debouncedSearch, quizFilter, statusFilter, refreshToken, startTransition]);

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
  async function fetchAllRows(params: {
    q?: string;
    email?: string;
    quiz?: string;
    status?: string;
  }): Promise<Attempt[]> {
    const sp = new URLSearchParams();
    sp.set("export", "1");
    if (params.q) sp.set("q", params.q);
    if (params.email) sp.set("email", params.email);
    if (params.quiz) sp.set("quiz", params.quiz);
    if (params.status) sp.set("status", params.status);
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

  function attemptToCsvRow(r: Attempt): (string | number)[] {
    const graded = Boolean(r.submitted_at) || r.status === "submitted";
    return [
      r.candidate_name,
      r.email,
      r.phone ?? "",
      r.quiz_name,
      graded ? r.marks_obtained : "—",
      r.total_marks,
      r.passing_marks,
      graded ? (r.passed ? "PASSED" : "FAILED") : r.status === "terminated" ? "TERMINATED" : "IN PROGRESS",
      r.submitted_at ?? "",
    ];
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const allRows = await fetchAllRows({
        q: debouncedSearch.trim() || undefined,
        quiz: quizFilter || undefined,
        status: statusFilter || undefined,
      });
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

  // ---------------------------------------------------------------------
  // Detailed per-question answer report (their choice vs the correct one)
  // ---------------------------------------------------------------------

  interface DetailRow {
    candidate_name: string;
    email: string;
    phone: string | null;
    quiz_name: string;
    submitted_at: string | null;
    status: string | null;
    marks_obtained: number;
    total_marks: number;
    passed: boolean;
    question_no: number;
    question_text: string | null;
    difficulty: string | null;
    their_option: number | null;
    their_answer: string | null;
    correct_option: number | null;
    correct_answer: string | null;
    is_correct: boolean | null;
    question_marks: number | null;
  }

  /** "B) option text" or "— (not answered)"; deleted questions show "—". */
  function fmtAnswer(option: number | null, text: string | null): string {
    if (option == null || option < 1) return "— (not answered)";
    if (!text) return "— (question deleted)";
    return `${OPTION_LETTERS[option - 1] ?? option}) ${text}`;
  }

  /** Result column: only SUBMITTED attempts are graded — going exams show
   * IN PROGRESS and terminated ones TERMINATED, never a score or FAILED. */
  function fmtAttemptState(r: { submitted_at: string | null; status: string | null; passed: boolean }): string {
    if (r.submitted_at || r.status === "submitted") return r.passed ? "PASSED" : "FAILED";
    if (r.status === "terminated") return "TERMINATED";
    return "IN PROGRESS";
  }

  function detailCsvRow(r: DetailRow): (string | number)[] {
    const graded = Boolean(r.submitted_at) || r.status === "submitted";
    return [
      r.candidate_name,
      r.email,
      r.phone ?? "",
      r.quiz_name,
      r.submitted_at
        ? new Date(r.submitted_at).toLocaleString()
        : r.status === "terminated"
          ? "(terminated)"
          : "(in progress)",
      fmtAttemptState(r),
      graded ? `${r.marks_obtained} / ${r.total_marks}` : "—",
      r.question_no,
      r.difficulty ?? "",
      r.question_text ?? "(deleted question)",
      fmtAnswer(r.their_option, r.their_answer),
      fmtAnswer(r.correct_option, r.correct_answer),
      r.is_correct === true ? "Correct" : r.is_correct === false ? "Wrong" : "Not answered",
      r.question_marks ?? "",
    ];
  }

  const DETAIL_HEADER = [
    "Candidate Name",
    "Email",
    "Phone",
    "Quiz",
    "Submitted At",
    "Result",
    "Marks",
    "Q#",
    "Difficulty",
    "Question",
    "Their Answer",
    "Correct Answer",
    "Outcome",
    "Q Marks",
  ];

  /**
   * Download the detailed report — for specific attempt ids, or (ids=null)
   * for every attempt matching the current search. One row per question:
   * their chosen option, the correct option, and the outcome.
   */
  async function exportDetailedReport(ids: string[] | null) {
    setExporting(true);
    try {
      const sp = new URLSearchParams();
      if (ids) sp.set("ids", ids.join(","));
      else {
        // "(All)" mode: every attempt matching the current search + filters.
        if (query) sp.set("q", query);
        if (quizFilter) sp.set("quiz", quizFilter);
        if (statusFilter) sp.set("status", statusFilter);
      }
      const res = await fetch(`/api/results/report?${sp.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const detailRows = (Array.isArray(json.rows) ? json.rows : []) as DetailRow[];
      if (detailRows.length === 0) {
        alert("No answered questions to report for this selection.");
        return;
      }
      const stamp = new Date().toISOString().slice(0, 10);
      const fname = ids && ids.length === 1
        ? `detailed-report_${detailRows[0].email.replace(/[^a-z0-9@._-]/gi, "_")}_${stamp}.csv`
        : `detailed-report_${ids ? "selected" : "all"}_${stamp}.csv`;
      downloadCsv(fname, [DETAIL_HEADER, ...detailRows.map(detailCsvRow)]);
    } catch (err) {
      alert(`Detailed report failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting(false);
    }
  }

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
          <option value="in_progress">In progress</option>
          <option value="terminated">Terminated</option>
          <option value="passed">Passed</option>
          <option value="failed">Failed</option>
        </select>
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
                onClick={handleRetakeSelected}
                className="rounded bg-purple-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-purple-700"
                title="Mark the quizzes for the selected submitted records eligible for retaking"
              >
                ↻ Allow Retake ({selected.size})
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
            onClick={() => exportDetailedReport(selected.size > 0 ? Array.from(selected) : null)}
            disabled={exporting || (selected.size === 0 && total === 0)}
            className="rounded bg-purple-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-purple-700 disabled:opacity-50"
            title={
              selected.size > 0
                ? "One row per question for the selected records: their chosen option, the correct option, and the outcome"
                : "One row per question for every record matching the current search: their chosen option, the correct option, and the outcome"
            }
          >
            {exporting
              ? "Preparing report…"
              : selected.size > 0
                ? `📋 Detailed Report (${selected.size})`
                : "📋 Detailed Report (All)"}
          </button>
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
                  {query || quizFilter || statusFilter
                    ? "No records match your filters."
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
                  ) : r.status === "terminated" ? (
                    <span
                      className="rounded bg-orange-100 px-1.5 py-0.5 text-[11px] font-semibold text-orange-700"
                      title={`Terminated ${r.terminated_at ? new Date(r.terminated_at).toLocaleString() : ""} — the candidate left the exam tab`}
                    >
                      TERMINATED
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
                  {r.status === "terminated" && !r.submitted_at && (
                    <button
                      onClick={() => resumeAttempt(r)}
                      disabled={resuming === r.id}
                      className="mr-3 text-xs font-medium text-orange-600 hover:underline disabled:opacity-50"
                      title="Resume this terminated exam — the candidate continues from their snapshot (answers, current question) with the remaining time as of termination"
                    >
                      {resuming === r.id ? "Resuming…" : "▶ Resume"}
                    </button>
                  )}
                  {r.submitted_at && r.quiz_id && (
                    <button
                      onClick={() => allowRetake(r)}
                      className="mr-3 text-xs font-medium text-purple-700 hover:underline"
                      title={`Mark "${r.quiz_name}" as eligible for retaking by ${r.email}`}
                    >
                      ↻ Retake
                    </button>
                  )}
                  <button
                    onClick={() => exportDetailedReport([r.id])}
                    disabled={exporting}
                    className="mr-3 text-xs font-medium text-purple-700 hover:underline disabled:opacity-50"
                    title={`Per-question report for this attempt: chosen option vs correct option`}
                  >
                    📋 Detail
                  </button>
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
