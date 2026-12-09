-- Rollback for techstack-migration TM-U13 (restrictive): restores the baseline grants of anon and authenticated on
-- enrollments and user_progress and the realtime publication entry, so the direct ACLs match the state before the
-- migration of the same name. The column grant is revoked first: restoring the table grant does not remove it
-- (supabase-migration, trap 3).
begin;

revoke select (user_id, course_id) on public.enrollments from authenticated;

grant all on public.enrollments to anon, authenticated;
grant all on public.user_progress to anon, authenticated;

alter publication supabase_realtime add table only public.user_progress;

commit;
