"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ExamCard,
  ExamStartResponse,
  ExamSubmitResponse,
  OPTION_LETTERS,
  TimerMode,
} from "@/lib/types";

type Step = "register" | "quizzes" | "exam" | "result";

export default function ExamPage() {
  const [step, setStep] = useState<Step>("register");

  // Registration form
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [formError, setFormError] = useState("");
  const [starting, setStarting] = useState(false);

  // "My exams" cards
  const [cards, setCards] = useState<ExamCard[]>([]);
  const [cardsLoading, setCardsLoading] = useState(false);

  // Exam session
  const [attemptId, setAttemptId] = useState("");
  const [quizName, setQuizName] = useState("");
  const [timerMode, setTimerMode] = useState<TimerMode>("total");
  const [examTotalSeconds, setExamTotalSeconds] = useState(0);
  const [questions, setQuestions] = useState<ExamStartResponse["questions"]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [current, setCurrent] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Result
  const [result, setResult] = useState<ExamSubmitResponse | null>(null);
  const [pendingAfter, setPendingAfter] = useState(0);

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

  // Per-question mode: arm a fresh countdown whenever the current question changes
  // (covers the first question too, when the exam starts).
  useEffect(() => {
    if (step !== "exam" || timerMode !== "per_question") return;
    const q = questions[current];
    if (!q) return;
    endsAtRef.current = Date.now() + q.duration_seconds * 1000;
    queueMicrotask(() => setSecondsLeft(q.duration_seconds));
  }, [step, timerMode, current, questions]);

  // Total mode: arm the whole-exam countdown when the exam starts.
  useEffect(() => {
    if (step !== "exam" || timerMode !== "total" || examTotalSeconds <= 0) return;
    endsAtRef.current = Date.now() + examTotalSeconds * 1000;
    queueMicrotask(() => setSecondsLeft(examTotalSeconds));
  }, [step, timerMode, examTotalSeconds]);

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

  /** Registration → load the candidate's quiz cards. */
  async function viewExams() {
    setFormError("");
    if (!name.trim()) return setFormError("Please enter your name");
    if (!email.trim()) return setFormError("Please enter your email");

    setCardsLoading(true);
    try {
      const res = await fetch(`/api/exam/available?email=${encodeURIComponent(email)}`);
      const json = await res.json();
      if (!res.ok) {
        setFormError(json?.error || `Could not load your exams (HTTP ${res.status})`);
        return;
      }
      setCards(Array.isArray(json.cards) ? json.cards : []);
      setStep("quizzes");
    } catch {
      setFormError("Network error — please try again");
    } finally {
      setCardsLoading(false);
    }
  }

  /** Start the exam for a chosen quiz card. */
  async function startCard(card: ExamCard) {
    setFormError("");
    if (card.status === "completed") return;
    if (card.question_count === 0) {
      alert("This quiz has no questions yet. Please contact the administrator.");
      return;
    }

    setStarting(true);
    try {
      const res = await fetch("/api/exam/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidate_name: name,
          email,
          phone,
          quiz_id: card.quiz_id,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(json?.error || `Could not start the exam (HTTP ${res.status})`);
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
      setPendingAfter(data.pending_after ?? 0);
      setExamTotalSeconds(data.duration_seconds);
      setStep("exam");
    } catch {
      alert("Network error — please try again");
    } finally {
      setStarting(false);
    }
  }

  /** From the result screen back to the (refreshed) exam list. */
  async function backToExams() {
    setResult(null);
    setCardsLoading(true);
    try {
      const res = await fetch(`/api/exam/available?email=${encodeURIComponent(email)}`);
      const json = await res.json();
      setCards(Array.isArray(json.cards) ? json.cards : []);
      setStep("quizzes");
    } catch {
      setStep("quizzes");
    } finally {
      setCardsLoading(false);
    }
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");
  const answeredCount = Object.keys(answers).length;
  const noGoingBack = timerMode === "per_question";

  const fmtSecs = (s: number) =>
    s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ""}`;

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
            Enter your details to see the quizzes available to you — quizzes assigned to your
            email, plus the administrator&apos;s default quiz. Questions are randomized on every
            attempt.
          </p>
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Full Name</span>
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">
                Email (the one your exams were assigned to)
              </span>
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
            {formError && <p className="text-xs text-red-600">{formError}</p>}
            <button
              onClick={viewExams}
              disabled={cardsLoading}
              className="w-full rounded bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {cardsLoading ? "Loading your exams…" : "View My Exams →"}
            </button>
          </div>
        </div>
      )}

      {step === "quizzes" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-gray-900">Hi {name.split(" ")[0]} 👋</h2>
              <p className="text-xs text-gray-500">
                Your available quizzes — start whichever is pending.
              </p>
            </div>
            <button
              onClick={() => setStep("register")}
              className="text-xs text-gray-500 hover:underline"
            >
              Not you? Change details
            </button>
          </div>

          {cardsLoading && (
            <p className="py-10 text-center text-sm text-gray-400">Loading your exams…</p>
          )}

          {!cardsLoading && cards.length === 0 && (
            <div className="rounded-lg border border-gray-200 bg-white p-10 text-center">
              <p className="text-sm text-gray-500">
                No quizzes are available for your email yet, and no default quiz is configured.
                Please contact the administrator.
              </p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {!cardsLoading &&
              cards.map((card) => {
                const completed = card.status === "completed";
                const notReady = card.question_count === 0;
                return (
                  <div
                    key={card.quiz_id}
                    className={`flex flex-col rounded-lg border bg-white p-5 shadow-sm ${
                      completed ? "border-gray-200 opacity-75" : "border-gray-200"
                    }`}
                  >
                    <div className="mb-1 flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-gray-900">{card.quiz_name}</h3>
                      {card.source === "default" && !completed && (
                        <span className="shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700">
                          Default
                        </span>
                      )}
                    </div>
                    <p className="mb-3 text-xs text-gray-500">
                      {card.total_questions} question{card.total_questions === 1 ? "" : "s"}{" "}
                      {card.total_questions < card.question_count
                        ? `drawn randomly from a bank of ${card.question_count} · `
                        : "· "}
                      passing {card.passing_percent}% ·{" "}
                      {card.timer_mode === "per_question" ? (
                        <span title="Each question has its own time limit; no going back">
                          timed per question
                        </span>
                      ) : (
                        "single timer"
                      )}
                    </p>

                    {completed ? (
                      <div className="mt-auto">
                        <p className="text-sm font-semibold text-gray-900">
                          {card.marks_obtained} / {card.total_marks} marks
                        </p>
                        <span
                          className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                            card.passed ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                          }`}
                        >
                          {card.passed ? "PASSED" : "FAILED"} · COMPLETED
                        </span>
                      </div>
                    ) : (
                      <button
                        onClick={() => startCard(card)}
                        disabled={starting || notReady}
                        title={notReady ? "This quiz has no questions yet" : undefined}
                        className="mt-auto rounded bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        {notReady ? "Not ready yet" : "Start Exam →"}
                      </button>
                    )}
                  </div>
                );
              })}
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
              {noGoingBack && ` · ${fmtSecs(questions[current].duration_seconds)} limit`}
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

          {pendingAfter > 0 && (
            <p className="mt-4 rounded bg-blue-50 px-3 py-2 text-xs text-blue-700">
              You have {pendingAfter} more assigned exam{pendingAfter === 1 ? "" : "s"} waiting.
            </p>
          )}

          <div className="mt-8 flex justify-center gap-2">
            <button
              onClick={backToExams}
              className="rounded bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              ← Back to My Exams
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
