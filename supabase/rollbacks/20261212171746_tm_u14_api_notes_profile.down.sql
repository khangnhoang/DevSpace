-- techstack-migration TM-U14. Only after dependent clients and API versions retire.
-- Keep the column and constraint if any request key is in use.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Exclude concurrent inserts between the check and the drop.
lock table public.notes in access exclusive mode;
do $$
begin
  if exists (select from public.notes where request_id is not null) then
    raise exception 'TM-U14 cannot discard note request keys';
  end if;
end;
$$;

revoke select (avatar_url, gender, dob, province),
       update (full_name, avatar_url, gender, dob, province)
  on public.profiles from devspace_api;
revoke select (id, user_id, lesson_id, content, "timestamp", request_id),
       insert (user_id, lesson_id, content, "timestamp", request_id),
       delete on public.notes from devspace_api;

alter table public.notes
  drop constraint notes_user_id_request_id_key,
  drop column request_id;

commit;
