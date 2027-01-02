-- techstack-migration TM-U15 AC11, ADR 0008: closes the direct browser door to the questions and their answers.
-- Since TM-U15 PR 1 a learner gets questions and grades only through the API, so only an admin reads
-- public.exercises as a client and anon holds no privilege on the table or its identity sequence.
-- authenticated keeps exactly SELECT, INSERT, UPDATE and DELETE, because admins use the same role and edit questions
-- directly; the row policies are the boundary, so a learner's direct read matches zero rows instead of raising an
-- error. It loses the sequence too: an identity default needs no privilege on its sequence.
-- The three admin write policies, devspace_api and service_role are unchanged.
-- Rollout: restrictive, applied only after the code that reads and grades a quiz through the API is live in
-- production (TM-U15 PR 1).

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
-- Policy expressions below deparse with qualified names whatever path the caller has.
set local search_path = '';

-- The rollback restores exactly this state, so refuse to replace anything else. The admin write policies are compared
-- too, because they become the only client write boundary.
do $$
declare
  admin_row constant text := '(auth.uid() IN ( SELECT profiles.id FROM public.profiles WHERE (profiles.role = ''admin''::text)))';
begin
  if not exists (select from pg_catalog.pg_class
       where oid = 'public.exercises'::regclass and relrowsecurity and not relforcerowsecurity)
     or (select array_agg(policyname || ' ' || permissive || ' ' || cmd || ' ' || roles::text
                          || ' using ' || regexp_replace(coalesce(qual, '-'), '\s+', ' ', 'g')
                          || ' check ' || regexp_replace(coalesce(with_check, '-'), '\s+', ' ', 'g')
                          order by policyname collate "C")
         from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'exercises')
     is distinct from array[
       'Admins can delete exercises PERMISSIVE DELETE {authenticated} using ' || admin_row || ' check -',
       'Admins can insert exercises PERMISSIVE INSERT {authenticated} using - check ' || admin_row,
       'Admins can update exercises PERMISSIVE UPDATE {authenticated} using ' || admin_row || ' check -',
       'exercises_select_enrolled_or_admin PERMISSIVE SELECT {authenticated} using (public.is_admin() OR (EXISTS ( SELECT 1 FROM (public.lessons l JOIN public.enrollments e ON ((e.course_id = l.course_id))) WHERE ((l.id = exercises.lesson_id) AND (e.user_id = ( SELECT auth.uid() AS uid)))))) check -'] then
    raise exception 'TM-U15 exercise policies differ from the reviewed snapshot';
  end if;

  -- Every direct entry, so a grant to PUBLIC or to another role is a difference as well.
  if (select array_agg(entry order by entry collate "C") from (
        select c.relname || ' ' || a::text as entry
        from pg_catalog.pg_class c, unnest(c.relacl) a
        where c.oid in ('public.exercises'::regclass, 'public.exercises_id_seq'::regclass)
        union all
        select 'column ' || c.attname || ' ' || a::text
        from pg_catalog.pg_attribute c, unnest(c.attacl) a
        where c.attrelid = 'public.exercises'::regclass and not c.attisdropped
      ) entries)
     is distinct from array[
       'column correct_answer devspace_api=r/postgres',
       'column id devspace_api=r/postgres',
       'column lesson_id devspace_api=r/postgres',
       'column option_a devspace_api=r/postgres',
       'column option_b devspace_api=r/postgres',
       'column option_c devspace_api=r/postgres',
       'column option_d devspace_api=r/postgres',
       'column question devspace_api=r/postgres',
       'exercises anon=arwdDxtm/postgres',
       'exercises authenticated=arwdDxtm/postgres',
       'exercises postgres=arwdDxtm/postgres',
       'exercises service_role=arwdDxtm/postgres',
       'exercises_id_seq anon=rwU/postgres',
       'exercises_id_seq authenticated=rwU/postgres',
       'exercises_id_seq postgres=rwU/postgres',
       'exercises_id_seq service_role=rwU/postgres'] then
    raise exception 'TM-U15 exercise privileges differ from the reviewed snapshot';
  end if;
end;
$$;

revoke all on public.exercises from anon, authenticated;
grant select, insert, update, delete on public.exercises to authenticated;
revoke all on sequence public.exercises_id_seq from anon, authenticated;

-- is_admin() is security definer, so it reads profiles without that table's policies. Do not wrap it in a subquery
-- (supabase-migration, trap 1).
drop policy "exercises_select_enrolled_or_admin" on public.exercises;
create policy "exercises_select_admin" on public.exercises
  for select to authenticated
  using (public.is_admin());

commit;
