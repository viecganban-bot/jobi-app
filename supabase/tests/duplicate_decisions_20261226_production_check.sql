-- 읽기 전용 점검(데이터 변경 없음): 정리한 두 공고가 남긴 공고와 함께 공개되어 있지 않다.
\set ON_ERROR_STOP 1
do $$
begin
  if exists (select 1 from public.local_jobs n join public.local_jobs o on (n.id, o.id) in ((8557, 8473), (8558, 8474)) where n.active and o.active) then
    raise exception 'duplicate_decisions_20261226: 같은 공고가 함께 공개됨'; end if;
end $$;
select 'PASS: duplicate_decisions_20261226 production check' as result;
