# Exam Portal

- **Admin login:** https://exam-portal-liard-six.vercel.app/
- **Candidate registration (register / update info):** https://exam-portal-liard-six.vercel.app/register
- **Candidate login (email) — view available exams:** https://exam-portal-liard-six.vercel.app/exam

## Fast server-side search + pagination (all admin tabs)

Every admin table (Candidates, Quiz Assignments, Candidate Records, Quizzes,
Question Bank) is **server-paged**: the search box hits the API with
`?page&pageSize&q…` (300 ms debounce) and only the visible page is fetched —
the ILIKE filter runs in Postgres, not in the browser. Ported from the
csv-chat-vercel 4-layer pattern. See [`FAST_TAB_SEARCH.sql`](FAST_TAB_SEARCH.sql)
for the full DDL (already applied to the production database).

| Layer | What |
|---|---|
| **Database** | `pg_trgm` GIN trigram indexes on every searched text column (question text + all 8 options, candidate name/email/phone, quiz name, assignment email, attempt name/email/phone/quiz) so `ILIKE '%term%'` is a Bitmap Index Scan instead of a Seq Scan; B-tree indexes on the default sort orders; five `search_*` RPCs that return the page + a `count(*) OVER()` window total in **one round-trip**. |
| **API** | `GET /api/{candidates,quizzes,questions,assignments,results}` accept `?page&pageSize&q` (+ `difficulty`, `quiz`, `email` where applicable) → `{rows, total, page, pageSize}` via the RPC; `?export=1` returns **all** matching rows (looped 1000/page) so CSV downloads match the header total. Without `page` the legacy bare-array shape is kept (modals + dropdowns still work). Falls back to fetch-all + in-memory filter if the RPC isn't deployed. |
| **UI** | `hooks/useDebounce.ts` (300 ms) + a fetch `useEffect` keyed on `[page, debouncedSearch, filters, refreshToken]`; `startTransition` keeps typing responsive; shared `components/Pagination.tsx` footer (first/prev/next/last); page auto-clamps when a delete shrinks the list. Bulk selection on the Question Bank is page-scoped (ids accumulate across pages). |

RPCs (all `STABLE SECURITY DEFINER`, pinned `search_path`):

- `search_candidates(p_search, p_page, p_page_size)`
- `search_quizzes(p_search, p_page, p_page_size)` — `question_count` computed in-DB
- `search_questions(p_search, p_difficulty, p_quiz_id, p_page, p_page_size)` — quiz memberships returned as `quiz_ids` / `quiz_names` arrays
- `search_assignments(p_search, p_email, p_page, p_page_size)` — completed flag + `_pending_count` window
- `search_attempts(p_search, p_email, p_page, p_page_size)`

Sort orders use the `id` UUID as a tie-breaker so rows never drift across
page boundaries when timestamps collide.

## Default Quizzes + bulk operations

See [`DEFAULT_QUIZZES.sql`](DEFAULT_QUIZZES.sql) for the DDL (already applied
to the production database).

**Default Quiz** — toggle it per-row in the Quizzes tab (★/☆ button, left of
Edit). A default quiz is auto-assigned to **every** candidate email the
moment it hits the system (`/api/exam/register`, `/api/exam/login`,
`/api/exam/available`) via the `sync_default_assignments(email)` RPC —
unless the admin explicitly unassigned that quiz for that email, which is
recorded in `assignment_revocations` so it never silently comes back.
Manually re-assigning (Assign Quiz modal) clears the revocation. Deleting a
candidate resets their revocations, so a re-registered same email starts
fresh. Multiple defaults are allowed.

**Bulk selection** — every admin table now has a checkbox column with
select-all (page-scoped; ids accumulate across pages) and a bulk action:

| Table | Bulk action | API |
|---|---|---|
| Candidates | Delete Selected (also removes their assignments) | `DELETE /api/candidates {ids}` |
| Quiz Assignments | Unassign Selected (default quizzes get revoked for that email) | `DELETE /api/assignments {ids}` |
| Candidate Records | Delete Selected | `DELETE /api/results {ids}` |
| Quizzes | Delete Selected (orphaned questions cleaned up) | `DELETE /api/quizzes {ids}` |
| Question Bank | Delete Selected | `DELETE /api/questions {ids}` |

**Assign Quiz modal** — searchable quiz list (filter by name) with a
scrollable checkbox list, so large quiz libraries stay easy to pick from.

## Detailed answer reports (Candidate Records tab)

