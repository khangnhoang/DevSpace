-- techstack-migration TM-U13 / ADR 0008 D7: the columns the API writes and reads for free-course enrollment with its
-- admin notifications, lesson progress, the course page's enrollment state and the profile course dashboard.
-- Column grants only, never a table grant (supabase-migration, trap 3). The API role bypasses RLS, so these grants are
-- the whole boundary of what the new routes can touch: the handlers take the user id from the session, the price and
-- the lesson's course from the database, and decide access themselves before they write.
-- The identity columns (enrollments.id GENERATED ALWAYS, user_progress.id and notifications.id) and the defaulted
-- columns (created_at, completed_at, is_read) are filled by the database, so no sequence privilege and no column
-- privilege on them is granted; the repeat-safe inserts conflict on (user_id, course_id) and (user_id, lesson_id),
-- whose columns the role can already read or is granted below.
-- TM-U5's select (user_id, course_id) on enrollments stays: each revoke below names only the privilege kind and the
-- columns its grant restores. Anon and authenticated keep their current privileges; closing their doors is the later
-- restrictive migration of TM-U13, applied after the frontend that calls these routes is live.
-- Rollout: additive, applied before the PR merges; the frontend calls the routes only after the merge.

begin;

-- The role holds none of these today (TM-U3 to TM-U5 never grant them), so this only makes the starting point explicit
-- before the exact grants, and lets the rollback restore the earlier state exactly.
revoke insert (user_id, course_id) on public.enrollments from devspace_api;
revoke select (created_at) on public.enrollments from devspace_api;
revoke select (user_id, lesson_id, completed_at) on public.user_progress from devspace_api;
revoke insert (user_id, lesson_id) on public.user_progress from devspace_api;
revoke insert (receiver_id, actor_id, title, message, link, type) on public.notifications from devspace_api;
revoke select (full_name) on public.profiles from devspace_api;

-- Free enrollment: the caller's own row; created_at orders the profile dashboard.
grant insert (user_id, course_id) on public.enrollments to devspace_api;
grant select (created_at) on public.enrollments to devspace_api;
-- Progress: the caller's own rows, read for the sidebar, the order check, the continue link and the dashboard.
grant select (user_id, lesson_id, completed_at) on public.user_progress to devspace_api;
grant insert (user_id, lesson_id) on public.user_progress to devspace_api;
-- The admin notifications written in the enrollment's transaction; is_read and created_at take their defaults.
grant insert (receiver_id, actor_id, title, message, link, type) on public.notifications to devspace_api;
-- The learner's name in the notification message.
grant select (full_name) on public.profiles to devspace_api;

commit;
