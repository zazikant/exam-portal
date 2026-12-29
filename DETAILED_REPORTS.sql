-- ============================================================================
-- DETAILED_REPORTS — per-question candidate answer reports.
--
-- The attempts table already stores everything needed: question_ids (jsonb
-- array, in the order served) and answers (jsonb {question_id: option 1-8},
-- written at submit time, graded server-side against correct_option).
--
-- get_attempt_details(p_attempt_ids) explodes each attempt into one row per
-- served question with: their chosen option + text, the correct option +
-- text, is_correct, and the question's marks. The attempt status
-- (in_progress / terminated / submitted) is included so reports show
-- "IN PROGRESS" / "TERMINATED" instead of a misleading score for exams that
-- haven't been graded yet. Deleted questions left-join as NULLs (the report
-- shows "(deleted question)"). One round-trip for any number of attempts —
-- used by GET /api/results/report for the Candidate Records tab's per-row /
-- selected / all detailed CSV downloads.
--
-- NOTE: the function is dropped + recreated below because its return type
-- changed when `status` was added (Postgres disallows changing OUT params of
-- an existing function with CREATE OR REPLACE alone).
--
-- Re-running this file is safe.
-- ============================================================================

set search_path = public, extensions;

drop function if exists public.get_attempt_details(uuid[]);

create or replace function public.get_attempt_details(p_attempt_ids uuid[])
returns table (
  -- attempt-level (repeated on every question row)
  attempt_id uuid,
  candidate_name text,
  email text,
  phone text,
  quiz_name text,
  started_at timestamptz,
  submitted_at timestamptz,
  status text,                 -- in_progress | terminated | submitted
  marks_obtained integer,
  total_marks integer,
  passing_marks integer,
  passed boolean,
  -- question-level
  question_no integer,        -- order within the attempt as served
  question_id uuid,           -- null should never happen (comes from the attempt)
  question_text text,         -- null when the question was deleted since
  difficulty text,
  their_option integer,       -- chosen option number; null = not answered
  their_answer text,          -- chosen option text
  correct_option integer,
  correct_answer text,
  is_correct boolean,         -- null = not answered; false = wrong
  question_marks integer
)
language sql
stable
security definer
set search_path = public, extensions
as $func$
  select
    a.id, a.candidate_name, a.email, a.phone, a.quiz_name,
    a.started_at, a.submitted_at,
    a.status,
    a.marks_obtained, a.total_marks, a.passing_marks, a.passed,
    qe.ord::integer as question_no,
    qe.qid as question_id,
    q.question_text,
    q.difficulty,
    case when a.answers ? (qe.qid)::text
         then (a.answers ->> (qe.qid)::text)::integer
    end as their_option,
    case when a.answers ? (qe.qid)::text
         then (array[q.option_1, q.option_2, q.option_3, q.option_4,
                     q.option_5, q.option_6, q.option_7, q.option_8])
              [(a.answers ->> (qe.qid)::text)::integer]
    end as their_answer,
    q.correct_option,
    (array[q.option_1, q.option_2, q.option_3, q.option_4,
           q.option_5, q.option_6, q.option_7, q.option_8])[q.correct_option] as correct_answer,
    case when a.answers ? (qe.qid)::text
         then (a.answers ->> (qe.qid)::text)::integer = q.correct_option
    end as is_correct,
    q.total_marks as question_marks
  from public.attempts a
  cross join lateral (
    select (je.value)::uuid as qid, je.ordinality as ord
    from jsonb_array_elements_text(a.question_ids) with ordinality as je(value, ordinality)
  ) qe
  left join public.questions q on q.id = qe.qid
  where a.id = any(coalesce(p_attempt_ids, '{}'::uuid[]))
  order by a.started_at desc, a.id, qe.ord
$func$;

grant execute on function public.get_attempt_details(uuid[])
  to anon, authenticated, service_role;
