# TM-U15 detail plan — Quiz grading

Revision: r2, 2026-12-25. Owner approval: 2026-12-28. Master plan: [techstack-migration](../../plan.md).

## 1. Binding Spec

### 1.1 Outcome and acceptance

A learner's quiz is read without its answers, graded by the NestJS API, stored per question and resumed on re-entry. The lesson is completed by the grading endpoint only. After the restrictive step no learner can read `exercises` through the Data API, while the admin editor keeps working on its current path until TM-U8.

| ID | Observable result |
| --- | --- |
| AC1 | An enrolled learner or an admin who opens a lesson's quiz gets, from the API, each question's id, text, four options in the order a to d, whether this caller already solved it, and whether this caller completed the lesson. No page, server payload, API answer, error or log carries `correct_answer` or `explanation`, before or after grading. |
| AC2 | A signed-in caller with access to the exercise's own course submits one answer (`a` to `d`) for one question and learns whether it is right and whether the lesson is now completed. The stored key is compared without regard to case or surrounding spaces (BL-010). Signed out is 401, malformed input 400, an unknown question 404, no access to the course 403; each refusal writes nothing. The CSRF checks apply. The user, lesson and course never come from the request. |
| AC3 | Every graded submission is stored in one row per learner and question: the last answer, the number of graded submissions and the time it was first solved. A solved question stays solved: a later wrong answer changes the last answer and the count only. |
| AC4 | A correct answer after which every current question of the lesson is solved by the caller records the completion in the same transaction. Two answers that solve the last two questions at the same time end with the lesson completed, once. A wrong answer never records a completion. A completion is never removed by grading, a redo or a change to the questions. |
| AC5 | A learner who leaves an unfinished quiz and returns starts at the first question not yet solved. "Câu tiếp theo" goes to the next unsolved question. When every question is solved but the lesson is not completed (an admin deleted the last unsolved one), the quiz opens its last question, and a correct answer completes the lesson. |
| AC6 | A learner who opens the quiz of a completed lesson, completions from before this unit included, sees the completed state with a link to the next lesson (when there is one) and "Làm lại". The redo starts at question 1, is graded by the server, goes through every question and ends in the completed state. |
| AC7 | A failed, timed-out or malformed grading answer shows a generic Vietnamese error, keeps the question and the selected option, shows neither right nor wrong, and lets the learner press again. A press while one is pending sends nothing. Repeating a submission whose answer was lost never loses a solved state or a completion. A question that no longer exists (404) refreshes the quiz instead, so the learner is not left on it. |
| AC8 | On completion the sidebar marks the lesson in this tab and in other open tabs, as TM-U13 does. The feedback, colors and wording of a right and a wrong answer, and the move to the next lesson 1.5 seconds after "Hoàn thành bài học", stay as they are. |
| AC9 | The browser makes no request to a Nest session route and none to PostgREST for the quiz (master decision 20). There is no service-role fallback. TM-P21 stays open. |
| AC10 | The additive migration gives `devspace_api` only the columns and the new table that AC1 to AC4 need. `anon` and `authenticated` have no privilege on the new table. The previous frontend keeps working against the new API and database. |
| AC11 | After the restrictive step an enrolled learner reads no `exercises` row through the Data API and `anon` holds no privilege on the table. An admin still lists, adds, edits and deletes questions in the current editor, AI bulk add included. `POST /api/learn/progress` refuses `via: "quiz"` with 400 and still saves nothing for a lesson that has exercises. Both migrations have a tested inverse. |

### 1.2 Scope and non-goals

- In scope: the quiz read, grading, stored answers, completion by grading, the resume, completed and redo states of the quiz page, the restriction on `exercises`, and the removal of what they replace (the ungraded completion, the browser-side comparison, the unused `getExerciseByLesson` in `lib/supabase.ts`). Closes TM-P6 and TM-P7. TM-P1 loses its quiz read.
- Non-goals: showing the explanation (D3, recorded as BL-F14), scores, a pass mark, an attempt history, showing stored answers to the learner or an admin, enforcing the learning order on the quiz page (it is not enforced today), moving the admin editor or the dashboard counts (TM-U8), the `enrollments` grant (TM-P20), a redesign, a new dependency.

### 1.3 Execution guardrails

