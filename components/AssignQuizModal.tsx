"use client";

import { useMemo, useState } from "react";
import { Quiz } from "@/lib/types";

/** Assign one or more quizzes to a candidate email (shared by Candidates + Assignments). */
export default function AssignQuizModal({
  quizzes,
  initialEmail,
  onClose,
  onSaved,
}: {
  quizzes: Quiz[];
  initialEmail?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [email, setEmail] = useState(initialEmail ?? "");
  const [quizSearch, setQuizSearch] = useState("");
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

  // Search filter — matches the quiz name (case-insensitive substring).
  const query = quizSearch.trim().toLowerCase();
  const visible = useMemo(
    () => (query ? quizzes.filter((z) => z.quiz_name.toLowerCase().includes(query)) : quizzes),
    [quizzes, query]
  );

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
              The candidate enters this email on the exam page and sees these quizzes.
            </span>
          </label>

          <div>
            <span className="mb-1 block text-xs font-medium text-gray-600">
              Quizzes to assign (multiple allowed)
            </span>
            {/* Search box — sticks above the scrollable quiz list */}
            <div className="sticky top-0 z-10 mb-2 bg-white pb-1">
              <input
                className={inputCls}
                value={quizSearch}
                onChange={(e) => setQuizSearch(e.target.value)}
                placeholder={`Search ${quizzes.length} quizzes…`}
              />
              {query && (
                <span className="mt-1 block text-[11px] text-gray-400">
                  {visible.length} of {quizzes.length} quizzes match
                </span>
              )}
            </div>
            <div className="max-h-64 space-y-1.5 overflow-y-auto rounded border border-gray-200 p-2">
              {visible.length === 0 && (
                <p className="px-2 py-4 text-center text-xs text-gray-400">
                  No quizzes match &ldquo;{quizSearch.trim()}&rdquo;.
                </p>
              )}
              {visible.map((z) => (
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
                      {z.is_default && (
                        <span className="ml-1 font-semibold text-amber-600">· default</span>
                      )}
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
