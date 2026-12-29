-- ============================================================================
-- DEFAULT_QUIZZES — "Default Quiz" feature + bulk operations support.
--
-- A default quiz is auto-assigned to any candidate email the moment it hits
-- the system (register / login / view available exams) — unless the admin
-- explicitly unassigned that quiz for that email, which is recorded in
-- assignment_revocations so the auto-assign never re-adds it.
--
-- Multiple quizzes can be default at once. Toggled per-row in the Quizzes
-- tab ("Default Quiz" button) via PATCH /api/quizzes {id, is_default}.
--
-- Also updates search_quizzes to return is_default (admin tab pagination).
--
-- Re-running this file is safe (IF NOT EXISTS / OR REPLACE everywhere).
-- ============================================================================

set search_path = public, extensions;

-- ----------------------------------------------------------------------------
-- quizzes.is_default — the flag toggled from the Quizzes tab
-- ----------------------------------------------------------------------------
alter table public.quizzes add column if not exists is_default boolean not null default false;

-- ----------------------------------------------------------------------------
-- assignment_revocations — "admin unassigned this default quiz for this
-- email; don't auto-re-add it". PK (email, quiz_id). Quiz delete cascades.
-- ----------------------------------------------------------------------------
create table if not exists public.assignment_revocations (
  email text not null,
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (email, quiz_id)
);

create index if not exists assignment_revocations_email_idx on public.assignment_revocations (email);

alter table public.assignment_revocations enable row level security;

-- Permissive demo policy, matching every other table in this project.
drop policy if exists demo_all_assignment_revocations on public.assignment_revocations;
create policy demo_all_assignment_revocations on public.assignment_revocations
  for all to anon, authenticated
  using (true)
  with check (true);

grant all on public.assignment_revocations to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- sync_default_assignments(p_email) — assign every default quiz to the email
-- except ones already assigned and ones revoked by an explicit unassign.
-- Called from /api/exam/{register,login,available}. Returns the number of
-- new assignments created.
-- ----------------------------------------------------------------------------
create or replace function public.sync_default_assignments(p_email text)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $func$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_count integer := 0;
begin
  if v_email = '' then
    return 0;
  end if;

  with ins as (
    insert into public.assignments (email, quiz_id)
    select v_email, q.id
      from public.quizzes q
     where q.is_default
       and not exists (
             select 1 from public.assignments a
              where a.email = v_email and a.quiz_id = q.id
           )
       and not exists (
             select 1 from public.assignment_revocations r
              where r.email = v_email and r.quiz_id = q.id
           )
    on conflict (email, quiz_id) do nothing
    returning quiz_id
  )
  select count(*) into v_count from ins;

  return v_count;
end;
$func$;

-- ----------------------------------------------------------------------------
-- search_quizzes — now returns is_default too (Quizzes tab pagination).
-- ----------------------------------------------------------------------------
create or replace function public.search_quizzes(
  p_search text,
  p_page integer,
  p_page_size integer
)
returns table (
  id uuid,
  quiz_name text,
  total_questions integer,
  passing_percent integer,
  timer_mode text,
  select_random boolean,
  is_default boolean,
  created_at timestamptz,
  updated_at timestamptz,
  question_count bigint,
  _total_count bigint
)
language sql
stable
security definer
set search_path = public, extensions
as $func$
  select q.id, q.quiz_name, q.total_questions, q.passing_percent, q.timer_mode, q.select_random,
         q.is_default,
         q.created_at, q.updated_at,
         (select count(*) from public.question_quizzes l where l.quiz_id = q.id) as question_count,
         count(*) over () as _total_count
  from public.quizzes q
  where nullif(btrim(p_search), '') is null
     or q.quiz_name ilike '%' || btrim(p_search) || '%'
  order by q.created_at desc, q.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;
