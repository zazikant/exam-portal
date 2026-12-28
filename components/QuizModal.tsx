"use client";

import { useState } from "react";
import { Quiz, TimerMode } from "@/lib/types";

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
  const [passingPercent, setPassingPercent] = useState(String(initial?.passing_percent ?? 40));
  const [timerMode, setTimerMode] = useState<TimerMode>(initial?.timer_mode ?? "total");
  const [selectRandom, setSelectRandom] = useState(initial?.select_random ?? true);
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
          passing_percent: Number(passingPercent),
          timer_mode: timerMode,
          select_random: selectRandom,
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
            <div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">
                  Questions per Exam (taken from the bank)
                </span>
                <input
                  className={inputCls}
                  type="number"
                  min={1}
                  value={totalQuestions}
                  onChange={(e) => setTotalQuestions(e.target.value)}
                />
                <span className="mt-1 block text-[11px] text-gray-400">
                  How many questions to take from this quiz&apos;s question bank for each
                  candidate.
                  {initial
                    ? ` Bank currently has ${initial.question_count ?? 0} question${
                        (initial.question_count ?? 0) === 1 ? "" : "s"
                      }.`
                    : " Add questions in the Question Bank tab after saving."}
                </span>
                {initial &&
                  Number(totalQuestions) > (initial.question_count ?? 0) && (
                    <span className="mt-1 block text-[11px] font-medium text-amber-600">
                      The bank has only {initial.question_count ?? 0} questions — candidates
                      will get all of them until you add more.
                    </span>
                  )}
              </label>
              <label className="mt-2 flex cursor-pointer items-start gap-2 rounded border border-gray-200 px-2.5 py-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={selectRandom}
                  onChange={(e) => setSelectRandom(e.target.checked)}
                />
                <span className="text-xs text-gray-600">
                  <strong className="block text-gray-900">Select Random Questions</strong>
                  Each candidate gets a <strong>different random set</strong> drawn from the
                  bank. Unchecked: everyone gets the first N questions in bank order.
                </span>
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Passing Percentage (%)</span>
              <input
                className={inputCls}
                type="number"
                min={0}
                max={100}
                value={passingPercent}
                onChange={(e) => setPassingPercent(e.target.value)}
              />
              <span className="mt-1 block text-[11px] text-gray-400">
                Candidates pass at {passingPercent || 0}&percnt; of the total marks.
              </span>
            </label>
          </div>

          <fieldset>
            <span className="mb-1 block text-xs font-medium text-gray-600">Timing Mode</span>
            <div className="space-y-2">
              <label
                className={`flex cursor-pointer gap-2 rounded border px-3 py-2 ${
                  timerMode === "total" ? "border-blue-500 bg-blue-50" : "border-gray-200"
                }`}
              >
                <input
                  type="radio"
                  name="timer_mode"
                  className="mt-0.5"
                  checked={timerMode === "total"}
                  onChange={() => setTimerMode("total")}
                />
                <span className="text-xs text-gray-700">
                  <strong className="block text-gray-900">Total exam time</strong>
                  One countdown for the whole exam (sum of the question durations).
                  Candidates can move back and forth between questions.
                </span>
              </label>
              <label
                className={`flex cursor-pointer gap-2 rounded border px-3 py-2 ${
                  timerMode === "per_question" ? "border-blue-500 bg-blue-50" : "border-gray-200"
                }`}
              >
                <input
                  type="radio"
                  name="timer_mode"
                  className="mt-0.5"
                  checked={timerMode === "per_question"}
                  onChange={() => setTimerMode("per_question")}
                />
                <span className="text-xs text-gray-700">
                  <strong className="block text-gray-900">Per-question time limit</strong>
                  Each question has its own countdown (its duration). Once a candidate
                  moves ahead they <strong>cannot go back</strong>; time left over is
                  not carried forward.
                </span>
              </label>
            </div>
          </fieldset>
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
