-- techstack-migration TM-U14 AC11, ADR 0008: closes the direct browser doors to lesson notes and base profiles.
-- Since TM-U14 PR 1 the app reads and writes a learner's notes and own profile only through the API, so anon and
-- authenticated lose every privilege on notes (its policies stay, unreachable without a grant), and only an admin
-- reads or updates public.profiles as a client. Admin screens, the policies of other tables that look up the
-- caller's admin row, profile_cards, devspace_api and service_role keep their access.
-- profiles keeps its table grants: admins use the same authenticated role, so the row policies are the boundary. A
-- learner's direct read or update therefore matches zero rows instead of raising an error.
-- Rollout: restrictive, applied only after the code that uses the API routes is live in production (TM-U14 PR 1).

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
-- Policy expressions below deparse with qualified names whatever path the caller has.
set local search_path = '';

-- The rollback restores exactly this state, so refuse to replace anything else. The admin UPDATE policy is compared
-- too, because it becomes the only client update path.
do $$
begin
  if not (select relrowsecurity from pg_catalog.pg_class where oid = 'public.profiles'::regclass)
     or (select array_agg(policyname || ' ' || cmd || ' ' || roles::text || ' '
                          || regexp_replace(coalesce(qual, ''), '\s+', ' ', 'g')
                          || ' ' || coalesce(with_check, '') order by policyname)
         from pg_catalog.pg_policies
         where schemaname = 'public' and tablename = 'profiles' and cmd in ('SELECT', 'UPDATE', 'ALL'))
     is distinct from array[
       'Admins can update any profile UPDATE {authenticated} (auth.uid() IN ( SELECT profiles_1.id FROM public.profiles profiles_1 WHERE (profiles_1.role = ''admin''::text))) ',
       'Users can update own profile or Admin UPDATE {public} ((auth.uid() = id) OR public.is_admin()) ',
       'profiles_select_self_or_admin SELECT {authenticated} ((id = auth.uid()) OR public.is_admin()) '] then
    raise exception 'TM-U14 profile policies differ from the reviewed snapshot';
  end if;

  if not exists (select from pg_catalog.pg_class where oid = 'public.notes'::regclass
       and array['anon=arwdDxtm/postgres', 'authenticated=arwdDxtm/postgres'] <@ relacl::text[])
     or not exists (select from pg_catalog.pg_class where oid = 'public.notes_id_seq'::regclass
       and array['anon=rwU/postgres', 'authenticated=rwU/postgres'] <@ relacl::text[])
     or exists (select from pg_catalog.pg_class c, lateral aclexplode(c.relacl) a
       where c.oid in ('public.notes'::regclass, 'public.notes_id_seq'::regclass) and a.grantee = 0)
     or exists (select from pg_catalog.pg_attribute c, lateral aclexplode(c.attacl) a
       where c.attrelid = 'public.notes'::regclass
         and a.grantee in (0, 'anon'::regrole, 'authenticated'::regrole)) then
    raise exception 'TM-U14 note privileges differ from the reviewed snapshot';
  end if;
end;
$$;

revoke all on public.notes from anon, authenticated;
revoke all on sequence public.notes_id_seq from anon, authenticated;

-- is_admin() is security definer, so it reads profiles without re-entering this policy. Do not wrap it in a
-- subquery (supabase-migration, trap 1).
drop policy "profiles_select_self_or_admin" on public.profiles;
create policy "profiles_select_admin" on public.profiles
  for select to authenticated
  using (public.is_admin());

-- "Admins can update any profile" stays as the only update path.
drop policy "Users can update own profile or Admin" on public.profiles;

commit;
