"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ExamCard,
  ExamStartResponse,
  ExamSubmitResponse,
  OPTION_LETTERS,
  TimerMode,
} from "@/lib/types";

type Step = "login" | "quizzes" | "exam" | "result";

export default function ExamPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen flex-1 items-center justify-center bg-white text-sm text-gray-400">
          Loading…
        </div>
      }
    >
      <ExamApp />
    </Suspense>
  );
}

/** Reads ?email= (prefilled after registration). */
function ExamApp() {
  const params = useSearchParams();
  const [step, setStep] = useState<Step>("login");

  // Login (email only) — the candidate must be registered first.
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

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
  // Anti-cheat: set when the exam tab lost visibility — blocks the exam UI
  // with a termination modal until the admin resumes it.
  const [terminated, setTerminated] = useState(false);

  // Result
  const [result, setResult] = useState<ExamSubmitResponse | null>(null);
  const [pendingAfter, setPendingAfter] = useState(0);

  // Refs read by the timer callback (kept in sync via effects, never during render).
  const answersRef = useRef<Record<string, number>>({});
  const attemptIdRef = useRef("");
  const submittedRef = useRef(false);
  // Absolute end-timestamp of the active countdown (whole exam or current question).
  const endsAtRef = useRef(0);
  // Anti-cheat refs — read inside document-level listeners.
  const secondsLeftRef = useRef(0);
  const currentRef = useRef(0);
  const terminatedRef = useRef(false);
  const unloadingRef = useRef(false);
  // One-shot: per-question mode resume — remaining seconds of the snapshot's
  // current question (used the first time that question is armed).
  const resumeQRemainingRef = useRef<number | null>(null);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(() => {
    attemptIdRef.current = attemptId;
  }, [attemptId]);
  useEffect(() => {
    secondsLeftRef.current = secondsLeft;
  }, [secondsLeft]);
  useEffect(() => {
    currentRef.current = current;
  }, [current]);
  useEffect(() => {
    terminatedRef.current = terminated;
  }, [terminated]);

  // Prefill email from ?email= (e.g. redirected from /register).
  useEffect(() => {
    const prefill = params.get("email");
    queueMicrotask(() => {
      setEmail(prefill ?? "");
      setLoginError("");
    });
  }, [params]);

  const submitExam = useCallback(async () => {
    if (submittedRef.current || terminatedRef.current) return;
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

  /** Snapshot progress to the server (fire-and-forget). The saved remaining
   * time is FROZEN until the exam is opened again — so a closed tab or a
   * crash retains the state, and the candidate resumes with the time they
   * had left. Called every 30s, on every answer and on unload. */
  const saveProgress = useCallback(async (overrideAnswers?: Record<string, number>) => {
    const attempt_id = attemptIdRef.current;
    if (!attempt_id || submittedRef.current || terminatedRef.current) return;
    try {
      await fetch("/api/exam/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attempt_id,
          answers: overrideAnswers ?? answersRef.current,
          current_question: currentRef.current + 1,
          remaining_seconds: Math.max(0, secondsLeftRef.current),
        }),
      });
    } catch {
      // Non-fatal — the next autosave or the unload beacon retries.
    }
  }, []);

  // Periodic autosave while the exam is open (safety net for crashes — the
  // unload beacon only fires on a clean close/refresh).
  useEffect(() => {
    if (step !== "exam") return;
    const interval = setInterval(() => void saveProgress(), 30_000);
    return () => clearInterval(interval);
  }, [step, saveProgress]);

  /** Per-question mode: move to the next question, or submit on the last one. */
  const advance = useCallback(() => {
    if (current < questions.length - 1) {
      setCurrent((c) => c + 1);
    } else {
      void submitExam();
    }
  }, [current, questions.length, submitExam]);

  /** Save and Next — the selected answer is stored, then move ahead. */
  async function saveAndNext() {
    const qid = questions[current]?.id;
    // Gentle nudge if the candidate tries to skip an unanswered question.
    if (qid && !answers[qid]) {
      const proceed = window.confirm(
        "You have not selected an answer for this question. Move to the next one anyway?"
      );
      if (!proceed) return;
    }
    advance();
  }

  // Per-question mode: arm a fresh countdown whenever the current question changes
  // (covers the first question too, when the exam starts, and a resumed exam's
  // snapshot question — which continues from its remaining time, not the full
  // duration).
  useEffect(() => {
    if (step !== "exam" || timerMode !== "per_question") return;
    const q = questions[current];
    if (!q) return;
    const resumeRemaining = resumeQRemainingRef.current;
    resumeQRemainingRef.current = null;
    const duration =
      resumeRemaining != null ? Math.max(0, Math.round(resumeRemaining)) : q.duration_seconds;
    endsAtRef.current = Date.now() + duration * 1000;
    queueMicrotask(() => setSecondsLeft(duration));
  }, [step, timerMode, current, questions]);

  // Total mode: arm the whole-exam countdown when the exam starts.
  useEffect(() => {
    if (step !== "exam" || timerMode !== "total" || examTotalSeconds <= 0) return;
    endsAtRef.current = Date.now() + examTotalSeconds * 1000;
    queueMicrotask(() => setSecondsLeft(examTotalSeconds));
  }, [step, timerMode, examTotalSeconds]);

  // ---------------------------------------------------------------------
  // Anti-cheat (active while an exam is in progress):
  //   1. No copying / cutting / pasting / selecting / right-click / dragging
  //      of the question or options (plus Ctrl+C/X/V/A).
  //   2. Leaving the exam tab (new tab, tab switch, minimize) terminates the
  //      exam immediately — a snapshot (answers, current question, remaining
  //      time) is stored so the ADMIN can resume it later.
  //   3. A refresh or tab close does NOT terminate — instead a progress
  //      snapshot is sent via sendBeacon. The snapshot's remaining time is
  //      frozen, so the candidate can resume from that point at any time
  //      (the exam clock only runs while the page is open).
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (step !== "exam") return;

    const prevent = (e: Event) => e.preventDefault();
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && ["c", "x", "v", "a"].includes(k)) e.preventDefault();
    };

    const snapshotBody = () =>
      JSON.stringify({
        attempt_id: attemptIdRef.current,
        answers: answersRef.current,
        current_question: currentRef.current + 1,
        remaining_seconds: Math.max(0, secondsLeftRef.current),
      });

    const terminateExam = async () => {
      if (terminatedRef.current || submittedRef.current || !attemptIdRef.current) return;
      terminatedRef.current = true; // set first — visibilitychange can re-fire
      try {
        // keepalive: the request must survive the page going hidden.
        await fetch("/api/exam/terminate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: snapshotBody(),
          keepalive: true,
        });
      } catch {
        // Even if the call fails, block the exam — the admin can still resume.
      }
      setTerminated(true);
    };

    const onVisibilityChange = () => {
      // Refresh / close fire beforeunload first — those snapshot instead.
      if (document.visibilityState === "hidden" && !unloadingRef.current) {
        void terminateExam();
      }
    };

    const onBeforeUnload = () => {
      unloadingRef.current = true;
      if (!terminatedRef.current && !submittedRef.current && attemptIdRef.current) {
        navigator.sendBeacon(
          "/api/exam/save",
          new Blob([snapshotBody()], { type: "application/json" })
        );
      }
    };

    document.addEventListener("copy", prevent);
    document.addEventListener("cut", prevent);
    document.addEventListener("paste", prevent);
    document.addEventListener("selectstart", prevent);
    document.addEventListener("dragstart", prevent);
    document.addEventListener("contextmenu", prevent);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      document.removeEventListener("copy", prevent);
      document.removeEventListener("cut", prevent);
      document.removeEventListener("paste", prevent);
      document.removeEventListener("selectstart", prevent);
      document.removeEventListener("dragstart", prevent);
      document.removeEventListener("contextmenu", prevent);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [step]);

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

  async function loadCards(mail: string): Promise<ExamCard[]> {
    const res = await fetch(`/api/exam/available?email=${encodeURIComponent(mail)}`);
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error || `Could not load your exams (${res.status})`);
    return Array.isArray(json.cards) ? json.cards : [];
  }

  /** Email-only login — the candidate record (name/phone) comes from registration. */
  async function login() {
    setLoginError("");
    const mail = email.trim();
    if (!mail) return setLoginError("Please enter your email");

    setLoggingIn(true);
    try {
      const res = await fetch("/api/exam/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: mail }),
      });
      const json = await res.json();
      if (!res.ok) {
        setLoginError(json?.error || `Login failed (HTTP ${res.status})`);
        return;
      }
      setName(json.candidate.name ?? "");
      setCardsLoading(true);
      setCards(await loadCards(mail));
      setStep("quizzes");
    } catch (e) {
      setLoginError(e instanceof Error ? e.message : "Network error — please try again");
    } finally {
      setLoggingIn(false);
      setCardsLoading(false);
    }
  }

  /** Start the exam for a chosen quiz card (or resume an existing attempt —
   * a refresh restores the served questions + snapshot answers, and an
   * admin-resumed exam continues from the termination snapshot). */
  async function startCard(card: ExamCard) {
    if (card.status === "completed" || card.status === "terminated") return;
    if (card.question_count === 0) {
      alert("This quiz has no questions yet. Please contact the administrator.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/exam/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, quiz_id: card.quiz_id }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(json?.error || `Could not start the exam (HTTP ${res.status})`);
        return;
      }
      const data = json as ExamStartResponse;
      submittedRef.current = false;
      terminatedRef.current = false;
      setTerminated(false);
      setAttemptId(data.attempt_id);
      attemptIdRef.current = data.attempt_id;
      setQuizName(data.quiz_name);
      setTimerMode(data.timer_mode);
      setQuestions(data.questions);
      setPendingAfter(data.pending_after ?? 0);
      if (data.resumed) {
        // Restore the snapshot: their answers, position, and (per-question
        // mode) the current question's remaining time. For total mode the
        // server sends the remaining seconds as duration_seconds.
        setAnswers(data.stored_answers ?? {});
        setCurrent(Math.max(0, (data.current_question ?? 1) - 1));
        resumeQRemainingRef.current = data.current_question_remaining ?? null;
      } else {
        setAnswers({});
        setCurrent(0);
        resumeQRemainingRef.current = null;
      }
      setExamTotalSeconds(data.duration_seconds);
      setStep("exam");
    } catch {
      alert("Network error — please try again");
    } finally {
      setSubmitting(false);
    }
  }

  /** From the result screen back to the (refreshed) exam list. */
  async function backToExams() {
    setResult(null);
    setCardsLoading(true);
    try {
      setCards(await loadCards(email));
    } catch {
      /* keep the previous cards */
    } finally {
      setCardsLoading(false);
      setStep("quizzes");
    }
  }

  /** Log out — clear the candidate's details and return to the login form. */
  function logout() {
    setEmail("");
    setName("");
    setCards([]);
    setResult(null);
    setStep("login");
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
    <main className="mx-auto w-full max-w-3xl flex-1 px-3 py-5 sm:px-4 sm:py-8">
      <header className="mb-4 flex items-center justify-between sm:mb-6">
        <h1 className="text-lg font-bold text-gray-900 sm:text-xl">Online Examination</h1>
        <Link href="/" className="text-xs text-gray-500 hover:underline sm:text-sm">
          Admin
        </Link>
      </header>

      {step === "login" && (
        <div className="mx-auto max-w-md rounded-lg border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-1 text-base font-semibold text-gray-800">Candidate Login</h2>
          <p className="mb-4 text-xs text-gray-500">
            Log in with the email you registered with to see the quizzes assigned to you.
            Questions are randomized on every attempt.
          </p>
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">
                Email (the one you registered with)
              </span>
              <input
                className={inputCls}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && login()}
                autoFocus
              />
            </label>
            {loginError && <p className="text-xs text-red-600">{loginError}</p>}
            <button
              onClick={login}
              disabled={loggingIn}
              className="w-full rounded bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {loggingIn ? "Signing in…" : "Sign In →"}
            </button>
            <p className="pt-1 text-center text-xs text-gray-500">
              New candidate?{" "}
              <Link href="/register" className="font-medium text-blue-600 hover:underline">
                Register here
              </Link>
            </p>
          </div>
        </div>
      )}

      {step === "quizzes" && (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-gray-900">
                Hi {name.split(" ")[0] || email} 👋
              </h2>
              <p className="text-xs text-gray-500">
                Your assigned quizzes — start whichever is pending.
              </p>
            </div>
            <button
              onClick={logout}
              className="rounded border border-red-200 bg-red-50 px-4 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
            >
              Log out
            </button>
          </div>

          {cardsLoading && (
            <p className="py-10 text-center text-sm text-gray-400">Loading your exams…</p>
          )}

          {!cardsLoading && cards.length === 0 && (
            <div className="rounded-lg border border-gray-200 bg-white p-10 text-center">
              <p className="text-sm text-gray-500">
                No quizzes have been assigned to your email yet. Please contact the administrator.
              </p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {!cardsLoading &&
              cards.map((card) => {
                const completed = card.status === "completed";
                const wasTerminated = card.status === "terminated";
                const notReady = card.question_count === 0;
                return (
                  <div
                    key={card.quiz_id}
                    className={`flex flex-col rounded-lg border border-gray-200 bg-white p-5 shadow-sm ${
                      completed || wasTerminated ? "opacity-75" : ""
                    }`}
                  >
                    <h3 className="mb-1 text-sm font-semibold text-gray-900">
                      {card.quiz_name}
                    </h3>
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
                    ) : wasTerminated ? (
                      <div className="mt-auto">
                        <span className="inline-block rounded bg-orange-100 px-1.5 py-0.5 text-[11px] font-semibold text-orange-700">
                          TERMINATED
                        </span>
                        <p className="mt-1 text-[11px] text-gray-500">
                          You left the exam tab, so the exam was terminated. Your answers are
                          saved — contact the administrator to resume.
                        </p>
                      </div>
                    ) : (
                      <button
                        onClick={() => startCard(card)}
                        disabled={submitting || notReady}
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
        <div className="select-none">
          {/* Sticky exam chrome — the timer + progress bar stay visible while
              a long question or option list scrolls underneath. */}
          <div className="sticky top-0 z-30 -mx-3 bg-white px-3 pb-2 pt-1 sm:-mx-4 sm:px-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2.5 shadow-sm sm:px-4 sm:py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-gray-900">{quizName}</p>
                <p className="text-xs text-gray-500">
                  Question {current + 1} of {questions.length} · {answeredCount} answered
                </p>
              </div>
              <div
                className={`rounded px-3 py-1 font-mono text-sm font-bold ${
                  secondsLeft < 60 ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-700"
                }`}
              >
                {noGoingBack ? "⏱ " : "⏱ "}
                {mm}:{ss}
              </div>
            </div>

            <p className="mb-1 mt-2 text-center text-[10px] italic text-gray-400 sm:text-[11px]">
              Copying, pasting and leaving this tab are disabled — leaving the tab terminates the
              exam.
            </p>

            {/* progress bar — one question at a time, no clickable palette */}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${((current + 1) / questions.length) * 100}%` }}
              />
            </div>
          </div>

          <div className="mt-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-gray-400 sm:text-xs">
              Question {current + 1} · {questions[current].marks} mark
              {questions[current].marks === 1 ? "" : "s"}
              {noGoingBack && ` · ${fmtSecs(questions[current].duration_seconds)} limit`}
            </p>
            {/* Long questions: wraps normally; only a monster question taller
                than 40% of the viewport gets its own inner scroller. Scroll
                chains to the page (no overscroll-contain) so gestures never
                dead-end. */}
            <p className="mb-4 max-h-[40vh] overflow-y-auto break-words pr-1 text-base font-medium leading-snug text-gray-900">
              {questions[current].question_text}
            </p>
            {/* Options: never capped — answer choices must stay fully visible;
                the page scrolls (timer pinned top, buttons pinned bottom). */}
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
                    className="mt-0.5 shrink-0"
                    name={`q-${questions[current].id}`}
                    checked={answers[questions[current].id] === i + 1}
                    onChange={() => {
                      const next = { ...answers, [questions[current].id]: i + 1 };
                      setAnswers(next);
                      void saveProgress(next); // snapshot immediately (answersRef lags a render)
                    }}
                  />
                  <span className="min-w-0 break-words leading-snug">
                    <strong className="mr-1.5">{OPTION_LETTERS[i]}.</strong>
                    {opt}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {noGoingBack && (
            <p className="mt-3 text-center text-[11px] italic text-gray-400 sm:text-xs">
              This quiz is timed per question — once you move ahead, you cannot return.
            </p>
          )}

          <div className="sticky bottom-0 mt-6 flex flex-col gap-2 bg-gradient-to-t from-gray-50 via-gray-50 pt-5 pb-3 sm:flex-row sm:items-center sm:justify-between">
            {!noGoingBack ? (
              <button
                onClick={() => setCurrent((c) => Math.max(0, c - 1))}
                disabled={current === 0}
                className="flex items-center justify-center gap-1.5 rounded border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40"
              >
                <span aria-hidden>←</span> Back
              </button>
            ) : (
              <span />
            )}
            {current < questions.length - 1 ? (
              <button
                onClick={() => void saveAndNext()}
                className="flex items-center justify-center gap-1.5 rounded bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Save and Next <span aria-hidden>→</span>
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
                className="flex items-center justify-center gap-1.5 rounded bg-green-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
              >
                {submitting ? "Submitting…" : "Save and Submit ✓"}
              </button>
            )}
          </div>

          {/* Anti-cheat: the exam tab lost visibility — terminated. The admin
              can resume it from the Candidate Records tab (snapshot preserved). */}
          {terminated && (
            <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4">
              <div className="w-full max-w-md rounded-lg bg-white p-6 text-center shadow-xl">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-2xl">
                  🚫
                </div>
                <h2 className="text-base font-semibold text-gray-900">Exam Terminated</h2>
                <p className="mt-2 text-sm leading-relaxed text-gray-600">
                  You left the exam tab, so the exam was terminated automatically. Your answers
                  up to this point and the remaining time have been saved.
                </p>
                <p className="mt-2 text-sm font-medium text-gray-700">
                  Please contact the administrator to resume the exam.
                </p>
                <div className="mt-6 flex justify-center gap-2">
                  <button
                    onClick={() => void backToExams()}
                    className="rounded bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                  >
                    ← Back to My Exams
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {step === "result" && result && (
        <div className="mx-auto max-w-md rounded-lg border border-gray-200 bg-white p-5 text-center shadow-sm sm:p-8">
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
