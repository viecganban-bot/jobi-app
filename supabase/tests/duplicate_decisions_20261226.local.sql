-- 시험 DB 전용: 8557·8558만 비공개가 되고 기존 공고·파트타임·다른 매장 공고는 그대로 공개. 줄은 지워지지 않는다.
\set ON_ERROR_STOP 1
do $$
declare shown bigint[];
begin
  select array_agg(id order by id) into shown from public.local_jobs where active and id in (7803, 7804, 8473, 8474, 8475, 8557, 8558);
  if shown is distinct from array[7803, 7804, 8473, 8474, 8475]::bigint[] then raise exception 'duplicate_decisions_20261226: 공개 공고가 다름 %', shown; end if;
  if (select count(*) from public.local_jobs where (id, duplicate_of) in ((8557, 8473), (8558, 8474)) and duplicate_status = 'duplicate' and duplicate_reason like '%:admin_duplicate') <> 2 then
    raise exception 'duplicate_decisions_20261226: 결정 기록이 다름'; end if;
end $$;
select 'PASS: duplicate_decisions_20261226 local' as result;
