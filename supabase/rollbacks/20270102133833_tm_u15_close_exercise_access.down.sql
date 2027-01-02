-- Rollback for techstack-migration TM-U15 (restrictive): restores the client grants on exercises and its identity
-- sequence and the enrolled-or-admin select policy, exactly as before the migration of the same name.
-- It lets an enrolled learner read correct_answer directly again: on hosted, only with an Owner recovery decision and
-- as a new forward migration.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

drop policy "exercises_select_admin" on public.exercises;
create policy "exercises_select_enrolled_or_admin" on public.exercises
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1
      from public.lessons l
      join public.enrollments e on e.course_id = l.course_id
      where l.id = exercises.lesson_id
        and e.user_id = (select auth.uid())
    )
  );

grant all on sequence public.exercises_id_seq to anon, authenticated;
grant all on public.exercises to anon, authenticated;

commit;
