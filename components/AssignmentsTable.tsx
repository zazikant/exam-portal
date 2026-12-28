"use client";

import { useEffect, useState } from "react";
import AssignQuizModal from "./AssignQuizModal";
import { Assignment, Quiz } from "@/lib/types";

/**
 * Candidates tab — quiz assignments per candidate email. The candidate portal
 * has no quiz dropdown: candidates see exactly what is assigned here.
 */
export default function AssignmentsTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Assignment[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showModal, setShowModal] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [aRes, zRes] = await Promise.all([
          fetch("/api/assignments"),
          fetch("/api/quizzes"),
        ]);
        const aJson = await aRes.json();
        const zJson = await zRes.json();
        if (!cancelled) {
          setRows(Array.isArray(aJson.assignments) ? aJson.assignments : []);
          setQuizzes(Array.isArray(zJson.quizzes) ? zJson.quizzes : []);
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

  const q = search.trim().toLowerCase();
  const filtered = q ? rows.filter((r) => r.email.includes(q)) : rows;
  const pendingCount = rows.filter((r) => !r.completed).length;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search by email…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="text-xs text-gray-500">
          {pendingCount} pending assignment{pendingCount === 1 ? "" : "s"}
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
            {loading && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-gray-400">
                  No assignments{q ? " match your search" : " yet"}. Click{" "}
                  &ldquo;Assign Quiz&rdquo; (or use the candidates list above) to give a
                  candidate their exam.
                </td>
              </tr>
            )}
            {!loading &&
              filtered.map((r) => (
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
