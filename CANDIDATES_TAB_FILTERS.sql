-- ============================================================================
-- CANDIDATES_TAB_FILTERS — structured filters for the Candidates tab tables.
--
-- Extends the three search RPCs with filter parameters (drop + recreate —
-- signatures change). All filters are optional (NULL/'' = no filter) and
-- combine with the existing free-text search:
--
--   search_candidates(p_search, p_quiz_id, p_unassigned, p_page, p_page_size)
--     p_quiz_id    — only candidates ASSIGNED to this quiz
--     p_unassigned — only candidates with NO quiz assignments at all
--
--   search_assignments(p_search, p_email, p_quiz_id, p_status, p_page, p_page_size)
--     p_quiz_id — only assignments for this quiz
--     p_status  — 'pending' | 'completed' (completed = a submitted attempt exists)
--
--   search_attempts(p_search, p_email, p_quiz_id, p_status, p_page, p_page_size)
--     p_quiz_id — only attempts for this quiz
--     p_status  — 'in_progress' | 'terminated' | 'passed' | 'failed'
--
-- Re-running this file is safe.
-- ============================================================================

set search_path = public, extensions;

-- ----------------------------------------------------------------------------
-- search_candidates
-- ----------------------------------------------------------------------------
drop function if exists public.search_candidates(text, integer, integer);

create function public.search_candidates(
  p_search text,
  p_quiz_id uuid,
  p_unassigned boolean,
  p_page integer,
  p_page_size integer
)
returns table (
  id uuid,
  name text,
  email text,
  phone text,
  created_at timestamptz,
  updated_at timestamptz,
  _total_count bigint
)
language sql
stable
security definer
set search_path = public, extensions
as $func$
  select c.id, c.name, c.email, c.phone, c.created_at, c.updated_at,
         count(*) over () as _total_count
  from public.candidates c
  where (nullif(btrim(p_search), '') is null
     or c.name  ilike '%' || btrim(p_search) || '%'
     or c.email ilike '%' || btrim(p_search) || '%'
     or coalesce(c.phone, '') ilike '%' || btrim(p_search) || '%')
    and (
      p_quiz_id is null
      or exists (
        select 1 from public.assignments a
         where a.email = c.email and a.quiz_id = p_quiz_id
      )
    )
    and (
      coalesce(p_unassigned, false) is false
      or not exists (select 1 from public.assignments a2 where a2.email = c.email)
    )
  order by c.created_at desc, c.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;

grant execute on function public.search_candidates(text, uuid, boolean, integer, integer)
  to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- search_assignments
-- ----------------------------------------------------------------------------
drop function if exists public.search_assignments(text, text, integer, integer);

create function public.search_assignments(
  p_search text,
  p_email text,
  p_quiz_id uuid,
  p_status text,
  p_page integer,
  p_page_size integer
)
returns table (
  id uuid,
  email text,
  quiz_id uuid,
  allow_retake boolean,
  created_at timestamptz,
  quiz_name text,
  total_questions integer,
  timer_mode text,
  completed boolean,
  _pending_count bigint,
  _total_count bigint
)
language sql
stable
security definer
set search_path = public, extensions
as $func$
  with base as (
    select a.id, a.email, a.quiz_id, a.allow_retake, a.created_at,
           z.quiz_name, z.total_questions, z.timer_mode,
           exists (select 1 from public.attempts t
                    where t.email = a.email and t.quiz_id = a.quiz_id
                      and t.submitted_at is not null) as is_completed
    from public.assignments a
    left join public.quizzes z on z.id = a.quiz_id
    where (nullif(btrim(p_email), '') is null or a.email = lower(btrim(p_email)))
      and (nullif(btrim(p_search), '') is null
           or a.email ilike '%' || btrim(p_search) || '%'
           or z.quiz_name ilike '%' || btrim(p_search) || '%')
      and (p_quiz_id is null or a.quiz_id = p_quiz_id)
  )
  select b.id, b.email, b.quiz_id, b.allow_retake, b.created_at,
         b.quiz_name, b.total_questions, b.timer_mode,
         b.is_completed as completed,
         count(*) filter (where not b.is_completed) over () as _pending_count,
         count(*) over () as _total_count
  from base b
  where (nullif(btrim(p_status), '') is null
     or (btrim(p_status) = 'pending'   and not b.is_completed)
     or (btrim(p_status) = 'completed' and     b.is_completed))
  order by b.created_at asc, b.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;

grant execute on function public.search_assignments(text, text, uuid, text, integer, integer)
  to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- search_attempts
-- ----------------------------------------------------------------------------
drop function if exists public.search_attempts(text, text, integer, integer);

create function public.search_attempts(
  p_search text,
  p_email text,
  p_quiz_id uuid,
  p_status text,
  p_page integer,
  p_page_size integer
)
returns table (
  id uuid,
  candidate_name text,
  email text,
  phone text,
  quiz_id uuid,
  quiz_name text,
  question_ids jsonb,
  answers jsonb,
  marks_obtained integer,
  total_marks integer,
  passing_marks integer,
  passed boolean,
  started_at timestamptz,
  submitted_at timestamptz,
  status text,
  terminated_at timestamptz,
  resumed_at timestamptz,
  progress_saved_at timestamptz,
  remaining_seconds integer,
  current_question integer,
  _total_count bigint
)
language sql
stable
security definer
set search_path = public, extensions
as $func$
  select a.id, a.candidate_name, a.email, a.phone, a.quiz_id, a.quiz_name,
         a.question_ids, a.answers,
         a.marks_obtained, a.total_marks, a.passing_marks, a.passed,
         a.started_at, a.submitted_at,
         a.status, a.terminated_at, a.resumed_at, a.progress_saved_at,
         a.remaining_seconds, a.current_question,
         count(*) over () as _total_count
  from public.attempts a
  where (nullif(btrim(p_email), '') is null or a.email = lower(btrim(p_email)))
    and (nullif(btrim(p_search), '') is null
      or a.candidate_name ilike '%' || btrim(p_search) || '%'
      or a.email ilike '%' || btrim(p_search) || '%'
      or coalesce(a.phone, '') ilike '%' || btrim(p_search) || '%'
      or a.quiz_name ilike '%' || btrim(p_search) || '%')
    and (p_quiz_id is null or a.quiz_id = p_quiz_id)
    and (
      nullif(btrim(p_status), '') is null
      or (btrim(p_status) = 'in_progress' and a.submitted_at is null and a.status = 'in_progress')
      or (btrim(p_status) = 'terminated'  and a.submitted_at is null and a.status = 'terminated')
      or (btrim(p_status) = 'passed'      and a.submitted_at is not null and a.passed)
      or (btrim(p_status) = 'failed'      and a.submitted_at is not null and not a.passed)
    )
  order by a.started_at desc, a.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;

grant execute on function public.search_attempts(text, text, uuid, text, integer, integer)
  to anon, authenticated, service_role;
