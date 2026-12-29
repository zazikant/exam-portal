-- ============================================================================
-- EXAM_TERMINATE_RESUME — anti-cheat: terminate on tab switch + admin resume.
--
-- Attempt lifecycle: in_progress -> terminated (tab switch detected; a
-- snapshot of answers, current question and remaining time is stored) ->
-- submitted. The admin can resume a terminated attempt from the Candidate
-- Records tab; the candidate then continues from the snapshot with the
-- remaining time as of termination (the clock is paused while terminated).
--
-- A plain refresh (or tab close) does NOT terminate: the client snapshots
-- progress via sendBeacon on beforeunload (progress_saved_at), so a refresh
-- restores the answers and the clock keeps running (never paused).
--
-- Re-running this file is safe (add-if-not-exists + OR REPLACE; the
-- search_attempts drop+recreate is required because its return type grows).
-- ============================================================================

set search_path = public, extensions;

alter table public.attempts
  add column if not exists status text not null default 'in_progress'
    check (status in ('in_progress', 'terminated', 'submitted')),
  add column if not exists terminated_at timestamptz,
  add column if not exists resumed_at timestamptz,
  add column if not exists progress_saved_at timestamptz,
  add column if not exists remaining_seconds integer,
  add column if not exists current_question integer;

-- Backfill: attempts with a submitted_at are complete.
update public.attempts
   set status = 'submitted'
 where submitted_at is not null
   and status <> 'submitted';

-- Helpful lookups for the admin views.
create index if not exists attempts_status_idx on public.attempts (status);

-- ----------------------------------------------------------------------------
-- search_attempts — now returns the lifecycle columns (Candidate Records tab
-- shows a TERMINATED badge + the admin Resume button).
-- ----------------------------------------------------------------------------
drop function if exists public.search_attempts(text, text, integer, integer);

create function public.search_attempts(
  p_search text,
  p_email text,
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
  order by a.started_at desc, a.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;

grant execute on function public.search_attempts(text, text, integer, integer)
  to anon, authenticated, service_role;
