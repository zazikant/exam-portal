# Exam Portal — Online Examination System

A Next.js 16 + TypeScript app with a **spreadsheet-style admin backend** for managing an online
examination portal, backed by **Supabase** (PostgreSQL) and ready for one-click **Vercel**
deployment from this GitHub repo.

- **Admin backend** (`/`) — sign-in required; three tabs: **Candidates**, **Quizzes**,
  **Question Bank**
- **Candidate portal** (`/exam`) — candidates enter their details, see the quizzes **assigned
  to their email** as cards, take a randomly-generated exam against the clock, and see marks +
  pass/fail **immediately** after submitting
- Every completed exam is recorded in the backend; the admin can search, delete and
  **download all candidate records as CSV** (plus per-candidate result history)
- **Light color scheme** throughout (no dark mode)

## Admin login

The admin backend requires sign-in (`/login`). Default credentials:

- **Email:** `shashikant.zarekar@gemengserv.com`
- **Password:** `Shashi@123`

Override via the `ADMIN_EMAIL` / `ADMIN_PASSWORD` environment variables (Vercel →
Settings → Environment Variables). Sessions are HttpOnly signed cookies (7 days).

## How it works

### Database (Supabase, 7 tables)

| Table | Purpose |
| --- | --- |
| `quizzes` | Quiz Name, **Questions per Exam** (how many to take from the bank), **Questions in Bank** (the pool), **Select Random Questions**, **Passing Percentage**, **Timing Mode** |
| `questions` | Question, option_1…option_8 (up to 8 options), correct_option, Difficulty (Easy/Medium/Hard), Total Marks |
| `question_quizzes` | Many-to-many — **the same question can live in multiple quizzes** |
| `candidates` | Admin-managed candidate directory: name, email, phone (auto-created on first exam) |
| `assignments` | Admin-assigned quizzes per candidate email (drives the candidate portal — no quiz dropdown, no default quiz) |
| `app_settings` | Global difficulty timings: seconds per question for Easy / Medium / Hard |
| `attempts` | Candidate Name, Email, Phone, quiz, served question ids, answers, marks_obtained, total_marks, passing threshold snapshot, passed |

### Question sharing + random selection

- In the Question Bank, each question is linked to **one or more quizzes via
  checkboxes** — the same question can appear in multiple quizzes. A quiz's
  linked questions form its **bank** (the pool).
- Each quiz defines **"Questions per Exam"** — how many questions to take from
  the bank for each candidate (e.g. bank = 40 questions, take 20). The Quizzes
  tab shows both numbers ("20 of 40") and warns when the bank is short.
- The **"Select Random Questions"** checkbox controls how the set is drawn:
  - **Checked (default)** — each candidate gets a **different random set** of
    that size, freshly shuffled per attempt/email.
  - **Unchecked** — everyone gets the first N questions in bank order
    (deterministic set).

### Difficulty timings (global)

The admin sets **seconds per question** for Easy / Medium / Hard in the
**⚙ Difficulty Timings** modal (admin header). Question timing is derived from
its difficulty — used for the per-question countdown (per-question mode) and
summed for the whole-exam timer (total mode).

### Candidate flow (register + email login, no dropdown, no default quiz)

1. Candidates **register** themselves on `/register` (name, email, phone) —
   re-registering with the same email **updates** the record (latest values win;
   a blank phone keeps the existing one). The admin can also add/edit candidates
   in the **Candidates** tab.
2. Quizzes are **assigned to an email** by the admin (multiple per email allowed).
   There is **no default quiz** — candidates only see what is explicitly assigned.
3. On `/exam` candidates **log in with just their email** (must be registered)
   and see their **quiz cards**: pending assignments (in assignment order) with a
   **Start Exam** button; completed cards show marks and a PASSED/FAILED badge.
   Quizzes with no questions show "Not ready yet". A **Log out** button returns
   to the login form.
4. The exam shows **one question at a time** (mobile-friendly): a progress bar,
   a **← Back** button (total-time mode only — per-question mode has no going
   back) and a **Save and Next** button (**Save and Submit ✓** on the last
   question). The chosen `quiz_id` is validated server-side (403 otherwise).

