-- techstack-migration TM-U15 AC10, ADR 0008 D7: stored quiz answers, and what the API needs to read and grade a quiz.
-- Rollout: additive. Main applies it after an Owner backup and grants, before PR 1 merges. The live frontend still
-- reads exercises as the learner, so that access closes in a later restrictive migration, once PR 1 is live and the
-- Owner's check passed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- One row per learner and question, no history. attempts counts graded submissions; solved_at is the first right one.
create table public.quiz_answers (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  exercise_id bigint not null references public.exercises (id) on delete cascade,
  last_answer text not null check (last_answer in ('a', 'b', 'c', 'd')),
  attempts integer not null default 1 check (attempts > 0),
  solved_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, exercise_id)
);
-- The unique index starts with user_id, so it cannot serve the cascade from exercises.
create index quiz_answers_exercise_id_idx on public.quiz_answers (exercise_id);

-- The default ACL gives clients every privilege on new objects: a learner could mark questions solved.
revoke all on public.quiz_answers from public, anon, authenticated;
revoke all on sequence public.quiz_answers_id_seq from public, anon, authenticated;
-- No policy on purpose: only the API (BYPASSRLS) and the service role reach the rows.
alter table public.quiz_answers enable row level security;

-- The API bypasses RLS and must check course access itself. lesson_id is granted since TM-U5. correct_answer is for
-- the grading operation only and never leaves the API; explanation stays ungranted.
grant select (id, question, option_a, option_b, option_c, option_d, correct_answer)
  on public.exercises to devspace_api;

-- Exactly what the grading upsert and the solved check name. Defaults fill id, attempts and updated_at of a new row,
-- and identity generation needs no sequence privilege.
grant select (user_id, exercise_id, attempts, solved_at),
      insert (user_id, exercise_id, last_answer, solved_at),
      update (last_answer, attempts, solved_at, updated_at)
  on public.quiz_answers to devspace_api;

commit;
