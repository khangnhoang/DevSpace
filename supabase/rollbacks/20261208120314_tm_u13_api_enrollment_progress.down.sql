-- Rollback for techstack-migration TM-U13 (additive): removes the column grants of the migration of the same name,
-- which restores the TM-U5 grants of devspace_api exactly (select (user_id, course_id) on enrollments stays). Run it
-- only after every code version that calls the enrollment, progress and dashboard routes of the TM-U13 backend is
-- gone, and before the rollback of the TM-U5 migration.
begin;

revoke insert (user_id, course_id) on public.enrollments from devspace_api;
revoke select (created_at) on public.enrollments from devspace_api;
revoke select (user_id, lesson_id, completed_at) on public.user_progress from devspace_api;
revoke insert (user_id, lesson_id) on public.user_progress from devspace_api;
revoke insert (receiver_id, actor_id, title, message, link, type) on public.notifications from devspace_api;
revoke select (full_name) on public.profiles from devspace_api;

commit;
