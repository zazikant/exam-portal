"use client";

import { useState } from "react";
import { Quiz } from "@/lib/types";

/** Add/Edit quiz modal — Quiz Name, Total Questions, Passing Marks. */
export default function QuizModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: Quiz | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [quizName, setQuizName] = useState(initial?.quiz_name ?? "");
  const [totalQuestions, setTotalQuestions] = useState(String(initial?.total_questions ?? 40));
  const [passingMarks, setPassingMarks] = useState(String(initial?.passing_marks ?? 20));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/quizzes", {
        method: initial ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: initial?.id,
          quiz_name: quizName,
          total_questions: Number(totalQuestions),
          passing_marks: Number(passingMarks),
        }),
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
      <div className="w-full max-w-md rounded-lg bg-white shadow-xl">
        <div className="border-b border-gray-200 px-5 py-3 text-sm font-semibold text-gray-800">
          {initial ? "Edit Quiz" : "Add Quiz"}
        </div>
        <div className="space-y-4 px-5 py-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Quiz Name</span>
            <input
              className={inputCls}
              value={quizName}
              onChange={(e) => setQuizName(e.target.value)}
              placeholder="e.g. Java Basics — Mock Test 1"
              autoFocus
            />
          </label>
          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Total Number of Questions</span>
              <input
                className={inputCls}
                type="number"
                min={1}
                value={totalQuestions}
                onChange={(e) => setTotalQuestions(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Passing Marks</span>
              <input
                className={inputCls}
                type="number"
                min={0}
                value={passingMarks}
                onChange={(e) => setPassingMarks(e.target.value)}
              />
            </label>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save Quiz"}
          </button>
        </div>
      </div>
    </div>
  );
}
