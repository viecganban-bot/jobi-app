-- 시험 DB 전용: 신규 유지는 신규만, 중복 아님은 둘 다, 기존 유지는 신규만 빠진다. 관리자가 먼저 정한 8408은 그대로.
\set ON_ERROR_STOP 1
do $$
declare shown bigint[];
begin
  select array_agg(id order by id) into shown from public.local_jobs where active
     and id in (7544, 7545, 8278, 8251, 8409, 8452, 7803, 7804, 8475, 8476, 8407, 8387, 8450, 8496, 8473, 8474, 7802, 8279, 8408);
  if shown is distinct from array[7802, 7803, 7804, 8387, 8407, 8408, 8450, 8473, 8474, 8475, 8476, 8496]::bigint[] then
    raise exception 'duplicate_decisions: 공개 공고가 다름 %', shown; end if;
end $$;
select 'PASS: duplicate_decisions local' as result;