| Guardrail | Failure if omitted |
| --- | --- |
| G1. Resolve the exercise, its lesson and that lesson's own `course_id` in the database, then check enrollment or the admin role, then grade, all in one transaction. | The API role bypasses RLS: a swapped id would grade, and by its answer reveal, a question of a course the caller has no access to. |
| G2. Serialize grading per learner and lesson inside that transaction, before reading which questions are solved. | Under read committed, two concurrent correct answers each miss the other's row, and the lesson stays uncompleted with nothing left to solve. |
| G3. `correct_answer` is read only inside the grading operation and never selected into an answer. `explanation` is granted to nobody new. | One wide projection sends the key back to the browser, which is TM-P7 again. |
| G4. The new table and its identity sequence are revoked from `public`, `anon` and `authenticated` by name and has RLS enabled with no policy. | The schema's default ACL makes it readable and writable by every client: a learner could mark questions solved. |
| G5. PR 1 keeps `via: "quiz"` in the progress route and the learner's `exercises` policy. Both go in PR 2, after PR 1 is live and the Owner's check passed. | The frontend that is live while the production gate waits would lose its quiz read or its completion. |
| G6. The success body of each route is parsed with its own schema in the Next server before use. | A malformed answer would be shown as a wrong answer or a completion. |

### 1.4 Owner decisions that bind this unit

- D1 (2026-12-25): store one row per learner and question (solved or not, number of tries, last answer) and resume at the first unsolved question. No attempt history.
- D2 (2026-12-25): a completed quiz opens on its completed state with "Làm lại". A redo never removes the completion.
- D3 (2026-12-25): the explanation is not shown in this unit.
- Master decisions 9, 11, 13, 16, 17, 20 and 21 apply. Under decision 21 the independent reviewer of the plan, the migrations and the diffs of this unit is Opus 5.6 at medium effort in a separate read-only session.

## 2. Repository facts

Baseline: `cabc203`, checked 2026-12-25. Hosted facts are catalog metadata read the same day; no row was read.

