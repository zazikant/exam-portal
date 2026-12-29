-- ============================================================================
-- FAST_TAB_SEARCH — fast server-side search + pagination for the admin tabs
-- (Candidates, Quiz Assignments, Candidate Records, Quizzes, Question Bank).
--
-- Ported from the csv-chat-vercel 4-layer pattern:
--   Layer 1 (this file): pg_trgm GIN indexes so ILIKE '%term%' becomes a
--     Bitmap Index Scan instead of a Seq Scan, B-tree indexes on the default
--     sort orders, and one-round-trip search RPCs that return the page plus a
--     count(*) OVER() window total (no second COUNT query).
--   Layer 2 (API): GET routes call the RPC when ?page is present and fall
--     back to fetch-all + in-memory filter when it isn't deployed.
--   Layer 3 (UI): tables fetch their own page keyed on
--     [page, debouncedSearch, filters, refreshToken] (hooks/useDebounce.ts).
--
-- pg_trgm is already installed (schema "extensions"). All functions are
-- STABLE + SECURITY DEFINER with a pinned search_path — they only SELECT,
-- and every table already ships permissive demo RLS policies, so this adds
-- no new exposure. Re-running this file is safe (IF NOT EXISTS everywhere).
-- ============================================================================

set search_path = public, extensions;

-- ----------------------------------------------------------------------------
-- Trigram GIN indexes — free-text ILIKE '%…%' search
-- ----------------------------------------------------------------------------

-- Candidates tab
create index if not exists candidates_name_trgm_idx  on public.candidates using gin (name  gin_trgm_ops);
create index if not exists candidates_email_trgm_idx on public.candidates using gin (email gin_trgm_ops);
create index if not exists candidates_phone_trgm_idx on public.candidates using gin (phone gin_trgm_ops);

-- Quizzes tab
create index if not exists quizzes_quiz_name_trgm_idx on public.quizzes using gin (quiz_name gin_trgm_ops);

-- Question Bank tab (question text + all 8 options + difficulty filter)
create index if not exists questions_question_text_trgm_idx on public.questions using gin (question_text gin_trgm_ops);
create index if not exists questions_option_1_trgm_idx on public.questions using gin (option_1 gin_trgm_ops);
create index if not exists questions_option_2_trgm_idx on public.questions using gin (option_2 gin_trgm_ops);
create index if not exists questions_option_3_trgm_idx on public.questions using gin (option_3 gin_trgm_ops);
create index if not exists questions_option_4_trgm_idx on public.questions using gin (option_4 gin_trgm_ops);
create index if not exists questions_option_5_trgm_idx on public.questions using gin (option_5 gin_trgm_ops);
create index if not exists questions_option_6_trgm_idx on public.questions using gin (option_6 gin_trgm_ops);
create index if not exists questions_option_7_trgm_idx on public.questions using gin (option_7 gin_trgm_ops);
create index if not exists questions_option_8_trgm_idx on public.questions using gin (option_8 gin_trgm_ops);

-- Quiz Assignments section (Candidates tab)
create index if not exists assignments_email_trgm_idx on public.assignments using gin (email gin_trgm_ops);

-- Candidate Records section (Candidates tab)
create index if not exists attempts_candidate_name_trgm_idx on public.attempts using gin (candidate_name gin_trgm_ops);
create index if not exists attempts_email_trgm_idx        on public.attempts using gin (email        gin_trgm_ops);
create index if not exists attempts_phone_trgm_idx        on public.attempts using gin (phone        gin_trgm_ops);
create index if not exists attempts_quiz_name_trgm_idx    on public.attempts using gin (quiz_name    gin_trgm_ops);

-- ----------------------------------------------------------------------------
-- B-tree indexes on the default sort orders (unfiltered pages skip the sort)
-- ----------------------------------------------------------------------------
create index if not exists candidates_created_at_idx  on public.candidates  (created_at desc);
create index if not exists quizzes_created_at_idx     on public.quizzes     (created_at desc);
create index if not exists questions_created_at_idx   on public.questions   (created_at asc);
create index if not exists assignments_created_at_idx on public.assignments (created_at asc);
create index if not exists attempts_started_at_idx    on public.attempts    (started_at desc);

