-- 시험 DB 전용: 두 공고만 숨겨지고 8251은 그대로
\set ON_ERROR_STOP 1
do $$
begin
  if (select array_agg(id order by id) from public.local_jobs where id between 8251 and 8253 and admin_hidden) is distinct from array[8252, 8253]::bigint[] then
    raise exception 'hide_wrong_park_pins: 숨긴 공고가 다름'; end if;
end $$;
select 'PASS: hide_wrong_park_pins local' as result;