- `app/(main)/learn/[course]/[slug]/quiz/page.tsx` reads `exercises` with `select("*")` as the caller and passes `correct_answer` to the client component `Quiz`, which compares in the browser (`lib/quiz-answer.ts`) and calls `completeQuiz` after the last question. The page ignores a read error and shows "Chưa có bài tập" — justifies AC1, AC2, AC7.
- `LearnService.recordProgress` accepts `via: "quiz"` for any lesson with exercises, ungraded. `user_progress` is unique on (`user_id`, `lesson_id`) and the insert ignores a conflict — AC4, AC11, G5.
- `LearnService.quizFor` already returns the access verdict, the lesson and the outline; `quizAnswer` in `lib/learn-api.ts` is a `z.object`, which strips keys it does not know, so adding fields does not break the live frontend — AC10.
- Hosted `exercises`: RLS on; full table privileges for `anon` and `authenticated`; SELECT policy `exercises_select_enrolled_or_admin` (`is_admin()` or an enrollment in the lesson's course); INSERT, UPDATE and DELETE policies for admins only; `devspace_api` holds `SELECT (lesson_id)`. No view, function, trigger or publication in `public` uses the table — AC10, AC11.
- The door on `exercises` can close without touching the admin editor (the check master decision 16 asked for): the editor (`lib/supabase.ts`, `getExerciseByLessonId`, `addExercise`, `editExercise`, `deleteExercise`) runs as `authenticated`, and the policy already has a separate `is_admin()` branch. Dropping the enrollment branch removes the learner's rows and leaves the admin's; no column privilege has to differ between the two — AC11.
- The dashboard counts `exercises` and `user_progress` with the service role — unaffected by AC11.
- Seed: the student already completed lesson 3, whose quiz the rows T2, T3 and LA5 open, so AC6 changes what those rows see first. LA2 opens the same quiz as the admin, who has no completion, so it starts at question 1.
- `scripts/test-stack/audit.mjs` hashes every table in `public`, so the new table is audited without a change; `FixtureScope` (`__tests__/helpers/fixture-ownership.ts`) lists tables by name, selects and deletes by a column `id`, and refuses to delete a parent with dependents, so the new table needs an `id` and its place in the list before `exercises`.
- drizzle-orm wraps a driver error in `DrizzleQueryError` with the PostgreSQL code on `cause`, while `LearnService.guarded` reads `error.code` — the mapping of a foreign-key failure to 404 must read the cause.
- A deleted exercise is a real row delete; the admin has no soft delete. An edited question keeps its id.

## 3. Bounded implementation hypotheses

- Table `public.quiz_answers`: `id bigint` generated always as identity, primary key; `user_id uuid` (references `auth.users`, delete cascade), `exercise_id bigint` (references `exercises`, delete cascade), `last_answer text` with a check on `a` to `d`, `attempts integer` default 1 with a check above 0, `solved_at timestamptz` null, `updated_at timestamptz` default `now()`; unique (`user_id`, `exercise_id`), an index on `exercise_id` for the cascade. The lesson is found through the exercise. Names and types may change if AC3 and G4 hold.
- Grants to `devspace_api`: `SELECT (id, question, option_a, option_b, option_c, option_d, correct_answer)` on `exercises` (`lesson_id` exists), and on `quiz_answers` column-level SELECT, INSERT and UPDATE of what the upsert names; no DELETE and no table-level grant.
- Read: `GET /api/learn/quiz` gains `completed` and `questions: { id, question, options, solved }[]` ordered by id, bound to the authorized lesson. No new read route.
- Write: `POST /api/learn/quiz/answer` with `{ exerciseId, answer }`, answering 200 `{ correct, completed }`. `completed` says whether the caller's completion exists after the submission. The schema is in `lib/schemas/learn.ts`; unknown keys are stripped as in the sibling routes.
- Grading in one transaction: look up the exercise and its lesson, check access, take `pg_advisory_xact_lock` on a hash of learner and lesson, upsert the row (`attempts + 1`, `solved_at = coalesce(solved_at, now())` only when right), then, when right, insert the completion if no question of the lesson lacks the caller's solved row. The lock may be another mechanism if AC4's concurrent row passes. The lock is a statement of its own and the completion check runs in a later statement than the upsert: under read committed a statement's snapshot is taken before it waits, so merging them defeats G2. A question deleted during grading is a 404, not a 503. Otherwise keep the number of statements low: every press now crosses Vercel, Railway and the database.
- The normalized comparison moves from `lib/quiz-answer.ts` to the backend with its unit test, because the API build includes only `lib/schemas` from `lib/`.
- `submitQuizAnswer` server action in `app/action/progress.ts`, through `callApi` and `apiFetch`, replaces `completeQuiz`. A 401 gives the sign-in message, a 404 its own marker so the component can refresh, and every other failure the generic message.
- `Quiz` receives questions without answers plus `completed`. The completion is saved by the last correct answer, so "Hoàn thành bài học" only shows the completed state and navigates; the sidebar is told as soon as the answer reports the completion. If the client has no unsolved question left and the answer says not completed, a question was added meanwhile: refresh the quiz instead of showing completion. A 404 refreshes it too. `router.refresh()` keeps client state, so the position and the solved set are reset from the new questions.
- Restrictive SQL: drop `exercises_select_enrolled_or_admin`, create `exercises_select_admin` (`for select to authenticated using (public.is_admin())`), revoke all on `exercises` and its sequence from `anon`, and leave `authenticated` with SELECT, INSERT, UPDATE and DELETE on the table. The insert goes to a `BY DEFAULT` identity column, which should need no sequence privilege; the CP3 trial decides whether the sequence grant of `authenticated` may go too. A guard refuses to run when the policies or ACLs differ from the reviewed snapshot, as TM-U14's does.

## 4. Checkpoints

Two sequential PRs, because the live frontend reads `exercises` directly until PR 1 is live. One writer.

| CP | Outcome | Verification |
| --- | --- | --- |
| CP1 | PR 1, `feat/tm-u15-quiz-grading`: additive migration and rollback, quiz read with questions, grading route (AC1–4, AC10) | First prove the grants, the upsert and the concurrent completion under `devspace_api` on the test stack, before the route is written. Independent review of the SQL before the dev apply; then `npm run api:schema:pull` and the generated files in the same change. `npm test` (`quiz.test.ts`, `learn`, `progress`, `guards`, `api-role`) |
| CP2 | PR 1: server action and quiz page (AC5–9), removal of `completeQuiz`, the browser comparison and `getExerciseByLesson` | Component, unit and E2E rows below, then full regression and manual row 1. Merge only after the hosted additive apply |
| CP3 | PR 2, `feat/tm-u15-close-exercise-access` from updated `main` after manual row 2: restrictive migration and rollback, `via: "quiz"` removed from the route and its schemas (AC11) | Catalog and actor rows before, after and after rollback; admin editor rows; full regression; hosted postflight and manual row 3 before the merge |

Full regression is unfiltered `npm test` and `npm run test:e2e`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run typecheck:api`, `npm run lint:api`, `npm run build:api`, `npm run api:schema:check` and `npm run docs:check`, through the repository's fnm wrapper.

### Verification allocation

Each authorization, grant, policy and lock row is proven by a local mutation that makes it fail, then restored.

| Guarantee / actor / condition | Layer | Assertion | Existing or new file / row | Prerequisites / extension / blocker |
| --- | --- | --- | --- | --- |
| AC1, enrolled learner, admin, not enrolled, signed out | API | Exact keys of the answer and of each question; questions of this lesson only, in order; `solved` and `completed` of the caller only, with a second learner's rows present; 403 and 401 carry no question. Takes over the guarantees of rls C4 and C5 before CP3 | New `__tests__/api/quiz.test.ts`; `learn.test.ts` AC4 row updated | Owned course with two lessons with exercises and two enrolled learners |
| AC2, each refusal | API | 401, 400 (missing, `e`, `A`, non-integer), 404, 403, cross-site 403; no `quiz_answers` or `user_progress` row after each | `quiz.test.ts`; route list in `guards.test.ts` | As above |
| AC2, legacy key ` B ` | API and unit | Graded right for `b` | `quiz.test.ts`; the `quiz-answer` unit test moved with the helper | Fixture row written by the service role |
| AC3, AC4 | API | Wrong then right then wrong: last answer, count and an unchanged `solved_at`; completion only after the last question; none after a wrong answer; a later added question leaves the completion | `quiz.test.ts` | As above |
| AC4, two last answers at once | API | Two sessions of one learner answer the last two questions while a third connection holds the lock until both wait; one completion exists after release. Removing the lock fails the row | `quiz.test.ts` | Observe the waiters in `pg_stat_activity` or `pg_locks` on the test stack; `Promise.all` alone is not proof |
| AC2, a question deleted while its grading waits on the lock | API | 404, no `quiz_answers` or completion row | `quiz.test.ts` | The same held lock; the service role deletes the exercise before the release |
| AC1, no key in errors or logs | API | After a wrong answer, a 404 and a forced database failure, the API process output holds neither the fixture's explanation nor its question or options | `quiz.test.ts` | Read the test process's captured output; the letter of the key alone is not searchable, so the check is on the row's unique texts |
| AC5–8 | Component | Resume position, next unsolved, all solved but not completed, completed state, redo, wrong then retry, pending press, error result, thrown call, a question added or deleted meanwhile (404 refreshes, then a rerender with the changed questions shows the right one), one announcement on completion | `__tests__/unit/components/Quiz.test.tsx` reworked | The server action is replaced |
| AC2, AC7, action boundary | Unit | Malformed arguments call nothing; status mapping; malformed 200 is a failure | `action-parse.test.ts`, `my-learning-api.test.ts`, `learn-schemas.test.ts`, `learn-api.test.ts` | None |
| AC1, no key in the page | E2E | The quiz page's HTML and its RSC response contain the options but neither the fixture's explanation nor a `correct_answer` or `correctAnswer` key | `student.spec.ts`, T2 extended | The fixture explanation must be unique text |
| AC4–6, persistence in a browser | E2E | T13 answers one question, reloads, resumes at the second, completes, reloads to the completed state and redoes; stored rows read back. T19 becomes a failed grading, then a second press. T3 and LA5 start from the completed state of lesson 3; LA2 (admin) starts at question 1 | `student.spec.ts`, `learn-access.spec.ts` | Add `quiz_answers` to `FixtureScope` and to `createLearningCourseFixture`; T3 writes for the seed student and must own its rows. T19 needs a grading entry in `FAULT_ROUTES` (`backend/e2e/main.ts`) |
| AC9 | E2E | No browser request to `/rest/v1/exercises` or a Nest session route on the quiz page | `student.spec.ts`, T13; LA5 | `WATCHED` (`__tests__/e2e/learning-requests.ts`) matches neither path today: add both and prove the row fails on such a request |
| AC10, AC11, roles | RLS | Exact column and table privileges of `devspace_api`; none for clients on `quiz_answers` and its sequence; C4, C5 become refusals or zero rows with the rows proven to exist; C6 kept; admin insert with returning, update and delete still work; both inverses restore the earlier catalog; the guard refuses a drifted policy | `api-role.test.ts`, `content.test.ts`, a probe in the shape of `client-doors-probe.ts` | None |
| AC11, unmoved admin path | E2E | The exercise rows of `admin-content-forms.spec.ts` and A7 pass unchanged | Existing | None |
| AC11, progress route | API | `via: "quiz"` is 400 and writes nothing; `via: "lesson"` on a lesson with exercises still saves nothing | `progress.test.ts` | Rows that seed a completion through `via: "quiz"` move to grading or the fixture client |

### Residual manual QA

| # | Who | Action | Expected | Needs | Reason for manual check |
| --- | --- | --- | --- | --- | --- |
| 1 | Agent on dev, before the PR 1 merge | As the seed student, open the quiz of lesson 3 at 375, 768 and 1280 px: completed state, redo, a wrong and a right answer | The new state matches the page's look, nothing overflows, the pending state of "Kiểm tra" is clear | Additive migration on dev under its own grant; read the affected rows first and restore them | Visual judgment |
| 2 | Owner on production, after PR 1 | On a lesson with an unfinished quiz: answer one question, leave, return, finish; open a lesson completed earlier; redo it | Resumes at the right question, completes, marks the sidebar, old completions still show, and the delay after "Kiểm tra" is acceptable | Live deployment and an enrolled account | Real latency and old data. Blocks PR 2 |
| 3 | Owner on production, after the restrictive apply | Answer a quiz question as a learner; list, add, edit and delete a temporary question as an admin | Both work | Owner sessions; the temporary question is removed | Live grants. Blocks the PR 2 merge |

## 5. Risks, rollout and rollback

| Risk | Mitigation |
| --- | --- |
| A learner is stuck: all solved, not completed | G2, the concurrent row, and AC5's reopened last question |
| Each check of an answer now waits for the network | Few statements, a pending state, manual row 2; the Owner decides if it is too slow |
| The admin editor loses access at the restriction | The policy keeps `is_admin()`; admin rows at the rls and E2E layers and in the postflight |
| A learner can still complete a quiz ungraded between PR 1 and PR 2 | The same as today, accepted for that window; PR 2 removes it |
| A tab opened before a deployment calls a removed action | It shows the error toast and saves nothing; a reload fixes it |
| An edited question stays solved for those who solved it, because it keeps its id | Accepted (AC3, and AC4 for the completion); a deleted and re-added question counts as new |
| A lost answer inflates the number of tries | Accepted: it counts graded submissions and is not shown |

1. The plan passes independent review and the Owner approves it. Implementation, commit, push, PR, dev apply, hosted prepare, hosted apply and merge are separate grants. One assigned implementor writes the code.
2. Each migration and its rollback pass independent review before the dev or hosted apply. Each hosted apply needs a fresh Owner backup, a passing `npm run backup:check` and the two grants of [Hosted apply](../../../../../.claude/skills/supabase-migration/references/hosted-apply.md).
3. PR 1: additive apply after green CI and before the merge; Main compares the catalog with AC10; merge; production gate; manual row 2.
4. PR 2: restrictive apply before the merge; Main compares the catalog with AC11 and, under its own grant, runs a rolled-back simulation as `anon`, an enrolled learner and an admin with control rows; manual row 3; merge; production gate.
5. Record closed TM-P6 and TM-P7, the quiz read gone from TM-P1, and in TM-P20 that the `exercises` policy no longer reads `enrollments`.

- Stop when: the target, history or snapshot differs, a gate fails, a privilege is unexplained, or a manual row fails.
- Rollback before the restriction: put the previous frontend back; it still reads `exercises` and saves through `via: "quiz"`. The API and the table may stay.
- Rollback after the restriction: restore the learner's `exercises` policy first, as a new reviewed migration with its own backup and grants, and the `via: "quiz"` path if it is gone; only then go back to a frontend from before PR 1. Going back to PR 1's frontend needs neither.
- What cannot be undone: dropping `quiz_answers` deletes learners' stored answers, so its inverse is for the test stack; on hosted the table stays. Completions are kept in every case.

## 6. Progress

Current State and milestones: [progress.md](../../progress.md).