-- ----------------------------------------------------------------------------
-- search_candidates — Candidates tab. One round-trip: filter + page + total.
-- ----------------------------------------------------------------------------
create or replace function public.search_candidates(
  p_search text,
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
  where nullif(btrim(p_search), '') is null
     or c.name  ilike '%' || btrim(p_search) || '%'
     or c.email ilike '%' || btrim(p_search) || '%'
     or coalesce(c.phone, '') ilike '%' || btrim(p_search) || '%'
  order by c.created_at desc, c.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;

-- ----------------------------------------------------------------------------
-- search_quizzes — Quizzes tab. question_count computed in-DB (no second
-- round-trip to fetch every question_quizzes link row).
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

-- ----------------------------------------------------------------------------
-- search_questions — Question Bank tab. Search matches the question text,
-- every option, the difficulty and the parent quiz names; optional structured
-- filters: p_difficulty (Easy|Medium|Hard) and p_quiz_id. Quiz memberships
-- come back as arrays (quiz_ids / quiz_names) — no second round-trip.
-- ----------------------------------------------------------------------------
create or replace function public.search_questions(
  p_search text,
  p_difficulty text,
  p_quiz_id uuid,
  p_page integer,
  p_page_size integer
)
returns table (
  id uuid,
  question_text text,
  option_1 text,
  option_2 text,
  option_3 text,
  option_4 text,
  option_5 text,
  option_6 text,
  option_7 text,
  option_8 text,
  correct_option integer,
  difficulty text,
  total_marks integer,
  duration_minutes integer,
  created_at timestamptz,
  quiz_ids uuid[],
  quiz_names text[],
  _total_count bigint
)
language sql
stable
security definer
set search_path = public, extensions
as $func$
  select q.id, q.question_text,
         q.option_1, q.option_2, q.option_3, q.option_4,
         q.option_5, q.option_6, q.option_7, q.option_8,
         q.correct_option, q.difficulty, q.total_marks, q.duration_minutes, q.created_at,
         coalesce(
           (select array_agg(l.quiz_id) from public.question_quizzes l where l.question_id = q.id),
           '{}'::uuid[]
         ) as quiz_ids,
         coalesce(
           (select array_agg(z.quiz_name)
              from public.question_quizzes l
              join public.quizzes z on z.id = l.quiz_id
             where l.question_id = q.id),
           '{}'::text[]
         ) as quiz_names,
         count(*) over () as _total_count
  from public.questions q
  where (
      nullif(btrim(p_search), '') is null
      or q.question_text ilike '%' || btrim(p_search) || '%'
      or q.option_1 ilike '%' || btrim(p_search) || '%'
      or q.option_2 ilike '%' || btrim(p_search) || '%'
      or coalesce(q.option_3, '') ilike '%' || btrim(p_search) || '%'
      or coalesce(q.option_4, '') ilike '%' || btrim(p_search) || '%'
      or coalesce(q.option_5, '') ilike '%' || btrim(p_search) || '%'
      or coalesce(q.option_6, '') ilike '%' || btrim(p_search) || '%'
      or coalesce(q.option_7, '') ilike '%' || btrim(p_search) || '%'
      or coalesce(q.option_8, '') ilike '%' || btrim(p_search) || '%'
      or q.difficulty ilike '%' || btrim(p_search) || '%'
      or exists (
            select 1
              from public.question_quizzes l
              join public.quizzes z on z.id = l.quiz_id
             where l.question_id = q.id
               and z.quiz_name ilike '%' || btrim(p_search) || '%'
          )
    )
    and (
      nullif(btrim(p_difficulty), '') is null
      or q.difficulty = btrim(p_difficulty)
    )
    and (
      p_quiz_id is null
      or exists (
            select 1 from public.question_quizzes l2
             where l2.question_id = q.id and l2.quiz_id = p_quiz_id
          )
    )
  order by q.created_at asc, q.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;

-- ----------------------------------------------------------------------------
-- search_assignments — Quiz Assignments section (Candidates tab). Completed
-- flag = a submitted attempt exists for (email, quiz_id). _pending_count is a
-- window over the whole search-filtered set (before LIMIT), so the header
-- "N pending assignments" stays correct on every page.
-- ----------------------------------------------------------------------------
create or replace function public.search_assignments(
  p_search text,
  p_email text,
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
           z.quiz_name,
           z.total_questions,
           z.timer_mode,
           exists (
             select 1 from public.attempts t
              where t.email = a.email
                and t.quiz_id = a.quiz_id
                and t.submitted_at is not null
           ) as is_completed
    from public.assignments a
    left join public.quizzes z on z.id = a.quiz_id
    where (nullif(btrim(p_email), '') is null or a.email = lower(btrim(p_email)))
      and (
        nullif(btrim(p_search), '') is null
        or a.email ilike '%' || btrim(p_search) || '%'
        or z.quiz_name ilike '%' || btrim(p_search) || '%'
      )
  )
  select b.id, b.email, b.quiz_id, b.allow_retake, b.created_at,
         b.quiz_name, b.total_questions, b.timer_mode,
         b.is_completed as completed,
         count(*) filter (where not b.is_completed) over () as _pending_count,
         count(*) over () as _total_count
  from base b
  order by b.created_at asc, b.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;

-- ----------------------------------------------------------------------------
-- search_attempts — Candidate Records section (Candidates tab). p_email is an
-- exact-match filter (used by the per-candidate CSV export); p_search is
-- free-text over name / email / phone / quiz name.
-- ----------------------------------------------------------------------------
create or replace function public.search_attempts(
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
         count(*) over () as _total_count
  from public.attempts a
  where (nullif(btrim(p_email), '') is null or a.email = lower(btrim(p_email)))
    and (
      nullif(btrim(p_search), '') is null
      or a.candidate_name ilike '%' || btrim(p_search) || '%'
      or a.email ilike '%' || btrim(p_search) || '%'
      or coalesce(a.phone, '') ilike '%' || btrim(p_search) || '%'
      or a.quiz_name ilike '%' || btrim(p_search) || '%'
    )
  order by a.started_at desc, a.id
  limit greatest(coalesce(p_page_size, 25), 1)
  offset (greatest(coalesce(p_page, 1), 1) - 1) * greatest(coalesce(p_page_size, 25), 1)
$func$;
