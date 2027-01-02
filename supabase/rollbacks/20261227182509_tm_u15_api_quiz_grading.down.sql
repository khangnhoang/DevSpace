-- techstack-migration TM-U15. Only after every API version that reads or grades a quiz retires.
-- It refuses once an answer is stored: dropping the table would delete learners' answers, so on hosted the table stays.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Exclude concurrent inserts between the check and the drop.
lock table public.quiz_answers in access exclusive mode;
do $$
begin
  if exists (select from public.quiz_answers) then
    raise exception 'TM-U15 cannot discard stored quiz answers';
  end if;
end;
$$;

-- TM-U5's select (lesson_id) stays.
revoke select (id, question, option_a, option_b, option_c, option_d, correct_answer)
  on public.exercises from devspace_api;

drop table public.quiz_answers;

commit;
