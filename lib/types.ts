export type Difficulty = "Easy" | "Medium" | "Hard";

export const DIFFICULTIES: Difficulty[] = ["Easy", "Medium", "Hard"];

/**
 * Quiz timing mode:
 * - "total"       — one countdown for the whole exam (sum of question
 *                   durations); the candidate can move back and forth.
 * - "per_question" — each question has its own time limit; once the
 *                   candidate moves ahead they cannot go back.
 */
export type TimerMode = "total" | "per_question";

export const TIMER_MODES: TimerMode[] = ["total", "per_question"];

/** Global admin settings — seconds per question by difficulty. */
export interface AppSettings {
  easy_seconds: number;
  medium_seconds: number;
  hard_seconds: number;
  updated_at?: string;
}

/** Quizzes tab record (question_count is merged in by the API). */
export interface Quiz {
  id: string;
  quiz_name: string;
  total_questions: number;
  passing_percent: number;
  timer_mode: TimerMode;
  select_random: boolean; // random subset per candidate vs first-N in bank order
  is_default?: boolean; // legacy — candidates only see assigned quizzes now
  question_count?: number;
  created_at?: string;
  updated_at?: string;
}

/** Question Bank record (multi-quiz: the same question can live in several quizzes). */
export interface Question {
  id: string;
  quiz_ids: string[];
  quiz_names: string[];
  question_text: string;
  option_1: string;
  option_2: string;
  option_3: string | null;
  option_4: string | null;
  option_5: string | null;
  option_6: string | null;
  option_7: string | null;
  option_8: string | null;
  correct_option: number; // 1..8
  difficulty: Difficulty;
  total_marks: number;
  created_at?: string;
}

/** Admin-assigned quiz for a candidate email (drives the candidate portal). */
export interface Assignment {
  id: string;
  email: string;
  quiz_id: string;
  quiz_name: string;
  total_questions: number;
  timer_mode: TimerMode;
  completed: boolean; // has a submitted attempt for this email + quiz
  allow_retake: boolean; // admin marked it eligible for retaking
  created_at: string;
}

/** Attempt lifecycle (anti-cheat): in_progress → terminated → (admin resume) → submitted. */
export type AttemptStatus = "in_progress" | "terminated" | "submitted";

/** A quiz card shown to a candidate on the "my exams" screen. */
export interface ExamCard {
  quiz_id: string;
  quiz_name: string;
  total_questions: number;
  passing_percent: number;
  timer_mode: TimerMode;
  question_count: number;
  source: "assigned" | "default";
  status: "pending" | "completed" | "terminated";
  marks_obtained?: number;
  total_marks?: number;
  passed?: boolean;
}

/** Candidate attempt / result record (Candidates tab). */
export interface Attempt {
  id: string;
  candidate_name: string;
  email: string;
  phone: string | null;
  quiz_id: string | null;
  quiz_name: string;
  marks_obtained: number;
  total_marks: number;
  passing_marks: number;
  passed: boolean;
  started_at: string;
  submitted_at: string | null;
  // Lifecycle + termination snapshot (EXAM_TERMINATE_RESUME.sql)
  status?: AttemptStatus;
  terminated_at?: string | null;
  resumed_at?: string | null;
  remaining_seconds?: number | null;
  current_question?: number | null;
}

/** Question shape served to the candidate (never includes the correct answer). */
export interface ExamQuestion {
  id: string;
  question_text: string;
  options: string[];
  marks: number;
  duration_seconds: number;
}

/** Response of POST /api/exam/start. */
export interface ExamStartResponse {
  attempt_id: string;
  quiz_name: string;
  total_questions: number;
  passing_marks: number; // computed threshold in marks (snapshot)
  passing_percent: number;
  timer_mode: TimerMode;
  total_marks: number;
  duration_seconds: number; // whole-exam timer (total mode)
  pending_after: number; // exams still assigned to this email after this one
  questions: ExamQuestion[];
  // Present when an existing attempt is being resumed (refresh, or after the
  // admin resumed a terminated exam): the snapshot restores the candidate's
  // answers, position and remaining time.
  resumed?: boolean;
  stored_answers?: Record<string, number>;
  current_question?: number; // 1-based position as of the snapshot
  current_question_remaining?: number; // per_question mode: the current question's remaining seconds
}

/** Response of POST /api/exam/submit. */
export interface ExamSubmitResponse {
  quiz_name: string;
  candidate_name: string;
  marks_obtained: number;
  total_marks: number;
  passing_marks: number;
  passed: boolean;
  correct_count: number;
  total_questions: number;
  submitted_at: string;
}

/** Non-empty options of a question, in order (index 0 = option 1). */
export function questionOptions(q: Question): string[] {
  return [q.option_1, q.option_2, q.option_3, q.option_4, q.option_5, q.option_6, q.option_7, q.option_8]
    .map((o) => (o ?? "").trim())
    .filter((o) => o !== "");
}

export const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

/** Candidates tab record (admin-managed candidate directory). */
export interface Candidate {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  created_at?: string;
  updated_at?: string;
}
