"use client";

import { useEffect, useState } from "react";
import { Assignment, Quiz } from "@/lib/types";

/**
 * Candidates tab — admin-assigned quizzes per candidate email.
 * The candidate portal has no quiz dropdown: candidates receive whatever
 * is assigned here, in assignment order, one pending exam at a time.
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
                  No assignments yet. Click &ldquo;Assign Quiz&rdquo; to give a candidate their
                  exam — candidates then just enter their details on the exam page.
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
                  </td>
                  <td className="px-3 py-2 text-xs text-gray-500">
                    {new Date(r.created_at).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right">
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
        <AssignModal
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

/** Assign one or more quizzes to a candidate email. */
function AssignModal({
  quizzes,
  onClose,
  onSaved,
}: {
  quizzes: Quiz[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [email, setEmail] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, quiz_ids: Array.from(selected) }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || `Save failed (HTTP ${res.status})`);
        return;
      }
      onSaved();
    } catch {
      setError("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  const inputCls =
    "w-full rounded border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-black outline-none focus:border-blue-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[90vh] w-full max-w-md flex-col rounded-lg bg-white shadow-xl">
        <div className="border-b border-gray-200 px-5 py-3 text-sm font-semibold text-gray-800">
          Assign Quiz to Candidate
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Candidate Email</span>
            <input
              className={inputCls}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="candidate@company.com"
              autoFocus
            />
            <span className="mt-1 block text-[11px] text-gray-400">
              The candidate enters this email on the exam page — their quiz starts automatically.
            </span>
          </label>

          <div>
            <span className="mb-1 block text-xs font-medium text-gray-600">
              Quizzes to assign (multiple allowed)
            </span>
            <div className="max-h-64 space-y-1.5 overflow-y-auto rounded border border-gray-200 p-2">
              {quizzes.map((z) => (
                <label
                  key={z.id}
                  className={`flex cursor-pointer items-start gap-2 rounded border px-2.5 py-2 text-xs ${
                    selected.has(z.id) ? "border-blue-500 bg-blue-50" : "border-gray-200"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={selected.has(z.id)}
                    onChange={() => toggle(z.id)}
                  />
                  <span>
                    <strong className="block text-gray-900">{z.quiz_name}</strong>
                    <span className="text-gray-500">
                      {z.total_questions} questions · passing {z.passing_percent}% ·{" "}
                      {z.timer_mode === "per_question" ? "timed per question" : "total time"}
                      {(z.question_count ?? 0) === 0 && (
                        <span className="ml-1 font-semibold text-red-500">· no questions yet</span>
                      )}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-gray-200 px-5 py-3">
          <span className="text-[11px] text-gray-400">{selected.size} selected</span>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={save}
              disabled={saving || !email.trim() || selected.size === 0}
              className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Assigning…" : "Assign"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