Every attempt already stores `question_ids` (the served set, in order) and
`answers` (`{question_id: chosen option 1-8}`, graded server-side at submit).
The `get_attempt_details(attempt_ids)` RPC (see
[`DETAILED_REPORTS.sql`](DETAILED_REPORTS.sql), applied to production)
explodes each attempt into one row per question — chosen option + text,
correct option + text, ✓/✗ outcome, question marks — in a single round
trip. Deleted since questions left-join as NULL and show as
"(deleted question)".

`GET /api/results/report` (admin) powers three downloads in the Candidate
Records tab, each a CSV with one row per question:

- **📋 Detail** (per row) — that attempt only
- **📋 Detailed Report (N)** — the checkbox selection
- **📋 Detailed Report (All)** — every attempt matching the current search
  (looped 1000/page like the CSV export)

Columns: candidate, email, phone, quiz, submitted at, result, marks, Q#,
difficulty, question, their answer, correct answer, outcome, Q marks. The
Result column is lifecycle-aware: **IN PROGRESS** for going exams,
**TERMINATED** for terminated ones (marks show "—" — never a misleading
score or FAILED), and PASSED/FAILED only once submitted.

## Anti-cheat: copy protection + tab-switch termination + admin resume

See [`EXAM_TERMINATE_RESUME.sql`](EXAM_TERMINATE_RESUME.sql) (applied to
production). Attempt lifecycle:
`in_progress → terminated → (admin resume) → submitted`.

**Copy protection** (exam page, while an exam is active): text selection,
copy, cut, paste, right-click, drag and Ctrl/⌘+C/X/V/A are all blocked on
the question and options (`select-none` + document-level event listeners).

**Tab-switch termination**: when the exam tab loses visibility (new tab,
tab switch, minimize) the client immediately terminates the exam via
`POST /api/exam/terminate` and shows a blocking modal. Refresh and tab
close are excluded (a `beforeunload` guard) — those instead snapshot
progress via `sendBeacon → POST /api/exam/save`, so a refresh restores the
same questions, the saved answers and the running clock (in-progress time
is never paused; `/api/exam/start` reuses the existing attempt instead of
creating a duplicate).

**Termination snapshot**: answers so far, the current question and the
remaining time. A terminated exam cannot be started or submitted (403) —
the card shows TERMINATED on the candidate portal.

**Admin resume**: the terminated row in the Candidate Records tab shows a
TERMINATED badge + a **▶ Resume** button (`PATCH /api/results {id, resume:
true}`). The candidate then continues from the snapshot — same questions,
their saved answers, the question they were on — with the remaining time
as of termination (the clock is paused while terminated). In per-question
mode the current question's countdown continues from its remaining time.

**Closed tab = paused, resumable any time.** The exam clock only runs
while the exam page is open. Progress is snapshotted on every answer,
every 30 seconds, and on unload (`sendBeacon → POST /api/exam/save`); the
snapshotted remaining time is **frozen** until the candidate opens the
exam again — so closing the tab (or a crash) retains the state and the
candidate resumes from that point at any time, with the time they had
left. The exam is never auto-completed by away time; only a genuine
timeout while the page is open auto-submits.

**Filters (Candidates tab)** — all three tables support structured,
server-side filters (combined with the free-text search, applied in the
search RPCs — see [`CANDIDATES_TAB_FILTERS.sql`](CANDIDATES_TAB_FILTERS.sql)):

- **Candidates** — search only in the UI (the assignment filter remains
  available server-side via `?quiz` / `?unassigned=1` on the API, just not
  exposed as a dropdown)
- **Quiz Assignments** — quiz + status (*Any / Pending / Completed*)
- **Candidate Records** — quiz + status (*Any / In progress / Terminated /
  Passed / Failed*); the summary CSV and the Detailed Report (All) exports
  respect the active filters

**Unassigning cleans up dead exams.** Removing an assignment (single,
bulk, or all-for-email) also deletes the candidate's **open** exams
(in-progress / terminated) for that quiz — they can't be continued without
the assignment, so they'd be dead rows in Candidate Records. Submitted
records are always kept as history. Deleting a candidate does the same for
all their open exams. `DELETE /api/assignments` reports
`attempts_removed`.

**Retake (bulk too).** Retake eligibility can be toggled per row on the
Quiz Assignments table, per submitted record in Candidate Records (↻
Retake, via email + quiz pair), or in bulk: select multiple rows on
either table → **↻ Allow Retake (N)** (`PATCH /api/assignments` accepts
`{id}`, `{ids}`, `{email, quiz_id}` or `{pairs}`).



Other API additions: `PATCH /api/quizzes {id, is_default}` (toggle default),
`search_quizzes` now returns `is_default`, and all bulk `{ids}` params are
validated with `Array.isArray` (a malformed payload gets a clean 400, never
a 500).



