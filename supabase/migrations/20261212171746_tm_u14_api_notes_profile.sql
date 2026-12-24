-- techstack-migration TM-U14 / ADR 0008 D7. After Owner backup and grants,
-- Main applies before PR 1 merges. Keep client access until the Owner's live smoke passes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Legacy writers omit the key. Only retries by the same actor conflict.
alter table public.notes
  add column request_id uuid,
  add constraint notes_user_id_request_id_key unique (user_id, request_id);

-- The API bypasses RLS and must scope each operation to the caller and accessible lesson.
-- Identity generation needs no direct access to notes_id_seq.
grant select (id, user_id, lesson_id, content, "timestamp", request_id),
      insert (user_id, lesson_id, content, "timestamp", request_id),
      delete on public.notes to devspace_api;

-- TM-U3 and TM-U13 already allow reading id, role and full_name.
grant select (avatar_url, gender, dob, province),
      update (full_name, avatar_url, gender, dob, province)
  on public.profiles to devspace_api;

commit;