### Passing percentage

Quizzes define a **Passing Percentage** (e.g. 40%) instead of a fixed mark count. The passing
threshold in marks is computed when the exam starts (`ceil(total_marks × passing_percent / 100)`)
and snapshotted onto the attempt, so results stay stable even if the quiz is edited later.

### Timing modes (per quiz)

| Mode | Behavior |
| --- | --- |
| **Total exam time** | One countdown for the whole exam — the sum of the served questions' difficulty timings. The candidate can move back and forth freely (Previous / Next, clickable palette). |
| **Per-question time limit** | Each question has its own countdown (its difficulty's seconds). Once the candidate moves ahead they **cannot go back**, and leftover time is not carried forward. Expiring a question auto-advances; expiring the last one auto-submits. |

### Exam flow (randomized per candidate)

1. `GET /api/exam/available?email=` — the candidate's quiz cards (pending +
   completed assignments, with status and marks).
2. `POST /api/exam/start` — validates the chosen quiz (must be a pending
   assignment for the email), selects `total_questions` questions from the bank (random subset
   per attempt, or first-N in bank order when "Select Random Questions" is
   off), times each question by the global difficulty settings, creates an
   `attempts` row, and returns the questions **without correct answers**.
2. Candidate answers; the timer auto-submits (total mode) or auto-advances (per-question mode)
   when time runs out.
3. `POST /api/exam/submit` — grades **server-side** (correct answers never reach the browser),
   stores the result, and returns marks, pass/fail, and correct count — displayed instantly.

### Admin tabs

- **Candidates** — three sections:
  - *Candidates*: the directory — add / edit / delete candidates (name, email,
    phone) with search, a per-row "Assign Quiz" shortcut, and **bulk CSV
    upload** (upsert by email — latest values win, blank cells keep existing
    values, later rows win on duplicate emails within the file). Candidates can
    also register themselves on the exam portal's Register page.
  - *Quiz Assignments*: assign quizzes (multiple allowed) to a candidate email;
    table with search, pending/completed status and unassign. Completed
    assignments have an **↻ Allow Retake** toggle — once enabled, the candidate
    sees the quiz as pending again and can retake it (their earlier attempts
    stay in Candidate Records; the retake is consumed on submission, and
    re-assigning a completed quiz auto-enables the retake).
  - *Candidate Records*: spreadsheet table (Name, Email, Phone, Quiz, Marks,
    Result, Date), free-text search, delete, full **CSV download**, and a
    per-candidate **⬇ Results** button that downloads that candidate's entire
    attempted-quiz history with marks.
- **Quizzes** — add/edit/delete quizzes (name, total questions, **Select Random
  Questions** toggle, passing %, timing mode), search bar, a "🎲 random / → fixed"
  badge, and a "needs N more questions" badge when the bank is short.
- **Question Bank** — add/edit/delete questions (up to 8 options, difficulty,
  marks, **multi-quiz checkboxes**), quiz filter + free-text search, expandable
  options view, and **bulk CSV upload**.

### API routes

| Route | Methods | Purpose |
| --- | --- | --- |
| `/api/quizzes` | GET/POST/PUT/DELETE | Quiz CRUD (+ live question counts) — admin session required |
| `/api/questions` | GET/POST/PUT/DELETE | Question CRUD (up to 8 options, multi-quiz links) |
| `/api/questions/bulk` | POST | CSV bulk upload of questions for a quiz |
| `/api/candidates/bulk` | POST | CSV bulk upload of candidates (upsert by email) |
| `/api/assignments` | GET/POST/PATCH/DELETE | Assign quizzes to candidate emails; PATCH toggles retake eligibility |
| `/api/settings` | GET/PUT | Global Easy / Medium / Hard seconds |
| `/api/results` | GET/DELETE | Candidate attempt records |
| `/api/exam/register` | POST | Public self-registration (upsert by email — latest values win) |
| `/api/exam/login` | POST | Public candidate login by email |
| `/api/exam/available` | GET | The candidate's quiz cards (their assignments, with status) |
| `/api/exam/start` | POST | Exam generation (quiz availability validated) |
| `/api/exam/submit` | POST | Server-side scoring + result storage |

