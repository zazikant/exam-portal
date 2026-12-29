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

