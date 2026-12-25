-- Rollback for techstack-migration TM-U14 (restrictive): restores the client grants on notes and its identity
-- sequence and the self-or-admin profile policies, exactly as before the migration of the same name.
-- It reopens note access by ownership alone, without the course check of TM-U14 D1: on hosted, only with an Owner
-- recovery decision and as a new forward migration.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create policy "Users can update own profile or Admin" on public.profiles
  for update using ((auth.uid() = id) or public.is_admin());

drop policy "profiles_select_admin" on public.profiles;
create policy "profiles_select_self_or_admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

grant all on sequence public.notes_id_seq to anon, authenticated;
grant all on public.notes to anon, authenticated;

commit;