## Setup

### 1. Supabase project

This repo targets the Supabase project **exam-portal**
(`https://ctoiwytxfaoavjammkjw.supabase.co`). The schema is applied — see
`.env.local` for the values used. For a fresh project, run the DDL below in the
Supabase SQL Editor first (it creates the 3 tables, indexes and RLS policies,
and seeds one sample quiz):

<details>
<summary>Schema DDL</summary>

```sql
create table public.quizzes (
  id               uuid primary key default gen_random_uuid(),
  quiz_name        text    not null,
  total_questions  integer not null default 40 check (total_questions > 0),
  passing_percent  integer not null default 40 check (passing_percent between 0 and 100),
  timer_mode       text    not null default 'total' check (timer_mode in ('total','per_question')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.assignments (
  id         uuid primary key default gen_random_uuid(),
  email      text    not null,
  quiz_id    uuid    not null references public.quizzes(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (email, quiz_id)
);

create table public.questions (
  id               uuid primary key default gen_random_uuid(),
  quiz_id          uuid not null references public.quizzes(id) on delete cascade,
  question_text    text not null,
  option_1         text not null,
  option_2         text not null,
  option_3 text, option_4 text, option_5 text, option_6 text, option_7 text, option_8 text,
  correct_option   integer not null check (correct_option between 1 and 8),
  difficulty       text not null default 'Medium' check (difficulty in ('Easy','Medium','Hard')),
  total_marks      integer not null default 1 check (total_marks > 0),
  created_at       timestamptz not null default now()
);

create table public.question_quizzes (
  question_id uuid not null references public.questions(id) on delete cascade,
  quiz_id     uuid not null references public.quizzes(id) on delete cascade,
  primary key (question_id, quiz_id)
);

create table public.app_settings (
  id            int primary key default 1 check (id = 1),
  easy_seconds   int not null default 45,
  medium_seconds int not null default 60,
  hard_seconds   int not null default 90
);

create table public.attempts (
  id             uuid primary key default gen_random_uuid(),
  candidate_name text not null,
  email          text not null,
  phone          text,
  quiz_id        uuid references public.quizzes(id) on delete set null,
  quiz_name      text not null,
  question_ids   jsonb not null default '[]',
  answers        jsonb not null default '{}',
  marks_obtained integer not null default 0,
  total_marks    integer not null default 0,
  passing_marks  integer not null default 0, -- threshold snapshot (from passing_percent at start)
  passed         boolean not null default false,
  started_at     timestamptz not null default now(),
  submitted_at   timestamptz
);
```
</details>

### 2. Environment variables

Create `.env.local` (or set these in Vercel):

```
NEXT_PUBLIC_SUPABASE_URL=https://ctoiwytxfaoavjammkjw.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...

# Recommended for production (server-side only):
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
```

**Security note:** in demo mode (publishable key only) the tables use permissive RLS
policies so the app works out of the box. For a hardened deployment, set
`SUPABASE_SERVICE_ROLE_KEY` (it bypasses RLS entirely) and optionally drop the
`demo_all_*` policies so outsiders can't query the tables directly.

### 3. Run locally

```bash
npm install
npm run dev
```

- Admin backend: <http://localhost:3000>
- Candidate portal: <http://localhost:3000/exam>

## Deploy to Vercel

1. Push this repo to GitHub.
2. In Vercel: **Add New → Project → Import** the repo (framework auto-detects Next.js).
3. Add the environment variables above (Project → Settings → Environment Variables).
4. Deploy — every push to `main` redeploys automatically.

## Question CSV format (bulk upload)

Header (any order, case-insensitive):

```
question,option_1,option_2,option_3,option_4,option_5,option_6,option_7,option_8,correct_option,difficulty,total_marks
```

- `correct_option` — number `1`–`8` or letter `A`–`H`
- `difficulty` — `Easy` / `Medium` / `Hard` (default `Medium`)
- `total_marks` — default `1` (per-question timing comes from the global
  Easy / Medium / Hard seconds settings)
