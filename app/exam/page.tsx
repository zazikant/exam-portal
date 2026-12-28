"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ExamStartResponse,
  ExamSubmitResponse,
  OPTION_LETTERS,
  Quiz,
  TimerMode,
} from "@/lib/types";

type Step = "register" | "exam" | "result";

export default function ExamPage() {
  const [step, setStep] = useState<Step>("register");

  // Registration form
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [quizId, setQuizId] = useState("");
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [formError, setFormError] = useState("");
  const [starting, setStarting] = useState(false);

  // Exam session
  const [attemptId, setAttemptId] = useState("");
  const [quizName, setQuizName] = useState("");
  const [timerMode, setTimerMode] = useState<TimerMode>("total");
  const [questions, setQuestions] = useState<ExamStartResponse["questions"]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [current, setCurrent] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Result
  const [result, setResult] = useState<ExamSubmitResponse | null>(null);

  // Refs read by the timer callback (kept in sync via effects, never during render).
  const answersRef = useRef<Record<string, number>>({});
  const attemptIdRef = useRef("");
  const submittedRef = useRef(false);
  // Absolute end-timestamp of the active countdown (whole exam or current question).
  const endsAtRef = useRef(0);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(() => {
    attemptIdRef.current = attemptId;
  }, [attemptId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quizzes");
        const json = await res.json();
        if (!cancelled) {
          const list: Quiz[] = Array.isArray(json.quizzes) ? json.quizzes : [];
          setQuizzes(list);
          if (list.length > 0) setQuizId(list[0].id);
        }
      } catch {
        /* quiz list stays empty; form shows an error on submit */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const submitExam = useCallback(async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    try {
      const res = await fetch("/api/exam/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attempt_id: attemptIdRef.current, answers: answersRef.current }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(json?.error || `Submit failed (HTTP ${res.status})`);
        submittedRef.current = false;
        setSubmitting(false);
        return;
      }
      setResult(json as ExamSubmitResponse);
      setStep("result");
    } catch {
      alert("Network error while submitting — please try again");
      submittedRef.current = false;
      setSubmitting(false);
    }
  }, []);

  /** Per-question mode: move to the next question, or submit on the last one. */
  const advance = useCallback(() => {
    if (current < questions.length - 1) {
      setCurrent((c) => c + 1);
    } else {
      void submitExam();
    }
  }, [current, questions.length, submitExam]);

  // Per-question mode: arm a fresh countdown whenever the current question changes.
  useEffect(() => {
    if (step !== "exam" || timerMode !== "per_question") return;
    const q = questions[current];
    if (!q) return;
    endsAtRef.current = Date.now() + q.duration_seconds * 1000;
    queueMicrotask(() => setSecondsLeft(q.duration_seconds));
  }, [step, timerMode, current, questions]);

  // Shared 1s countdown. At zero: auto-submit (total mode) or auto-advance
  // (per-question mode; advancing off the last question submits).
  useEffect(() => {
    if (step !== "exam") return;
    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((endsAtRef.current - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        clearInterval(interval);
        if (timerMode === "per_question") advance();
        else void submitExam();
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [step, timerMode, current, submitExam, advance]);

  async function startExam() {
    setFormError("");
    if (!name.trim()) return setFormError("Please enter your name");
    if (!email.trim()) return setFormError("Please enter your email");
    if (!quizId) return setFormError("Please select a quiz");

    setStarting(true);
    try {
      const res = await fetch("/api/exam/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidate_name: name,
          email,
          phone,
          quiz_id: quizId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFormError(json?.error || `Could not start the exam (HTTP ${res.status})`);
        return;
      }
      const data = json as ExamStartResponse;
      submittedRef.current = false;
      setAttemptId(data.attempt_id);
      attemptIdRef.current = data.attempt_id;
      setQuizName(data.quiz_name);
      setTimerMode(data.timer_mode);
      setQuestions(data.questions);
      setAnswers({});
      setCurrent(0);
      if (data.timer_mode === "total") {
        endsAtRef.current = Date.now() + data.duration_seconds * 1000;
        setSecondsLeft(data.duration_seconds);
      } else if (data.questions[0]) {
        endsAtRef.current = Date.now() + data.questions[0].duration_seconds * 1000;
        setSecondsLeft(data.questions[0].duration_seconds);
      }
      setStep("exam");
    } catch {
      setFormError("Network error — please try again");
    } finally {
      setStarting(false);
    }
  }

  function retake() {
    setResult(null);
    setStep("register");
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");
  const answeredCount = Object.keys(answers).length;
  const noGoingBack = timerMode === "per_question";

  const inputCls =
    "w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm text-black outline-none focus:border-blue-500";

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <header className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-900">Online Examination</h1>
        <Link href="/" className="text-sm text-gray-500 hover:underline">
          Admin Backend
        </Link>
      </header>

      {step === "register" && (
        <div className="mx-auto max-w-md rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-1 text-base font-semibold text-gray-800">Candidate Details</h2>
          <p className="mb-4 text-xs text-gray-500">
            Questions are randomized on every attempt. You pass at the quiz&apos;s passing
            percentage of the total marks.
          </p>
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Full Name</span>
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Email</span>
              <input
                className={inputCls}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Phone Number</span>
              <input className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Quiz</span>
              <select className={inputCls} value={quizId} onChange={(e) => setQuizId(e.target.value)}>
                {quizzes.length === 0 && <option value="">No quizzes available yet</option>}
                {quizzes.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.quiz_name} — {z.total_questions} questions ·{" "}
                    {z.timer_mode === "per_question"
                      ? "timed per question, no going back"
                      : "single timer, free navigation"}
                  </option>
                ))}
              </select>
            </label>
            {formError && <p className="text-xs text-red-600">{formError}</p>}
            <button
              onClick={startExam}
              disabled={starting || !quizId}
              className="w-full rounded bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {starting ? "Preparing your exam…" : "Start Exam"}
            </button>
          </div>
        </div>
      )}

      {step === "exam" && questions.length > 0 && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">{quizName}</p>
              <p className="text-xs text-gray-500">
                Question {current + 1} of {questions.length} · {answeredCount} answered
                {noGoingBack ? " · you cannot go back" : ""}
              </p>
            </div>
            <div
              className={`rounded px-3 py-1 font-mono text-sm font-bold ${
                secondsLeft < 60 ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-700"
              }`}
            >
              {noGoingBack ? "⏱ question " : "⏱ "}
              {mm}:{ss}
            </div>
          </div>

          {/* progress dots — clickable in total mode, read-only in per-question mode */}
          <div className="mb-4 flex flex-wrap gap-1.5">
            {questions.map((q, i) => (
              <button
                key={q.id}
                onClick={() => {
                  if (!noGoingBack) setCurrent(i);
                }}
                disabled={noGoingBack}
                className={`h-7 w-7 rounded text-xs font-semibold ${
                  i === current
                    ? "bg-blue-600 text-white"
                    : answers[q.id]
                      ? "bg-green-100 text-green-700"
                      : "bg-gray-100 text-gray-500"
                } ${noGoingBack ? "cursor-default" : "hover:bg-gray-200"}`}
                title={noGoingBack ? "Locked — this quiz does not allow going back" : undefined}
              >
                {i + 1}
              </button>
            ))}
          </div>

          <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-400">
              Question {current + 1} · {questions[current].marks} mark
              {questions[current].marks === 1 ? "" : "s"}
              {noGoingBack && ` · ${questions[current].duration_seconds / 60} min limit`}
            </p>
            <p className="mb-4 text-base font-medium text-gray-900">
              {questions[current].question_text}
            </p>
            <div className="space-y-2">
              {questions[current].options.map((opt, i) => (
                <label
                  key={i}
                  className={`flex cursor-pointer items-start gap-3 rounded border px-3 py-2.5 text-sm ${
                    answers[questions[current].id] === i + 1
                      ? "border-blue-500 bg-blue-50 text-gray-900"
                      : "border-gray-200 hover:bg-gray-50 text-gray-700"
                  }`}
                >
                  <input
                    type="radio"
                    className="mt-0.5"
                    name={`q-${questions[current].id}`}
                    checked={answers[questions[current].id] === i + 1}
                    onChange={() =>
                      setAnswers((prev) => ({ ...prev, [questions[current].id]: i + 1 }))
                    }
                  />
                  <span>
                    <strong className="mr-1.5">{OPTION_LETTERS[i]}.</strong>
                    {opt}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between">
            {!noGoingBack ? (
              <button
                onClick={() => setCurrent((c) => Math.max(0, c - 1))}
                disabled={current === 0}
                className="rounded border border-gray-300 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40"
              >
                ← Previous
              </button>
            ) : (
              <span className="text-xs italic text-gray-400">
                This quiz is timed per question — once you move ahead, you cannot return.
              </span>
            )}
            {current < questions.length - 1 ? (
              <button
                onClick={() => setCurrent((c) => Math.min(questions.length - 1, c + 1))}
                className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                Next →
              </button>
            ) : (
              <button
                onClick={() => {
                  if (
                    answeredCount < questions.length &&
                    !confirm(
                      `You have answered ${answeredCount} of ${questions.length} questions. Submit anyway?`
                    )
                  )
                    return;
                  void submitExam();
                }}
                disabled={submitting}
                className="rounded bg-green-600 px-5 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
              >
                {submitting ? "Submitting…" : "Submit Exam"}
              </button>
            )}
          </div>
        </div>
      )}

      {step === "result" && result && (
        <div className="mx-auto max-w-md rounded-lg border border-gray-200 bg-white p-8 text-center shadow-sm">
          <p className="text-sm text-gray-500">{result.quiz_name}</p>
          <p className="mt-1 text-lg font-semibold text-gray-900">{result.candidate_name}</p>

          <div
            className={`mx-auto my-6 flex h-28 w-28 flex-col items-center justify-center rounded-full ${
              result.passed ? "bg-green-100" : "bg-red-100"
            }`}
          >
            <span
              className={`text-2xl font-extrabold ${result.passed ? "text-green-700" : "text-red-700"}`}
            >
              {result.passed ? "PASSED" : "FAILED"}
            </span>
          </div>

          <p className="text-3xl font-extrabold text-gray-900">
            {result.marks_obtained}
            <span className="text-lg font-medium text-gray-400"> / {result.total_marks}</span>
          </p>
          <p className="mt-2 text-sm text-gray-500">
            Correct answers: {result.correct_count} of {result.total_questions} · Passing
            threshold: {result.passing_marks} marks
          </p>
          <p className="mt-1 text-sm text-gray-500">
            Score:{" "}
            {result.total_marks > 0
              ? Math.round((result.marks_obtained / result.total_marks) * 100)
              : 0}
            %
          </p>

          <div className="mt-8 flex justify-center gap-2">
            <button
              onClick={retake}
              className="rounded border border-gray-300 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50"
            >
              Take Another Exam
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
