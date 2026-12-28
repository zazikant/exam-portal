"use client";

import { useEffect, useState } from "react";
import { downloadCsv } from "@/lib/csv";
import { Attempt } from "@/lib/types";

/**
 * Candidates tab — spreadsheet-like table of every candidate attempt with
 * search, delete and CSV download.
 */
export default function ResultsTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Attempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/results");
        const json = await res.json();
        if (!cancelled) {
          setRows(Array.isArray(json.results) ? json.results : []);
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

  const q = search.trim().toLowerCase();
  const filtered = q
    ? rows.filter((r) =>
        [r.candidate_name, r.email, r.phone ?? "", r.quiz_name]
          .join(" ")
          .toLowerCase()
          .includes(q)
      )
    : rows;

  async function handleDelete(row: Attempt) {
    if (!confirm(`Delete the record for "${row.candidate_name}" (${row.quiz_name})?`)) return;
    await fetch("/api/results", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id }),
    });
    onChanged();
  }

  function exportCsv() {
    const header = [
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
    const lines = filtered.map((r) => [
      r.candidate_name,
      r.email,
      r.phone ?? "",
      r.quiz_name,
      r.marks_obtained,
      r.total_marks,
      r.passing_marks,
      r.passed ? "PASSED" : "FAILED",
      r.submitted_at ?? "",
    ]);
    downloadCsv("candidates.csv", [header, ...lines]);
  }

  /** Download one candidate's full attempt history (all quizzes + marks). */
  function exportCandidateCsv(email: string) {
    const history = rows.filter(
      (r) => r.email.toLowerCase() === email.toLowerCase() && r.submitted_at
    );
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
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search candidates…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="text-xs text-gray-500">
          {filtered.length} record{filtered.length === 1 ? "" : "s"}
        </span>
        <div className="ml-auto flex gap-2">
          <button
            onClick={exportCsv}
            disabled={filtered.length === 0}
            className="rounded bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
          >
            ⬇ Download CSV
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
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
            {loading && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-sm text-gray-400">
                  No candidate records yet. Records appear here after a candidate completes an exam.
                </td>
              </tr>
            )}
            {!loading &&
              filtered.map((r) => (
                <tr key={r.id} className="border-b border-gray-100 text-gray-700 hover:bg-gray-50">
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
                      className="mr-3 text-xs font-medium text-green-700 hover:underline"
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
    </div>
  );
}
