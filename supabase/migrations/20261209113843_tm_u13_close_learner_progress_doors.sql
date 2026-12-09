-- techstack-migration TM-U13 AC12 / G6, ADR 0008: closes the direct browser doors to learner progress and enrollment.
-- Since TM-U13 AC10 the app reads and writes both only through the API (the admin dashboard reads them with the
-- service role), so anon and authenticated keep only what the policies that read enrollments need: the exercises
-- select, reviews insert and comments insert policies run as the caller and read enrollments.user_id and course_id,
-- so authenticated keeps exactly those two columns. A column grant after the table revoke, because a column revoke
-- does nothing under a table grant (supabase-migration, trap 3). No policy changes and devspace_api is untouched;
-- service_role and the security definer payment functions keep their access.
-- user_progress leaves the supabase_realtime publication: no client subscribes to it any more, and with no grant left
-- a subscription could deliver nothing.
-- Rollout: restrictive, applied only after the code that uses the API routes is live in production (TM-U13 PR 1).

begin;

revoke all on public.user_progress from anon, authenticated;

revoke all on public.enrollments from anon, authenticated;
grant select (user_id, course_id) on public.enrollments to authenticated;

alter publication supabase_realtime drop table public.user_progress;

commit;
